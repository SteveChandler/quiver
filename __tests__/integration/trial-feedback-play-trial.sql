\set ON_ERROR_STOP on
-- A cancelled Google Play trial is a current feedback trial: the webhook gives 'subscription:base_plan' and a
-- millisecond end time, the RevenueCat customer read (provider_trial) gives the subscription ID and whole seconds.
BEGIN;
DO $$
DECLARE
  u uuid := 'dddd0000-0000-4000-8000-0000000000a1';
  r jsonb;
  ends timestamptz := date_trunc('second',now())+interval '8 days 0.379 seconds';
  ends_text text := to_char(date_trunc('second',ends) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"');
  play_snapshot jsonb;
BEGIN
  play_snapshot := jsonb_build_object('product_id','app.quiversurf.surf.pro','expires_at',ends_text,
    'will_renew',false,'billing_issue',false,'store','play_store');
  INSERT INTO auth.users(id,email) VALUES (u,'feedback-play@example.com');
  INSERT INTO public.profiles(id,email,analytics_is_real_user,notif_email_enabled,timezone)
  VALUES (u,'feedback-play@example.com',true,true,
    (SELECT name FROM pg_timezone_names WHERE extract(hour FROM now() AT TIME ZONE name) BETWEEN 10 AND 15 LIMIT 1));
  INSERT INTO public.user_entitlements(user_id,is_pro,is_trialing,will_renew,product_id,trial_ends_at)
  VALUES (u,true,true,false,'app.quiversurf.surf.pro:annual',ends);
  INSERT INTO public.revenuecat_provider_events(provider_event_id,app_user_id,environment,environment_verified,store,processed_at,product_id,period_type,event_type,purchased_at,expiration_at,event_timestamp)
  VALUES ('feedback-play-trial',u,'PRODUCTION',true,'PLAY_STORE',now(),'app.quiversurf.surf.pro:annual','TRIAL','INITIAL_PURCHASE',
    now()-interval '4 days',ends,now()-interval '4 days');
  INSERT INTO public.revenuecat_provider_events(provider_event_id,app_user_id,environment,environment_verified,store,processed_at,product_id,period_type,event_type,purchased_at,expiration_at,event_timestamp,cancellation_reason)
  VALUES ('feedback-play-trial-cancel',u,'PRODUCTION',true,'PLAY_STORE',now(),'app.quiversurf.surf.pro:annual','TRIAL','CANCELLATION',
    now()-interval '4 days',ends,now()-interval '2 days','UNSUBSCRIBE');
  INSERT INTO public.email_contact_state(user_id,approved_campaign,lifecycle_consent_at,consent_reference,history_reviewed_at,
    provider_access_active,entitlement_verified_until,entitlement_reference,provider_trial)
  VALUES (u,'startup-lifecycle-v1',now(),'play feedback fixture',now(),true,now()+interval '1 hour','provider fixture',play_snapshot);

  -- Play shape: the trial is current, and the result carries the webhook values.
  r := public.current_feedback_trial(u);
  ASSERT r IS NOT NULL,'a cancelled Play trial must be a current feedback trial';
  ASSERT r->>'store'='PLAY_STORE' AND r->>'product_id'='app.quiversurf.surf.pro:annual'
    AND (r->>'trial_ends_at')::timestamptz=ends AND r->>'cancellation_event_id'='feedback-play-trial-cancel',r::text;
  -- The lifecycle email for that trial is the feedback email.
  UPDATE public.trial_feedback_controls SET enabled=true;
  ASSERT public.evaluate_email_lifecycle(u)->>'job'='trial_feedback',public.evaluate_email_lifecycle(u)::text;
  ASSERT public.evaluate_email_lifecycle(u)->>'status'='due',public.evaluate_email_lifecycle(u)::text;

  -- A different subscription is not current.
  UPDATE public.email_contact_state SET provider_trial=play_snapshot||jsonb_build_object('product_id','other') WHERE user_id=u;
  ASSERT public.current_feedback_trial(u) IS NULL,'a different subscription must exit';
  UPDATE public.email_contact_state SET provider_trial=play_snapshot||jsonb_build_object('product_id','other:annual') WHERE user_id=u;
  ASSERT public.current_feedback_trial(u) IS NULL,'a different subscription with the same base plan must exit';

  -- An end time rounded up to the next second (0.621 s apart) is current too.
  UPDATE public.email_contact_state SET provider_trial=play_snapshot||jsonb_build_object(
    'expires_at',to_char((date_trunc('second',ends)+interval '1 second') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')) WHERE user_id=u;
  ASSERT public.current_feedback_trial(u) IS NOT NULL,'an end time rounded up must be current';

  -- An end time one second or more apart, or no end time, is not current.
  UPDATE public.email_contact_state SET provider_trial=play_snapshot||jsonb_build_object(
    'expires_at',to_char((date_trunc('second',ends)+interval '2 seconds') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')) WHERE user_id=u;
  ASSERT public.current_feedback_trial(u) IS NULL,'an end time 1.621 s later must exit';
  UPDATE public.email_contact_state SET provider_trial=play_snapshot||jsonb_build_object(
    'expires_at',to_char((date_trunc('second',ends)-interval '1 second') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')) WHERE user_id=u;
  ASSERT public.current_feedback_trial(u) IS NULL,'an end time 1.379 s earlier must exit';
  UPDATE public.email_contact_state SET provider_trial=play_snapshot-'expires_at' WHERE user_id=u;
  ASSERT public.current_feedback_trial(u) IS NULL,'a snapshot without an end time must exit';
  UPDATE public.email_contact_state SET provider_trial=play_snapshot-'product_id' WHERE user_id=u;
  ASSERT public.current_feedback_trial(u) IS NULL,'a snapshot without a product must exit';

  -- The other snapshot rules still hold for the Play shape.
  UPDATE public.email_contact_state SET provider_trial=play_snapshot||'{"will_renew":true}' WHERE user_id=u;
  ASSERT public.current_feedback_trial(u) IS NULL,'fresh snapshot must agree';
  UPDATE public.email_contact_state SET provider_trial=play_snapshot||'{"store":"app_store"}' WHERE user_id=u;
  ASSERT public.current_feedback_trial(u) IS NULL,'the snapshot store must agree';

  -- App Store shape (no base plan, whole seconds, equal on both sides) is still current.
  UPDATE public.user_entitlements SET product_id='app.quiversurf.surf.pro.annual',trial_ends_at=date_trunc('second',ends) WHERE user_id=u;
  UPDATE public.revenuecat_provider_events SET product_id='app.quiversurf.surf.pro.annual',expiration_at=date_trunc('second',ends),store='APP_STORE'
  WHERE app_user_id=u;
  UPDATE public.email_contact_state SET provider_trial=play_snapshot||jsonb_build_object('store','app_store','product_id','app.quiversurf.surf.pro.annual')
  WHERE user_id=u;
  ASSERT public.current_feedback_trial(u) IS NOT NULL,'an App Store trial must stay current';
  UPDATE public.email_contact_state SET provider_trial=provider_trial||jsonb_build_object('product_id','app.quiversurf.surf.pro') WHERE user_id=u;
  ASSERT public.current_feedback_trial(u) IS NULL,'a different App Store product must exit';
END $$;
ROLLBACK;
