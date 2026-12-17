-- Accept Google Play trials in current_feedback_trial. A cancelled Play trial was never a current feedback trial:
-- the webhook writes user_entitlements.product_id as 'subscription:base_plan' (app.quiversurf.surf.pro:annual) and
-- trial_ends_at with milliseconds, but email_contact_state.provider_trial (the RevenueCat customer read) gives
-- 'app.quiversurf.surf.pro' and whole seconds. The two provider_trial comparisons now use the part before ':' and
-- accept an end time less than 1 second apart (the same rule as evaluate_email_lifecycle in
-- 20261216150000_lifecycle_play_trial_match.sql). App Store IDs have no ':' and whole seconds, so they compare as before.
-- The function is the 20260913150000 text with only those two comparisons changed.
-- Signature, language, volatility, search_path and grants are unchanged (CREATE OR REPLACE keeps the grants
-- of 20260913150000: EXECUTE for service_role only).
-- Rollback: re-apply the current_feedback_trial body of 20260913150000_trial_cancellation_feedback.sql with CREATE OR REPLACE.
BEGIN;

CREATE OR REPLACE FUNCTION public.current_feedback_trial(p_user_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('trial_event_id',t.provider_event_id,'cancellation_event_id',c.provider_event_id,
   'store',t.store,'cancelled_at',c.event_timestamp,'trial_ends_at',t.expiration_at,'product_id',t.product_id)
 FROM public.user_entitlements e
 JOIN public.email_contact_state s ON s.user_id=e.user_id
 JOIN public.profiles p ON p.id=e.user_id AND p.deleted_at IS NULL
 JOIN public.revenuecat_provider_events t ON t.app_user_id=e.user_id AND t.product_id=e.product_id
   AND t.environment='PRODUCTION' AND t.environment_verified AND t.store IN ('APP_STORE','PLAY_STORE','STRIPE','RC_BILLING') AND t.period_type='TRIAL'
   AND t.event_type='INITIAL_PURCHASE' AND t.processed_at IS NOT NULL AND t.purchased_at<=now()
   AND t.expiration_at=e.trial_ends_at
 JOIN public.revenuecat_provider_events c ON c.app_user_id=e.user_id AND c.product_id=t.product_id
   AND c.environment='PRODUCTION' AND c.environment_verified AND c.store=t.store AND c.period_type='TRIAL'
   AND c.event_type='CANCELLATION' AND c.cancellation_reason='UNSUBSCRIBE' AND c.processed_at IS NOT NULL
   AND c.purchased_at=t.purchased_at AND c.expiration_at=t.expiration_at
   AND c.event_timestamp BETWEEN t.event_timestamp AND now()
 WHERE e.user_id=p_user_id AND e.is_pro IS TRUE AND e.is_trialing IS TRUE AND e.will_renew IS FALSE
   AND e.trial_ends_at>now() AND s.provider_access_active IS TRUE
   AND s.entitlement_verified_until BETWEEN now()+interval '1 second' AND now()+interval '24 hours'
   AND split_part(s.provider_trial->>'product_id',':',1)=split_part(e.product_id,':',1)
   AND abs(extract(epoch FROM ((s.provider_trial->>'expires_at')::timestamptz-e.trial_ends_at)))<1
   AND s.provider_trial->>'will_renew'='false' AND s.provider_trial->>'billing_issue'='false'
   AND upper(s.provider_trial->>'store')=t.store
   AND NOT EXISTS (SELECT 1 FROM public.revenuecat_provider_events later WHERE later.app_user_id=e.user_id
     AND later.environment='PRODUCTION' AND later.processed_at IS NOT NULL AND later.event_timestamp>=c.event_timestamp
     AND later.event_type IN ('UNCANCELLATION','RENEWAL','PRODUCT_CHANGE','EXPIRATION','BILLING_ISSUE','TRANSFER'))
   AND NOT EXISTS (SELECT 1 FROM public.earned_pro_grants g WHERE g.user_id=e.user_id AND g.revoked_at IS NULL AND g.expires_at>now())
 ORDER BY c.event_timestamp DESC,t.event_timestamp DESC LIMIT 1;
$$;

COMMIT;
