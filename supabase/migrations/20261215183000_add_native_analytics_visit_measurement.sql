-- First-party native visit telemetry, disabled until the owner activates it.
-- No changes to user_events, campaign attribution, entitlement, or senders.
-- The only change to an existing object is one AFTER UPDATE trigger on profiles.deleted_at.
BEGIN;

CREATE TABLE IF NOT EXISTS public.native_analytics_visit_control (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enabled boolean NOT NULL DEFAULT false
);
INSERT INTO public.native_analytics_visit_control (singleton, enabled)
VALUES (true, false) ON CONFLICT (singleton) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.native_analytics_visits (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  visit_id uuid NOT NULL,
  platform text NOT NULL CHECK (platform IN ('ios', 'android')),
  opened_at timestamptz NOT NULL,
  closed_at timestamptz,
  foreground_ms integer,
  PRIMARY KEY (user_id, visit_id),
  CHECK (
    (closed_at IS NULL AND foreground_ms IS NULL)
    OR (closed_at IS NOT NULL AND foreground_ms IS NOT NULL
      AND closed_at >= opened_at AND closed_at <= opened_at + interval '24 hours'
      AND foreground_ms BETWEEN 0 AND 86400000)
  )
);
CREATE INDEX IF NOT EXISTS native_analytics_visits_opened_idx
  ON public.native_analytics_visits (opened_at);

CREATE TABLE IF NOT EXISTS public.native_analytics_visit_actions (
  user_id uuid NOT NULL,
  visit_id uuid NOT NULL,
  action_sequence integer NOT NULL CHECK (action_sequence BETWEEN 1 AND 200),
  action_type text NOT NULL CHECK (
    action_type IN ('beach_view', 'forecast_interaction', 'alert_rule_created', 'session_log_submit', 'decision_loop_completed')
  ),
  occurred_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, visit_id, action_sequence),
  FOREIGN KEY (user_id, visit_id) REFERENCES public.native_analytics_visits(user_id, visit_id) ON DELETE CASCADE
);

ALTER TABLE public.native_analytics_visit_control ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.native_analytics_visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.native_analytics_visit_actions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.native_analytics_visit_control, public.native_analytics_visits,
  public.native_analytics_visit_actions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.native_analytics_visits, public.native_analytics_visit_actions TO service_role;

CREATE OR REPLACE FUNCTION public.record_native_analytics_visit_event_v1(
  p_expected_user_id uuid, p_visit_id uuid, p_kind text, p_occurred_at timestamptz,
  p_platform text, p_foreground_ms integer, p_sequence integer, p_action text
) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  caller uuid := auth.uid();
  v public.native_analytics_visits%ROWTYPE;
  a public.native_analytics_visit_actions%ROWTYPE;
  now_at timestamptz := clock_timestamp();
BEGIN
  IF caller IS NULL OR p_expected_user_id IS DISTINCT FROM caller THEN
    RETURN 'not_authorized';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.native_analytics_visit_control WHERE singleton AND enabled) THEN
    RETURN 'disabled';
  END IF;
  IF public.get_my_analytics_tracking_allowed(caller) IS DISTINCT FROM true OR NOT EXISTS (
    SELECT 1 FROM public.profiles AS p WHERE p.id = caller AND p.deleted_at IS NULL
      AND p.is_mock IS NOT TRUE AND p.is_system_account IS NOT TRUE AND p.analytics_is_real_user IS NOT FALSE
  ) THEN
    RETURN 'suppressed';
  END IF;
  IF p_visit_id IS NULL OR p_occurred_at IS NULL OR NOT isfinite(p_occurred_at)
    OR p_occurred_at < now_at - interval '24 hours' OR p_occurred_at > now_at + interval '5 minutes'
  THEN
    RETURN 'invalid';
  END IF;

  IF p_kind = 'open' THEN
    IF p_platform IS NULL OR p_platform NOT IN ('ios', 'android')
      OR p_foreground_ms IS NOT NULL OR p_sequence IS NOT NULL OR p_action IS NOT NULL THEN
      RETURN 'invalid';
    END IF;
    -- A phone opens a few visits a day. The cap stops one account from filling the table.
    IF NOT EXISTS (SELECT 1 FROM public.native_analytics_visits WHERE user_id = caller AND visit_id = p_visit_id)
      AND (SELECT count(*) FROM public.native_analytics_visits
        WHERE user_id = caller AND opened_at >= now_at - interval '24 hours') >= 500 THEN
      RETURN 'rate_limited';
    END IF;
    INSERT INTO public.native_analytics_visits (user_id, visit_id, platform, opened_at)
    VALUES (caller, p_visit_id, p_platform, p_occurred_at)
    ON CONFLICT (user_id, visit_id) DO NOTHING;
    IF FOUND THEN RETURN 'recorded'; END IF;
    SELECT * INTO v FROM public.native_analytics_visits WHERE user_id = caller AND visit_id = p_visit_id;
    IF v.platform = p_platform AND v.opened_at = p_occurred_at THEN RETURN 'duplicate'; END IF;
    RETURN 'conflicting';
  END IF;

  IF p_platform IS NOT NULL OR p_kind IS NULL OR p_kind NOT IN ('action', 'close') THEN RETURN 'invalid'; END IF;
  -- Serialize action/close operations for the same authenticated account and visit.
  SELECT * INTO v FROM public.native_analytics_visits
    WHERE user_id = caller AND visit_id = p_visit_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'missing_visit'; END IF;
  IF p_occurred_at < v.opened_at OR p_occurred_at > v.opened_at + interval '24 hours' THEN RETURN 'invalid'; END IF;

  IF p_kind = 'action' THEN
    IF p_foreground_ms IS NOT NULL OR p_sequence IS NULL OR p_sequence NOT BETWEEN 1 AND 200
      OR p_action IS NULL OR p_action NOT IN (
        'beach_view', 'forecast_interaction', 'alert_rule_created', 'session_log_submit', 'decision_loop_completed'
      ) THEN RETURN 'invalid'; END IF;
    SELECT * INTO a FROM public.native_analytics_visit_actions
      WHERE user_id = caller AND visit_id = p_visit_id AND action_sequence = p_sequence;
    IF FOUND THEN
      IF a.action_type = p_action AND a.occurred_at = p_occurred_at THEN RETURN 'duplicate'; END IF;
      RETURN 'conflicting';
    END IF;
    IF v.closed_at IS NOT NULL THEN RETURN 'already_closed'; END IF;
    INSERT INTO public.native_analytics_visit_actions (user_id, visit_id, action_sequence, action_type, occurred_at)
    VALUES (caller, p_visit_id, p_sequence, p_action, p_occurred_at);
    RETURN 'recorded';
  END IF;

  IF p_sequence IS NOT NULL OR p_action IS NOT NULL OR p_foreground_ms IS NULL
    OR p_foreground_ms NOT BETWEEN 0 AND 86400000
    OR p_foreground_ms > extract(epoch FROM (p_occurred_at - v.opened_at)) * 1000 + 1000
  THEN RETURN 'invalid'; END IF;
  IF v.closed_at IS NOT NULL THEN
    IF v.closed_at = p_occurred_at AND v.foreground_ms = p_foreground_ms THEN RETURN 'duplicate'; END IF;
    RETURN 'conflicting';
  END IF;
  IF EXISTS (SELECT 1 FROM public.native_analytics_visit_actions
    WHERE user_id = caller AND visit_id = p_visit_id AND occurred_at > p_occurred_at
  ) THEN RETURN 'invalid'; END IF;

  UPDATE public.native_analytics_visits
    SET closed_at = p_occurred_at, foreground_ms = p_foreground_ms
    WHERE user_id = caller AND visit_id = p_visit_id;
  RETURN 'recorded';
END;
$$;

REVOKE ALL ON FUNCTION public.record_native_analytics_visit_event_v1(uuid, uuid, text, timestamptz, text, integer, integer, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_native_analytics_visit_event_v1(uuid, uuid, text, timestamptz, text, integer, integer, text)
  TO authenticated;

-- delete_user_account soft-deletes the profile and keeps the auth.users row, so the
-- FK cascade does not run. Remove the account's visits when the profile is deleted.
CREATE OR REPLACE FUNCTION public.purge_native_analytics_visits_on_profile_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.native_analytics_visits WHERE user_id = NEW.id;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.purge_native_analytics_visits_on_profile_delete()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER purge_native_analytics_visits_on_profile_delete
  AFTER UPDATE OF deleted_at ON public.profiles
  FOR EACH ROW
  WHEN (NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL)
  EXECUTE FUNCTION public.purge_native_analytics_visits_on_profile_delete();

-- Internal owner report only. Ongoing and killed visits both have no verified
-- finish and expose NULL elapsed; do not include them in duration averages.
-- A current privacy opt-out immediately removes all of that account's rows.
CREATE OR REPLACE VIEW public.native_analytics_visit_report_v1 WITH (security_invoker = true) AS
SELECT v.user_id, v.visit_id, v.platform, v.opened_at, v.closed_at, v.foreground_ms,
  CASE WHEN v.closed_at IS NULL THEN 'incomplete' ELSE 'measured' END AS measurement_status
FROM public.native_analytics_visits AS v
JOIN public.profiles AS p ON p.id = v.user_id
WHERE v.opened_at >= now() - interval '90 days'
  AND coalesce(p.allow_implicit_tracking, true)
  AND p.deleted_at IS NULL
  AND p.is_mock IS NOT TRUE AND p.is_system_account IS NOT TRUE AND p.analytics_is_real_user IS NOT FALSE;

CREATE OR REPLACE VIEW public.native_analytics_visit_action_report_v1 WITH (security_invoker = true) AS
SELECT a.user_id, a.visit_id, a.action_sequence, a.action_type, a.occurred_at
FROM public.native_analytics_visit_actions AS a
JOIN public.native_analytics_visit_report_v1 AS v
  ON v.user_id = a.user_id AND v.visit_id = a.visit_id
WHERE a.occurred_at >= v.opened_at AND (v.closed_at IS NULL OR a.occurred_at <= v.closed_at);

REVOKE ALL ON public.native_analytics_visit_report_v1, public.native_analytics_visit_action_report_v1
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.native_analytics_visit_report_v1, public.native_analytics_visit_action_report_v1 TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
