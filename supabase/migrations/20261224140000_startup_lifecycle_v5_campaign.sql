-- Add the lifecycle campaign v5: v3 with the "Good for who?" welcome email. Insert only.
-- This migration does NOT switch email_contact_controls.automation_campaign; the live campaign stays as it is.
-- content_hash = LIFECYCLE_CONTENT_HASH with TRIAL_FEEDBACK_ENABLED=true and LIFECYCLE_V5_ENABLED=true
-- (pinned by __tests__/lib/mailer/lifecycle-email-v5.test.tsx). With LIFECYCLE_V5_ENABLED unset the
-- app keeps the v3 hash, so this row has no effect until the switch in the PR notes is done.
-- Rollback: DELETE FROM public.email_campaigns WHERE id='startup-lifecycle-v5'
--   AND NOT EXISTS (SELECT 1 FROM public.email_contact_state WHERE approved_campaign='startup-lifecycle-v5')
--   AND (SELECT automation_campaign FROM public.email_contact_controls WHERE singleton) IS DISTINCT FROM 'startup-lifecycle-v5';
BEGIN;

INSERT INTO public.email_campaigns(id, version, content_hash, status, owner, approved_by, approved_at, expires_at)
VALUES ('startup-lifecycle-v5', 5, '111a04b80f174c2891e8a48d5724a2bf0cca89ed5929545c3cfc29de66c00f44',
  'approved', 'Steven', 'steven:good-for-who-welcome:20261224', now(), now() + interval '90 days')
ON CONFLICT (id) DO NOTHING;

COMMIT;
