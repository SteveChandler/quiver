-- One-time Android launch email (feature key android-launch-email). Expand only; ships dark.
-- Adds:
--   1. 'android_launch' to email_send_log_email_type_check, so finish_email_lifecycle can log the send.
--   2. user_android_launch_recipients: user id + variant. It starts EMPTY; an approved prod write loads it later.
--   3. Service-role functions: android_launch_email_check / _gate / _preview (read only),
--      claim_android_launch_email, begin_android_launch_email, skip_android_launch_email and release_android_launch_email.
-- The lane reuses finish_email_lifecycle and mark_email_lifecycle_unknown unchanged. No existing function changes.
-- This file inserts no email_campaigns row: nothing can send until an approved row for
-- 'android-launch-2026-12' with the code's content hash exists (see docs/implementation/android-launch-email.md).
-- One email per user, ever: the attempt uses lifecycle_job='android_launch', episode='android-launch-2026-12',
-- so the existing unique index email_lifecycle_once allows one live attempt per user.
-- Off switch: unset ANDROID_LAUNCH_EMAIL_ENABLED, or
--   UPDATE public.email_campaigns SET status='paused' WHERE id='android-launch-2026-12';
-- Rollback (before any send): DROP FUNCTION public.release_android_launch_email(uuid), public.skip_android_launch_email(uuid,text), public.begin_android_launch_email(uuid,jsonb),
--   public.claim_android_launch_email(text), public.android_launch_email_preview(text,uuid,integer),
--   public.android_launch_email_gate(text), public.android_launch_email_check(uuid,uuid);
--   DROP TABLE public.user_android_launch_recipients;
--   Keep the wider CHECK once any email_send_log row has email_type='android_launch'.
BEGIN;

ALTER TABLE public.email_send_log
  DROP CONSTRAINT IF EXISTS email_send_log_email_type_check;
ALTER TABLE public.email_send_log
  ADD CONSTRAINT email_send_log_email_type_check
  CHECK (email_type IN (
    'welcome',
    'forecast_digest',
    'reengagement',
    'weekly_recap',
    'conditions_alert',
    'session_prompt',
    'first_session_nudge',
    'swell_watch',
    'trial_started',
    'trial_ending',
    'trial_ended',
    'trial_invitation',
    'founder_story',
    'android_launch'
  ));
COMMENT ON CONSTRAINT email_send_log_email_type_check ON public.email_send_log IS
  'Allowed email types: welcome, forecast_digest, reengagement, weekly_recap, conditions_alert, session_prompt, first_session_nudge, swell_watch, trial_started, trial_ending, trial_ended, trial_invitation, founder_story, android_launch';

CREATE TABLE IF NOT EXISTS public.user_android_launch_recipients (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  variant text NOT NULL CHECK (variant IN ('web','app')),
  listed_at timestamptz NOT NULL DEFAULT now(),
  evaluated_at timestamptz,
  skip_reason text
);
COMMENT ON COLUMN public.user_android_launch_recipients.evaluated_at IS
  'Last check that ended in a skip or a deferral. A pending row with a recent value waits 10 minutes before the next check.';
ALTER TABLE public.user_android_launch_recipients ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_android_launch_recipients FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.user_android_launch_recipients TO service_role;

-- Per-recipient rules. 'eligible', a final skip reason, or a deferral ('unresolved_handoff', 'recent_contact').
CREATE OR REPLACE FUNCTION public.android_launch_email_check(p_user_id uuid, p_ignore_attempt uuid DEFAULT NULL)
RETURNS text LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE p public.profiles%ROWTYPE; s public.email_contact_state%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.user_android_launch_recipients WHERE user_id=p_user_id) THEN RETURN 'not_listed'; END IF;
  IF EXISTS (SELECT 1 FROM public.email_contact_attempts WHERE user_id=p_user_id AND lifecycle_job='android_launch'
    AND episode='android-launch-2026-12' AND id IS DISTINCT FROM p_ignore_attempt AND state NOT IN ('cancelled','failed')) THEN
    RETURN 'already_attempted'; END IF;
  SELECT * INTO p FROM public.profiles WHERE id=p_user_id;
  IF p.id IS NULL OR p.analytics_is_real_user IS DISTINCT FROM true OR p.deleted_at IS NOT NULL
    OR p.notif_email_enabled IS DISTINCT FROM true OR NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=p_user_id
      AND u.email_confirmed_at IS NOT NULL AND lower(trim(u.email))=lower(trim(p.email))) THEN
    RETURN 'ineligible_profile'; END IF;
  IF (SELECT count(*) FROM public.profiles WHERE lower(trim(email))=lower(trim(p.email))) <> 1 THEN RETURN 'ambiguous_identity'; END IF;
  IF EXISTS (SELECT 1 FROM public.email_suppression_list WHERE lower(trim(email))=lower(trim(p.email)))
    OR EXISTS (SELECT 1 FROM public.user_email_prefs WHERE user_id=p_user_id AND email_frequency='off') THEN
    RETURN 'suppressed'; END IF;
  SELECT * INTO s FROM public.email_contact_state WHERE user_id=p_user_id;
  IF s.paused_at IS NOT NULL THEN RETURN 'paused'; END IF;
  IF s.user_id IS NULL OR NOT public.lifecycle_permission_verified(s) THEN RETURN 'permission_unverified'; END IF;
  -- claim_requested_email_alert holds an alert for 24 h after any contact, so a launch send would silence a requested alert.
  IF EXISTS (SELECT 1 FROM public.alert_rules WHERE user_id=p_user_id AND enabled AND notify_email) THEN RETURN 'has_email_alert'; END IF;
  -- Deferrals: the row stays pending and is checked again later.
  -- An earlier handoff with no provider id is unresolved; never stack a second email on it.
  IF EXISTS (SELECT 1 FROM public.email_contact_attempts WHERE user_id=p_user_id AND provider_id IS NULL
    AND id IS DISTINCT FROM p_ignore_attempt AND state NOT IN ('cancelled','failed')) THEN
    RETURN 'unresolved_handoff'; END IF;
  IF EXISTS (SELECT 1 FROM public.email_contact_attempts WHERE user_id=p_user_id AND id IS DISTINCT FROM p_ignore_attempt
      AND state NOT IN ('cancelled','failed') AND claimed_at > now()-interval '72 hours')
    OR EXISTS (SELECT 1 FROM public.email_send_log WHERE user_id=p_user_id AND sent_at > now()-interval '72 hours') THEN
    RETURN 'recent_contact'; END IF;
  RETURN 'eligible';
END; $$;

-- Run-level gate: master switches and the approved campaign row with the code's content hash. 'ok' or the reason.
CREATE OR REPLACE FUNCTION public.android_launch_email_gate(p_content_hash text)
RETURNS text LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE c public.email_campaigns%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.email_contact_controls WHERE singleton AND enabled AND lifecycle_enabled) THEN RETURN 'disabled'; END IF;
  SELECT * INTO c FROM public.email_campaigns WHERE id='android-launch-2026-12';
  IF c.id IS NULL OR c.status <> 'approved' OR c.approved_at > now() OR c.expires_at <= now() THEN RETURN 'campaign_unapproved'; END IF;
  IF c.content_hash IS DISTINCT FROM p_content_hash THEN RETURN 'version_mismatch'; END IF;
  RETURN 'ok';
END; $$;

-- Dry run: counts only, no writes. The per-user check reads profiles by lower(trim(email)), which has no index,
-- so reasons come one page of pending rows at a time (by user_id) to stay inside the statement timeout.
CREATE OR REPLACE FUNCTION public.android_launch_email_preview(p_content_hash text, p_after uuid DEFAULT NULL, p_limit integer DEFAULT 25)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  WITH page AS (
    SELECT r.user_id FROM public.user_android_launch_recipients r
    WHERE r.skip_reason IS NULL AND (p_after IS NULL OR r.user_id > p_after)
    ORDER BY r.user_id LIMIT least(greatest(coalesce(p_limit,25),1),100))
  SELECT jsonb_build_object(
    'gate', public.android_launch_email_gate(p_content_hash),
    'listed', (SELECT count(*) FROM public.user_android_launch_recipients),
    'variants', coalesce((SELECT jsonb_object_agg(variant, n) FROM (
      SELECT variant, count(*) AS n FROM public.user_android_launch_recipients GROUP BY variant) v), '{}'::jsonb),
    'skipped', coalesce((SELECT jsonb_object_agg(skip_reason, n) FROM (
      SELECT skip_reason, count(*) AS n FROM public.user_android_launch_recipients WHERE skip_reason IS NOT NULL GROUP BY skip_reason) k), '{}'::jsonb),
    'reasons', coalesce((SELECT jsonb_object_agg(reason, n) FROM (
      SELECT public.android_launch_email_check(page.user_id) AS reason, count(*) AS n FROM page GROUP BY 1) e), '{}'::jsonb),
    'page_size', (SELECT count(*) FROM page),
    'next_after', (SELECT max(page.user_id::text) FROM page));
$$;

-- Takes the next pending recipient under the lifecycle lock. A failed per-user check is a final skip; a deferral
-- stamps evaluated_at and keeps the row pending; a run-level reason touches no row.
-- A pending row has no skip reason and no live attempt. A row deferred in the last 10 minutes is not taken again,
-- so a run that meets only such rows stops with 'only_deferred_left' instead of spinning.
CREATE OR REPLACE FUNCTION public.claim_android_launch_email(p_content_hash text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE g text; r public.user_android_launch_recipients%ROWTYPE; reason text; v_email text; v_version integer; attempt uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(739301);
  -- A reservation that never began handoff in 5 minutes can never begin (begin refuses it); release it here
  -- so its user is not hidden until the lifecycle cron reconciles. Unknown attempts are never touched.
  UPDATE public.email_contact_attempts SET state='cancelled', error_code='reservation_expired'
    WHERE lifecycle_job='android_launch' AND episode='android-launch-2026-12' AND state='reserved' AND claimed_at < now()-interval '5 minutes';
  g := public.android_launch_email_gate(p_content_hash);
  IF g <> 'ok' THEN RETURN jsonb_build_object('allowed',false,'reason',g,'final',true); END IF;
  SELECT * INTO r FROM public.user_android_launch_recipients x WHERE x.skip_reason IS NULL
    AND (x.evaluated_at IS NULL OR x.evaluated_at <= now()-interval '10 minutes')
    AND NOT EXISTS (SELECT 1 FROM public.email_contact_attempts a WHERE a.user_id=x.user_id AND a.lifecycle_job='android_launch'
      AND a.episode='android-launch-2026-12' AND a.state NOT IN ('cancelled','failed'))
    ORDER BY x.evaluated_at NULLS FIRST, x.listed_at, x.user_id LIMIT 1 FOR UPDATE;
  IF r.user_id IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.user_android_launch_recipients x WHERE x.skip_reason IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.email_contact_attempts a WHERE a.user_id=x.user_id AND a.lifecycle_job='android_launch'
        AND a.episode='android-launch-2026-12' AND a.state NOT IN ('cancelled','failed'))) THEN
      RETURN jsonb_build_object('allowed',false,'reason','only_deferred_left','final',true); END IF;
    IF EXISTS (SELECT 1 FROM public.email_contact_attempts WHERE lifecycle_job='android_launch' AND episode='android-launch-2026-12'
      AND state IN ('reserved','handoff_started')) THEN
      RETURN jsonb_build_object('allowed',false,'reason','in_flight','final',true); END IF;
    RETURN jsonb_build_object('allowed',false,'reason','list_done','final',true);
  END IF;
  reason := public.android_launch_email_check(r.user_id);
  IF reason IN ('unresolved_handoff','recent_contact') THEN
    UPDATE public.user_android_launch_recipients SET evaluated_at=now() WHERE user_id=r.user_id;
    RETURN jsonb_build_object('allowed',false,'reason',reason,'final',false);
  END IF;
  IF reason <> 'eligible' THEN
    UPDATE public.user_android_launch_recipients SET evaluated_at=now(), skip_reason=reason WHERE user_id=r.user_id;
    RETURN jsonb_build_object('allowed',false,'reason',reason,'final',false);
  END IF;
  SELECT lower(trim(email)) INTO v_email FROM public.profiles WHERE id=r.user_id;
  SELECT version INTO v_version FROM public.email_campaigns WHERE id='android-launch-2026-12';
  INSERT INTO public.email_contact_attempts(user_id,email_type,campaign_id,campaign_version,lifecycle_job,episode,state,source_hash,content_hash)
  VALUES (r.user_id,'android_launch','android-launch-2026-12',v_version,'android_launch','android-launch-2026-12','reserved',
    md5(v_email||':'||r.variant),p_content_hash) RETURNING id INTO attempt;
  RETURN jsonb_build_object('allowed',true,'attempt_id',attempt,'user_id',r.user_id,'email',v_email,'variant',r.variant);
END; $$;

-- Re-checks everything right before the provider call. A per-user failure becomes a final skip; a deferral
-- stamps evaluated_at; a run-level failure or an old reservation only cancels the attempt. The row stays pending in the last two cases.
CREATE OR REPLACE FUNCTION public.begin_android_launch_email(p_attempt_id uuid, p_payload jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE a public.email_contact_attempts%ROWTYPE; g text; reason text; v_email text; v_variant text;
BEGIN
  PERFORM pg_advisory_xact_lock(739301);
  SELECT * INTO a FROM public.email_contact_attempts WHERE id=p_attempt_id FOR UPDATE;
  IF a.state IS DISTINCT FROM 'reserved' OR a.lifecycle_job IS DISTINCT FROM 'android_launch' THEN RETURN false; END IF;
  g := public.android_launch_email_gate(a.content_hash);
  reason := public.android_launch_email_check(a.user_id, a.id);
  SELECT lower(trim(email)) INTO v_email FROM public.profiles WHERE id=a.user_id;
  SELECT variant INTO v_variant FROM public.user_android_launch_recipients WHERE user_id=a.user_id;
  IF g <> 'ok' OR reason <> 'eligible' OR a.claimed_at < now()-interval '5 minutes'
    OR md5(v_email||':'||v_variant) IS DISTINCT FROM a.source_hash THEN
    UPDATE public.email_contact_attempts SET state='cancelled', error_code='eligibility_changed' WHERE id=a.id;
    IF g = 'ok' AND reason IN ('unresolved_handoff','recent_contact') THEN
      UPDATE public.user_android_launch_recipients SET evaluated_at=now() WHERE user_id=a.user_id;
    ELSIF g = 'ok' AND reason <> 'eligible' THEN
      UPDATE public.user_android_launch_recipients SET evaluated_at=now(), skip_reason=reason WHERE user_id=a.user_id;
    END IF;
    RETURN false;
  END IF;
  IF p_payload->>'to' IS DISTINCT FROM v_email OR nullif(p_payload->>'subject','') IS NULL
    OR nullif(p_payload->>'html','') IS NULL OR nullif(p_payload->>'text','') IS NULL
    OR nullif(p_payload->'headers'->>'List-Unsubscribe','') IS NULL
    OR p_payload->'headers'->>'List-Unsubscribe-Post' IS DISTINCT FROM 'List-Unsubscribe=One-Click' THEN
    RAISE EXCEPTION 'Invalid android launch payload'; END IF;
  UPDATE public.email_contact_attempts SET state='handoff_started', handoff_at=now(), payload=p_payload,
    payload_hash=encode(sha256(convert_to(p_payload::text,'UTF8')),'hex') WHERE id=a.id;
  RETURN true;
END; $$;

-- The app refuses a stored address the provider cannot take; that is a property of the user, so it is a final skip.
CREATE OR REPLACE FUNCTION public.skip_android_launch_email(p_attempt_id uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE v_user uuid;
BEGIN
  IF p_reason IS DISTINCT FROM 'invalid_email' THEN RAISE EXCEPTION 'Unsupported android launch skip reason'; END IF;
  PERFORM pg_advisory_xact_lock(739301);
  UPDATE public.email_contact_attempts SET state='cancelled', error_code=p_reason
    WHERE id=p_attempt_id AND state='reserved' AND lifecycle_job='android_launch' RETURNING user_id INTO v_user;
  IF v_user IS NULL THEN RAISE EXCEPTION 'No reserved android launch attempt'; END IF;
  UPDATE public.user_android_launch_recipients SET skip_reason=p_reason WHERE user_id=v_user;
END; $$;

-- The run found sending switched off after a claim: give the reservation back; the row stays pending.
CREATE OR REPLACE FUNCTION public.release_android_launch_email(p_attempt_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE v_user uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(739301);
  UPDATE public.email_contact_attempts SET state='cancelled', error_code='run_disabled'
    WHERE id=p_attempt_id AND state='reserved' AND lifecycle_job='android_launch' RETURNING user_id INTO v_user;
  IF v_user IS NULL THEN RAISE EXCEPTION 'No reserved android launch attempt'; END IF;
END; $$;

REVOKE ALL ON FUNCTION public.android_launch_email_check(uuid,uuid), public.android_launch_email_gate(text),
  public.android_launch_email_preview(text,uuid,integer), public.claim_android_launch_email(text),
  public.begin_android_launch_email(uuid,jsonb), public.skip_android_launch_email(uuid,text),
  public.release_android_launch_email(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.android_launch_email_check(uuid,uuid), public.android_launch_email_gate(text),
  public.android_launch_email_preview(text,uuid,integer), public.claim_android_launch_email(text),
  public.begin_android_launch_email(uuid,jsonb), public.skip_android_launch_email(uuid,text),
  public.release_android_launch_email(uuid) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
