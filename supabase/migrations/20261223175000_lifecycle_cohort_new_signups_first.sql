-- Check new signups on every email-lifecycle run until they have a welcome.
-- The cohort takes 50 contacts per run, oldest check first. With about 600 contacts that is one check a day each, but the
-- welcome can only send 09:00-17:00 local within 48 hours of signup, so new users could be checked only outside those hours.
-- Order now: overdue unsent recipients (unchanged), then signups under 48 hours old with no welcome, then everyone else.
-- Only the order changes. evaluate_email_lifecycle still decides who gets an email, and the 50 limit stays.
-- Rollback: re-create email_lifecycle_cohort from 20261007030000_activate_startup_lifecycle_v2.sql.
BEGIN;

CREATE OR REPLACE FUNCTION public.email_lifecycle_cohort() RETURNS jsonb LANGUAGE sql SET search_path=public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(user_id),'[]'::jsonb) FROM (
  SELECT s.user_id FROM public.email_contact_state s
  JOIN public.email_contact_controls c ON c.singleton AND s.approved_campaign=c.automation_campaign
  JOIN auth.users u ON u.id=s.user_id
  LEFT JOIN public.email_lifecycle_recipients r ON r.user_id=s.user_id
  ORDER BY coalesce(r.status='due' AND r.first_due_at<now()-interval '30 minutes'
    AND r.evaluated_at<now()-interval '30 minutes' AND NOT EXISTS(
    SELECT 1 FROM public.email_contact_attempts a
    WHERE a.user_id=r.user_id AND a.lifecycle_job=r.job AND a.episode=r.episode
      AND a.state NOT IN ('cancelled','failed')
  ), false) DESC,
  (u.created_at>now()-interval '48 hours' AND NOT EXISTS(
    SELECT 1 FROM public.email_contact_attempts a
    WHERE a.user_id=s.user_id AND a.lifecycle_job='welcome' AND a.state NOT IN ('cancelled','failed')
  ) AND NOT EXISTS(
    SELECT 1 FROM public.email_send_log l
    WHERE l.user_id=s.user_id AND l.email_type IN ('welcome','founder_story','trial_started')
  )) DESC, r.evaluated_at NULLS FIRST, s.user_id
  LIMIT 50
 ) cohort;
$$;

COMMIT;
