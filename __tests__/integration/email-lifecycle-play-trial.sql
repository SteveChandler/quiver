\set ON_ERROR_STOP on
-- A Google Play trial is verified: the webhook gives 'subscription:base_plan' and a millisecond end time,
-- the RevenueCat customer read (provider_trial) gives the subscription ID and whole seconds.
BEGIN;
DO $$
DECLARE
  u uuid := '66666666-6666-4666-8666-666666666668';
  d jsonb;
  ends timestamptz := date_trunc('second',now())+interval '13 days 0.379 seconds';
  ends_text text := to_char(date_trunc('second',ends) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"');
BEGIN
  UPDATE public.email_contact_controls SET enabled=true,lifecycle_enabled=true,daily_cap=NULL WHERE singleton;
  INSERT INTO auth.users(id,email,created_at,email_confirmed_at)
  VALUES (u,'play-trial@example.com',now()-interval '1 day',now()-interval '1 day');
  INSERT INTO public.profiles(id,email,analytics_is_real_user,notif_email_enabled,timezone,home_beach_id)
  VALUES (u,'play-trial@example.com',true,true,'America/Los_Angeles',NULL);
  INSERT INTO public.email_contact_state(
    user_id,approved_campaign,lifecycle_consent_at,consent_reference,history_reviewed_at,
    entitlement_verified_until,entitlement_reference,provider_access_active,provider_trial
  )
  VALUES (u,'startup-lifecycle-v1',now(),'play trial fixture',now(),now()+interval '1 hour','fixture',true,
    jsonb_build_object('store','play_store','product_id','app.quiversurf.surf.pro','expires_at',ends_text));
  INSERT INTO public.user_entitlements(user_id,is_pro,is_trialing,product_id,trial_ends_at)
  VALUES (u,true,true,'app.quiversurf.surf.pro:annual',ends);
  INSERT INTO public.revenuecat_provider_events(app_user_id_status,provider_event_id,app_user_id,environment,processed_at,product_id,period_type,event_type,purchased_at,expiration_at,event_timestamp)
  VALUES ('uuid','play-trial',u,'PRODUCTION',now(),'app.quiversurf.surf.pro:annual','TRIAL','INITIAL_PURCHASE',now()-interval '20 hours',
    ends,now()-interval '20 hours');

  -- Play shape: verified, so trial_support is the job.
  d := public.evaluate_email_lifecycle(u);
  ASSERT d->>'reason' IS DISTINCT FROM 'trial_unverified',d::text;
  ASSERT d->>'job'='trial_support',d::text;

  -- A different subscription is still held.
  UPDATE public.email_contact_state SET provider_trial=provider_trial||jsonb_build_object('product_id','other') WHERE user_id=u;
  d := public.evaluate_email_lifecycle(u);
  ASSERT d->>'status'='held' AND d->>'reason'='trial_unverified',d::text;
  UPDATE public.email_contact_state SET provider_trial=provider_trial||jsonb_build_object('product_id','other:annual') WHERE user_id=u;
  d := public.evaluate_email_lifecycle(u);
  ASSERT d->>'status'='held' AND d->>'reason'='trial_unverified',d::text;

  -- An end time rounded up to the next second (0.621 s apart) is verified too.
  UPDATE public.email_contact_state SET provider_trial=provider_trial||jsonb_build_object('product_id','app.quiversurf.surf.pro',
    'expires_at',to_char((date_trunc('second',ends)+interval '1 second') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')) WHERE user_id=u;
  d := public.evaluate_email_lifecycle(u);
  ASSERT d->>'job'='trial_support',d::text;

  -- An end time one second or more apart is still held.
  UPDATE public.email_contact_state SET provider_trial=provider_trial||jsonb_build_object('product_id','app.quiversurf.surf.pro',
    'expires_at',to_char((date_trunc('second',ends)+interval '2 seconds') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')) WHERE user_id=u;
  d := public.evaluate_email_lifecycle(u);
  ASSERT d->>'status'='held' AND d->>'reason'='trial_unverified',d::text;
  UPDATE public.email_contact_state SET provider_trial=provider_trial||jsonb_build_object(
    'expires_at',to_char((date_trunc('second',ends)-interval '1 second') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')) WHERE user_id=u;
  d := public.evaluate_email_lifecycle(u);
  ASSERT d->>'status'='held' AND d->>'reason'='trial_unverified',d::text;

  -- App Store shape (no base plan, whole seconds, equal on both sides) is still verified.
  UPDATE public.user_entitlements SET product_id='app.quiversurf.surf.pro.annual',trial_ends_at=date_trunc('second',ends) WHERE user_id=u;
  UPDATE public.revenuecat_provider_events SET product_id='app.quiversurf.surf.pro.annual',expiration_at=date_trunc('second',ends)
  WHERE provider_event_id='play-trial';
  UPDATE public.email_contact_state SET provider_trial=jsonb_build_object('store','app_store','product_id','app.quiversurf.surf.pro.annual',
    'expires_at',ends_text) WHERE user_id=u;
  d := public.evaluate_email_lifecycle(u);
  ASSERT d->>'job'='trial_support',d::text;
  UPDATE public.email_contact_state SET provider_trial=provider_trial||jsonb_build_object('product_id','app.quiversurf.surf.pro') WHERE user_id=u;
  d := public.evaluate_email_lifecycle(u);
  ASSERT d->>'status'='held' AND d->>'reason'='trial_unverified',d::text;
END $$;
ROLLBACK;
