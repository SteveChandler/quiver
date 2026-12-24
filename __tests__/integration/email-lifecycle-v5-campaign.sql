\set ON_ERROR_STOP on
-- The v5 row is inserted approved, but the live campaign does not move until the separate switch.
CREATE TEMP TABLE v5_before AS SELECT automation_campaign FROM public.email_contact_controls WHERE singleton;
\ir ../../supabase/migrations/20261224140000_startup_lifecycle_v5_campaign.sql
\ir ../../supabase/migrations/20261224140000_startup_lifecycle_v5_campaign.sql
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.email_campaigns WHERE id='startup-lifecycle-v5' AND version=5 AND status='approved'
    AND content_hash='cf963589866f5c6cbdf296a324be4ff7e2dd34a5c5b3d2ba27b014a198c7ff72' AND expires_at>now())=1,'v5 row missing or not approved';
  ASSERT (SELECT automation_campaign FROM public.email_contact_controls WHERE singleton) IS NOT DISTINCT FROM (SELECT automation_campaign FROM v5_before),
    'the v5 migration switched the live campaign by itself';
  ASSERT NOT EXISTS (SELECT 1 FROM public.email_contact_state WHERE approved_campaign='startup-lifecycle-v5'),'contacts moved without the switch';
END $$;

-- The documented switch moves every eligible contact and the cohort to v5.
BEGIN;
UPDATE public.email_contact_controls SET automation_campaign='startup-lifecycle-v5' WHERE singleton;
DO $$ DECLARE moved integer; BEGIN
  LOOP moved := public.refresh_lifecycle_enrollment(); EXIT WHEN moved = 0; END LOOP;
  ASSERT (SELECT count(*) FROM public.email_contact_state WHERE approved_campaign='startup-lifecycle-v5')>0,'no contact moved to v5';
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(public.email_lifecycle_cohort()) u
    JOIN public.email_contact_state s ON s.user_id = u::uuid WHERE s.approved_campaign IS DISTINCT FROM 'startup-lifecycle-v5') THEN
    RAISE EXCEPTION 'cohort returned a contact outside v5'; END IF;
END $$;
ROLLBACK;
DROP TABLE v5_before;
