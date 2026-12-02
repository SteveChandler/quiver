\set ON_ERROR_STOP on
-- One-time Android launch lane (20261201150000). Synthetic local users only.
-- The production uniqueness on email_send_log, so finish_email_lifecycle is tested against it.
CREATE UNIQUE INDEX IF NOT EXISTS uniq_email_per_user_per_type_per_day ON public.email_send_log(user_id, email_type, local_date);

CREATE FUNCTION pg_temp.launch_user(u uuid, mail text, variant text DEFAULT 'web', listed interval DEFAULT '0 seconds') RETURNS void LANGUAGE sql AS $$
  INSERT INTO auth.users(id,email,created_at,email_confirmed_at) VALUES (u,mail,now()-interval '60 days',now()-interval '60 days');
  INSERT INTO public.profiles(id,email,analytics_is_real_user,notif_email_enabled,timezone) VALUES (u,mail,true,true,'UTC');
  INSERT INTO public.email_contact_state(user_id,account_permission_reviewed_at,account_permission_reference)
    VALUES (u,now()-interval '1 day','android launch fixture');
  INSERT INTO public.user_android_launch_recipients(user_id,variant,listed_at)
    SELECT u,variant,now()-interval '1 hour'+listed WHERE variant IS NOT NULL;
$$;

DO $$
DECLARE
  h text := repeat('a',64);
  d jsonb; ok boolean; attempt uuid; sent integer;
  payload jsonb;
BEGIN
  -- The migration ships empty and with no campaign row.
  ASSERT (SELECT count(*) FROM public.user_android_launch_recipients)=0;
  ASSERT NOT EXISTS (SELECT 1 FROM public.email_campaigns WHERE id='android-launch-2026-12');
  -- Only service_role can reach the lane.
  ASSERT NOT has_function_privilege('anon','public.claim_android_launch_email(text)','EXECUTE');
  ASSERT NOT has_function_privilege('authenticated','public.begin_android_launch_email(uuid,jsonb)','EXECUTE');
  ASSERT NOT has_function_privilege('authenticated','public.android_launch_email_preview(text,uuid,integer)','EXECUTE');
  ASSERT has_function_privilege('service_role','public.claim_android_launch_email(text)','EXECUTE');
  ASSERT NOT has_table_privilege('authenticated','public.user_android_launch_recipients','SELECT');
  ASSERT NOT has_table_privilege('anon','public.user_android_launch_recipients','SELECT');
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid='public.user_android_launch_recipients'::regclass);

  UPDATE public.email_contact_controls SET enabled=true,lifecycle_enabled=true WHERE singleton;
  PERFORM pg_temp.launch_user('a1000000-0000-4000-8000-000000000001','launch-happy@example.com','web','1 second');
  PERFORM pg_temp.launch_user('a1000000-0000-4000-8000-000000000002','launch-suppressed@example.com','web','2 seconds');
  PERFORM pg_temp.launch_user('a1000000-0000-4000-8000-000000000003','launch-paused@example.com','web','3 seconds');
  PERFORM pg_temp.launch_user('a1000000-0000-4000-8000-000000000004','launch-prefs-off@example.com','app','4 seconds');
  PERFORM pg_temp.launch_user('a1000000-0000-4000-8000-000000000005','launch-notif-off@example.com','app','5 seconds');
  PERFORM pg_temp.launch_user('a1000000-0000-4000-8000-000000000006','launch-not-listed@example.com',NULL);
  PERFORM pg_temp.launch_user('a1000000-0000-4000-8000-000000000007','launch-deleted@example.com','web','7 seconds');
  PERFORM pg_temp.launch_user('a1000000-0000-4000-8000-000000000008','launch-unconfirmed@example.com','web','8 seconds');
  PERFORM pg_temp.launch_user('a1000000-0000-4000-8000-000000000009','launch-no-permission@example.com','web','9 seconds');
  PERFORM pg_temp.launch_user('a1000000-0000-4000-8000-000000000010','launch-app@example.com','app','10 seconds');
  INSERT INTO public.email_suppression_list(email,reason) VALUES ('launch-suppressed@example.com','manual');
  UPDATE public.email_contact_state SET paused_at=now() WHERE user_id='a1000000-0000-4000-8000-000000000003';
  INSERT INTO public.user_email_prefs(user_id,email_frequency) VALUES ('a1000000-0000-4000-8000-000000000004','off');
  UPDATE public.profiles SET notif_email_enabled=false WHERE id='a1000000-0000-4000-8000-000000000005';
  UPDATE public.profiles SET deleted_at=now() WHERE id='a1000000-0000-4000-8000-000000000007';
  UPDATE auth.users SET email_confirmed_at=NULL WHERE id='a1000000-0000-4000-8000-000000000008';
  UPDATE public.email_contact_state SET account_permission_reviewed_at=NULL WHERE user_id='a1000000-0000-4000-8000-000000000009';

  -- Per-recipient reasons.
  ASSERT public.android_launch_email_check('a1000000-0000-4000-8000-000000000001')='eligible';
  ASSERT public.android_launch_email_check('a1000000-0000-4000-8000-000000000002')='suppressed';
  ASSERT public.android_launch_email_check('a1000000-0000-4000-8000-000000000003')='paused';
  ASSERT public.android_launch_email_check('a1000000-0000-4000-8000-000000000004')='suppressed';
  ASSERT public.android_launch_email_check('a1000000-0000-4000-8000-000000000005')='ineligible_profile';
  ASSERT public.android_launch_email_check('a1000000-0000-4000-8000-000000000006')='not_listed';
  ASSERT public.android_launch_email_check('a1000000-0000-4000-8000-000000000007')='ineligible_profile';
  ASSERT public.android_launch_email_check('a1000000-0000-4000-8000-000000000008')='ineligible_profile';
  ASSERT public.android_launch_email_check('a1000000-0000-4000-8000-000000000009')='permission_unverified';

  -- No campaign row, a draft row, and a hash mismatch all stop the run and touch no row.
  d := public.claim_android_launch_email(h);
  ASSERT d->>'reason'='campaign_unapproved' AND (d->>'final')::boolean, d::text;
  INSERT INTO public.email_campaigns(id,version,content_hash,status,owner) VALUES ('android-launch-2026-12',1,h,'draft','Steven');
  ASSERT public.claim_android_launch_email(h)->>'reason'='campaign_unapproved';
  UPDATE public.email_campaigns SET status='approved',approved_by='fixture',approved_at=now()-interval '1 minute',expires_at=now()+interval '30 days'
    WHERE id='android-launch-2026-12';
  d := public.claim_android_launch_email(repeat('b',64));
  ASSERT d->>'reason'='version_mismatch' AND (d->>'final')::boolean, d::text;
  UPDATE public.email_contact_controls SET lifecycle_enabled=false WHERE singleton;
  ASSERT public.claim_android_launch_email(h)->>'reason'='disabled';
  UPDATE public.email_contact_controls SET lifecycle_enabled=true WHERE singleton;
  ASSERT NOT EXISTS (SELECT 1 FROM public.user_android_launch_recipients WHERE evaluated_at IS NOT NULL OR skip_reason IS NOT NULL);
  ASSERT NOT EXISTS (SELECT 1 FROM public.email_contact_attempts WHERE lifecycle_job='android_launch');

  -- Dry-run preview reads only.
  d := public.android_launch_email_preview(h);
  ASSERT d->>'gate'='ok' AND (d->>'listed')::int=9, d::text;
  ASSERT (d->'reasons'->>'eligible')::int=2 AND (d->'reasons'->>'suppressed')::int=2 AND (d->'reasons'->>'ineligible_profile')::int=3, d::text;
  ASSERT (d->'variants'->>'app')::int=3, d::text;
  ASSERT NOT EXISTS (SELECT 1 FROM public.user_android_launch_recipients WHERE evaluated_at IS NOT NULL);
  -- Pages: 9 rows as 4 + 4 + 1, with the same totals.
  d := public.android_launch_email_preview(h, NULL, 4);
  ASSERT (d->>'page_size')::int=4 AND d->>'next_after'='a1000000-0000-4000-8000-000000000004', d::text;
  d := public.android_launch_email_preview(h, (d->>'next_after')::uuid, 4);
  ASSERT (d->>'page_size')::int=4 AND d->>'next_after'='a1000000-0000-4000-8000-000000000009', d::text;
  d := public.android_launch_email_preview(h, (d->>'next_after')::uuid, 4);
  ASSERT (d->>'page_size')::int=1 AND d->'reasons'='{"eligible":1}'::jsonb, d::text;

  -- Happy path: claim, begin, finish; the send is logged where bounce handling reads it.
  d := public.claim_android_launch_email(h);
  ASSERT (d->>'allowed')::boolean AND d->>'user_id'='a1000000-0000-4000-8000-000000000001'
    AND d->>'email'='launch-happy@example.com' AND d->>'variant'='web', d::text;
  attempt := (d->>'attempt_id')::uuid;
  ASSERT (SELECT state='reserved' AND email_type='android_launch' AND campaign_id='android-launch-2026-12' AND campaign_version=1
    AND episode='android-launch-2026-12' AND content_hash=h FROM public.email_contact_attempts WHERE id=attempt);
  payload := jsonb_build_object('to','launch-happy@example.com','subject','Quiver is on Google Play','html','<p>x</p>','text','x',
    'headers',jsonb_build_object('List-Unsubscribe','<https://example.com/u>','List-Unsubscribe-Post','List-Unsubscribe=One-Click'));
  BEGIN
    PERFORM public.begin_android_launch_email(attempt, payload - 'headers');
    RAISE EXCEPTION 'begin accepted a payload without unsubscribe headers';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Invalid android launch payload' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.begin_android_launch_email(attempt, payload || '{"to":"someone-else@example.com"}');
    RAISE EXCEPTION 'begin accepted another recipient';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Invalid android launch payload' THEN RAISE; END IF;
  END;
  ASSERT public.begin_android_launch_email(attempt, payload);
  ASSERT NOT public.begin_android_launch_email(attempt, payload), 'a second begin must refuse';
  PERFORM public.finish_email_lifecycle(attempt,'provider-launch-1');
  ASSERT (SELECT state='accepted' AND provider_id='provider-launch-1' FROM public.email_contact_attempts WHERE id=attempt);
  ASSERT (SELECT count(*) FROM public.email_send_log WHERE user_id='a1000000-0000-4000-8000-000000000001' AND email_type='android_launch'
    AND resend_message_id='provider-launch-1' AND subject='Quiver is on Google Play' AND meta->>'campaign_id'='android-launch-2026-12')=1;

  -- One email per user, ever.
  ASSERT public.android_launch_email_check('a1000000-0000-4000-8000-000000000001')='already_attempted';
  BEGIN
    INSERT INTO public.email_contact_attempts(user_id,email_type,lifecycle_job,episode,state)
      VALUES ('a1000000-0000-4000-8000-000000000001','android_launch','android_launch','android-launch-2026-12','reserved');
    RAISE EXCEPTION 'a second live attempt was accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  -- The rest of the list: each failed user is a recorded skip; the app user is claimed; then the list is done.
  LOOP
    d := public.claim_android_launch_email(h);
    EXIT WHEN (d->>'allowed')::boolean OR (d->>'final')::boolean;
  END LOOP;
  ASSERT (d->>'allowed')::boolean AND d->>'user_id'='a1000000-0000-4000-8000-000000000010' AND d->>'variant'='app', d::text;
  ASSERT (SELECT jsonb_object_agg(user_id, skip_reason) FROM public.user_android_launch_recipients WHERE skip_reason IS NOT NULL) = jsonb_build_object(
    'a1000000-0000-4000-8000-000000000002','suppressed','a1000000-0000-4000-8000-000000000003','paused',
    'a1000000-0000-4000-8000-000000000004','suppressed','a1000000-0000-4000-8000-000000000005','ineligible_profile',
    'a1000000-0000-4000-8000-000000000007','ineligible_profile','a1000000-0000-4000-8000-000000000008','ineligible_profile',
    'a1000000-0000-4000-8000-000000000009','permission_unverified');
  -- No pending row, but the app user's reservation is live: not done yet.
  ASSERT public.claim_android_launch_email(h)->>'reason'='in_flight';

  -- A user who becomes suppressed between claim and begin gets no email and a recorded skip.
  attempt := (SELECT id FROM public.email_contact_attempts WHERE user_id='a1000000-0000-4000-8000-000000000010' AND state='reserved');
  INSERT INTO public.email_suppression_list(email,reason) VALUES ('launch-app@example.com','complaint');
  ASSERT NOT public.begin_android_launch_email(attempt, payload || '{"to":"launch-app@example.com"}');
  ASSERT (SELECT state='cancelled' FROM public.email_contact_attempts WHERE id=attempt);
  ASSERT (SELECT skip_reason='suppressed' FROM public.user_android_launch_recipients WHERE user_id='a1000000-0000-4000-8000-000000000010');

  -- A campaign paused between claim and begin cancels the attempt but keeps the user pending.
  PERFORM pg_temp.launch_user('a1000000-0000-4000-8000-000000000011','launch-later@example.com','web','11 seconds');
  d := public.claim_android_launch_email(h);
  ASSERT d->>'user_id'='a1000000-0000-4000-8000-000000000011', d::text;
  UPDATE public.email_campaigns SET status='paused' WHERE id='android-launch-2026-12';
  ASSERT NOT public.begin_android_launch_email((d->>'attempt_id')::uuid, payload || '{"to":"launch-later@example.com"}');
  ASSERT (SELECT state='cancelled' FROM public.email_contact_attempts WHERE id=(d->>'attempt_id')::uuid);
  ASSERT (SELECT skip_reason IS NULL FROM public.user_android_launch_recipients WHERE user_id='a1000000-0000-4000-8000-000000000011');
  ASSERT public.claim_android_launch_email(h)->>'reason'='campaign_unapproved';
  UPDATE public.email_campaigns SET status='approved' WHERE id='android-launch-2026-12';
  d := public.claim_android_launch_email(h);
  ASSERT (d->>'allowed')::boolean AND d->>'user_id'='a1000000-0000-4000-8000-000000000011', d::text;

  -- An ambiguous provider result stays unknown, stops every lane, and is never claimed again.
  ASSERT public.begin_android_launch_email((d->>'attempt_id')::uuid, payload || '{"to":"launch-later@example.com"}');
  PERFORM public.mark_email_lifecycle_unknown((d->>'attempt_id')::uuid);
  ASSERT (SELECT state='unknown' FROM public.email_contact_attempts WHERE id=(d->>'attempt_id')::uuid);
  ASSERT public.claim_android_launch_email(h)->>'reason'='disabled';
  UPDATE public.email_contact_controls SET lifecycle_enabled=true WHERE singleton;
  ASSERT public.claim_android_launch_email(h)->>'reason'='list_done';
  ASSERT public.android_launch_email_check('a1000000-0000-4000-8000-000000000011')='already_attempted';
  ASSERT (SELECT count(*) FROM public.email_contact_attempts WHERE lifecycle_job='android_launch' AND state NOT IN ('cancelled','failed'))=2;

  -- An address the app refuses becomes a final skip; the reservation is cancelled.
  PERFORM pg_temp.launch_user('a1000000-0000-4000-8000-000000000013','launch-bad-address@example.com','web','13 seconds');
  d := public.claim_android_launch_email(h);
  ASSERT d->>'user_id'='a1000000-0000-4000-8000-000000000013', d::text;
  BEGIN
    PERFORM public.skip_android_launch_email((d->>'attempt_id')::uuid,'paused');
    RAISE EXCEPTION 'skip accepted an unsupported reason';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Unsupported android launch skip reason' THEN RAISE; END IF;
  END;
  PERFORM public.skip_android_launch_email((d->>'attempt_id')::uuid,'invalid_email');
  ASSERT (SELECT state='cancelled' AND error_code='invalid_email' FROM public.email_contact_attempts WHERE id=(d->>'attempt_id')::uuid);
  ASSERT (SELECT skip_reason='invalid_email' FROM public.user_android_launch_recipients WHERE user_id='a1000000-0000-4000-8000-000000000013');
  BEGIN
    PERFORM public.skip_android_launch_email((d->>'attempt_id')::uuid,'invalid_email');
    RAISE EXCEPTION 'skip accepted an attempt that is not reserved';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'No reserved android launch attempt' THEN RAISE; END IF;
  END;
  ASSERT public.claim_android_launch_email(h)->>'reason'='list_done';
  ASSERT NOT has_function_privilege('authenticated','public.skip_android_launch_email(uuid,text)','EXECUTE');

END $$;

-- Alert users, deferrals, stale reservations and release.
DO $$
DECLARE
  h text := repeat('a',64);
  d jsonb; x uuid;
  payload jsonb := jsonb_build_object('to','launch-recent@example.com','subject','Quiver is on Google Play','html','<p>x</p>','text','x',
    'headers',jsonb_build_object('List-Unsubscribe','<https://example.com/u>','List-Unsubscribe-Post','List-Unsubscribe=One-Click'));
BEGIN
  ASSERT public.claim_android_launch_email(h)->>'reason'='list_done';
  PERFORM pg_temp.launch_user('a1000000-0000-4000-8000-000000000014','launch-alerts@example.com','web','14 seconds');
  PERFORM pg_temp.launch_user('a1000000-0000-4000-8000-000000000015','launch-recent@example.com','web','15 seconds');
  PERFORM pg_temp.launch_user('a1000000-0000-4000-8000-000000000016','launch-recent-alert@example.com','web','16 seconds');
  PERFORM pg_temp.launch_user('a1000000-0000-4000-8000-000000000017','launch-mid-send@example.com','web','17 seconds');
  -- A requested alert email would be held 24 h by a launch send, so alert users are left out.
  INSERT INTO public.alert_rules(user_id,enabled,notify_email) VALUES ('a1000000-0000-4000-8000-000000000014',true,true);
  INSERT INTO public.email_send_log(user_id,email_type,resend_message_id,sent_at,subject,local_date,meta)
    VALUES ('a1000000-0000-4000-8000-000000000015','welcome','prov-recent-1',now()-interval '1 day','x',current_date-1,'{}');
  INSERT INTO public.email_contact_attempts(user_id,email_type,lifecycle_job,episode,state,provider_id,sent_at,claimed_at)
    VALUES ('a1000000-0000-4000-8000-000000000016','conditions_alert','conditions_alert','ep16','accepted','prov-recent-2',now()-interval '1 day',now()-interval '1 day');
  INSERT INTO public.email_contact_attempts(user_id,email_type,lifecycle_job,episode,state,handoff_at)
    VALUES ('a1000000-0000-4000-8000-000000000017','conditions_alert','conditions_alert','ep17','handoff_started',now());
  -- Contact older than 72 hours does not count.
  INSERT INTO public.email_send_log(user_id,email_type,resend_message_id,sent_at,subject,local_date,meta)
    VALUES ('a1000000-0000-4000-8000-000000000014','welcome','prov-old',now()-interval '4 days','x',current_date-4,'{}');
  DELETE FROM public.alert_rules WHERE user_id='a1000000-0000-4000-8000-000000000014';
  ASSERT public.android_launch_email_check('a1000000-0000-4000-8000-000000000014')='eligible';
  INSERT INTO public.alert_rules(user_id,enabled,notify_email) VALUES ('a1000000-0000-4000-8000-000000000014',true,true);
  ASSERT public.android_launch_email_check('a1000000-0000-4000-8000-000000000014')='has_email_alert';
  ASSERT public.android_launch_email_check('a1000000-0000-4000-8000-000000000015')='recent_contact';
  ASSERT public.android_launch_email_check('a1000000-0000-4000-8000-000000000016')='recent_contact';
  ASSERT public.android_launch_email_check('a1000000-0000-4000-8000-000000000017')='unresolved_handoff';

  -- has_email_alert is a final skip; the two deferrals leave the row pending.
  d := public.claim_android_launch_email(h);
  ASSERT d->>'reason'='has_email_alert' AND NOT (d->>'final')::boolean, d::text;
  d := public.claim_android_launch_email(h);
  ASSERT d->>'reason'='recent_contact' AND NOT (d->>'final')::boolean, d::text;
  d := public.claim_android_launch_email(h);
  ASSERT d->>'reason'='recent_contact' AND d->>'user_id' IS NULL, d::text;
  d := public.claim_android_launch_email(h);
  ASSERT d->>'reason'='unresolved_handoff' AND NOT (d->>'final')::boolean, d::text;
  -- Every pending row was deferred minutes ago: the run stops instead of spinning.
  d := public.claim_android_launch_email(h);
  ASSERT d->>'reason'='only_deferred_left' AND (d->>'final')::boolean, d::text;
  ASSERT (SELECT jsonb_object_agg(user_id, coalesce(skip_reason,'pending')) FROM public.user_android_launch_recipients
    WHERE user_id IN ('a1000000-0000-4000-8000-000000000014','a1000000-0000-4000-8000-000000000015','a1000000-0000-4000-8000-000000000016','a1000000-0000-4000-8000-000000000017'))
    = jsonb_build_object('a1000000-0000-4000-8000-000000000014','has_email_alert','a1000000-0000-4000-8000-000000000015','pending',
      'a1000000-0000-4000-8000-000000000016','pending','a1000000-0000-4000-8000-000000000017','pending');
  ASSERT NOT EXISTS (SELECT 1 FROM public.user_android_launch_recipients WHERE user_id IN ('a1000000-0000-4000-8000-000000000015',
    'a1000000-0000-4000-8000-000000000016','a1000000-0000-4000-8000-000000000017') AND evaluated_at IS NULL);

  -- Ten minutes later a deferred row is checked again; once the contact is old enough it is claimed.
  DELETE FROM public.email_send_log WHERE resend_message_id='prov-recent-1';
  UPDATE public.user_android_launch_recipients SET evaluated_at=now()-interval '11 minutes' WHERE user_id='a1000000-0000-4000-8000-000000000015';
  d := public.claim_android_launch_email(h);
  ASSERT (d->>'allowed')::boolean AND d->>'user_id'='a1000000-0000-4000-8000-000000000015', d::text;
  x := (d->>'attempt_id')::uuid;
  -- Contact between claim and begin defers again; it is never a final skip.
  INSERT INTO public.email_send_log(user_id,email_type,resend_message_id,sent_at,subject,local_date,meta)
    VALUES ('a1000000-0000-4000-8000-000000000015','welcome','prov-recent-3',now(),'x',current_date,'{}');
  ASSERT NOT public.begin_android_launch_email(x, payload);
  ASSERT (SELECT state='cancelled' FROM public.email_contact_attempts WHERE id=x);
  ASSERT (SELECT skip_reason IS NULL AND evaluated_at > now()-interval '1 minute' FROM public.user_android_launch_recipients
    WHERE user_id='a1000000-0000-4000-8000-000000000015');
  ASSERT public.claim_android_launch_email(h)->>'reason'='only_deferred_left';
  DELETE FROM public.user_android_launch_recipients WHERE user_id IN ('a1000000-0000-4000-8000-000000000015',
    'a1000000-0000-4000-8000-000000000016','a1000000-0000-4000-8000-000000000017');

  -- A live reservation is in_flight; one older than 5 minutes is cancelled by the next claim and the user is pending again.
  PERFORM pg_temp.launch_user('a1000000-0000-4000-8000-000000000018','launch-stale@example.com','web','18 seconds');
  d := public.claim_android_launch_email(h);
  ASSERT d->>'user_id'='a1000000-0000-4000-8000-000000000018', d::text;
  x := (d->>'attempt_id')::uuid;
  ASSERT public.claim_android_launch_email(h)->>'reason'='in_flight';
  UPDATE public.email_contact_attempts SET claimed_at=now()-interval '6 minutes' WHERE id=x;
  d := public.claim_android_launch_email(h);
  ASSERT (d->>'allowed')::boolean AND d->>'user_id'='a1000000-0000-4000-8000-000000000018' AND (d->>'attempt_id')::uuid<>x, d::text;
  ASSERT (SELECT state='cancelled' AND error_code='reservation_expired' FROM public.email_contact_attempts WHERE id=x);
  -- An unknown attempt is never released or retried.
  ASSERT (SELECT count(*) FROM public.email_contact_attempts WHERE user_id='a1000000-0000-4000-8000-000000000011'
    AND lifecycle_job='android_launch' AND state='unknown')=1;

  -- A run that finds sending disabled after a claim releases the reservation; the row stays pending.
  x := (d->>'attempt_id')::uuid;
  PERFORM public.release_android_launch_email(x);
  ASSERT (SELECT state='cancelled' AND error_code='run_disabled' FROM public.email_contact_attempts WHERE id=x);
  ASSERT (SELECT skip_reason IS NULL FROM public.user_android_launch_recipients WHERE user_id='a1000000-0000-4000-8000-000000000018');
  BEGIN
    PERFORM public.release_android_launch_email(x);
    RAISE EXCEPTION 'release accepted an attempt that is not reserved';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'No reserved android launch attempt' THEN RAISE; END IF;
  END;
  d := public.claim_android_launch_email(h);
  ASSERT (d->>'allowed')::boolean AND d->>'user_id'='a1000000-0000-4000-8000-000000000018', d::text;
  PERFORM public.release_android_launch_email((d->>'attempt_id')::uuid);
  DELETE FROM public.user_android_launch_recipients WHERE user_id='a1000000-0000-4000-8000-000000000018';
  ASSERT public.claim_android_launch_email(h)->>'reason'='list_done';
  ASSERT NOT has_function_privilege('authenticated','public.release_android_launch_email(uuid)','EXECUTE');
  ASSERT has_function_privilege('service_role','public.release_android_launch_email(uuid)','EXECUTE');

  -- Leave one pending user for the concurrent-claim check in scripts/test-email-lifecycle.sh.
  PERFORM pg_temp.launch_user('a1000000-0000-4000-8000-000000000012','launch-race@example.com','web','12 seconds');
END $$;
