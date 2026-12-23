\set ON_ERROR_STOP on
-- Runs after two runs of 20261223175000_lifecycle_cohort_new_signups_first.sql. Everything rolls back.
BEGIN;
UPDATE public.email_contact_state SET approved_campaign=NULL;
INSERT INTO auth.users(id,email,created_at,email_confirmed_at)
 SELECT ('c0de0000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'cohort-'||i||'@example.com',now()-interval '30 days',now()-interval '30 days'
 FROM generate_series(1,60) i;
-- 101 waits for a welcome, 102 has one, 103 has an earlier one in the send log, 104 is past 48 hours, 105 had a cancelled try,
-- 106 is overdue and unsent.
INSERT INTO auth.users(id,email,created_at,email_confirmed_at)
 SELECT ('c0de0000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'cohort-'||i||'@example.com',now()-age,now()-age
 FROM (VALUES (101,interval '10 hours'),(102,interval '10 hours'),(103,interval '10 hours'),(104,interval '49 hours'),
  (105,interval '10 hours'),(106,interval '5 days')) v(i,age);
INSERT INTO public.profiles(id,email,analytics_is_real_user,notif_email_enabled,timezone)
 SELECT id,email,true,true,'UTC' FROM auth.users WHERE email LIKE 'cohort-%';
INSERT INTO public.email_contact_state(user_id,approved_campaign)
 SELECT u.id,c.automation_campaign FROM auth.users u CROSS JOIN public.email_contact_controls c WHERE c.singleton AND u.email LIKE 'cohort-%';
-- Everyone in the backlog was checked before the new signups, so oldest-check-first alone would leave the signups out.
INSERT INTO public.email_lifecycle_recipients(user_id,status,reason,evaluated_at)
 SELECT id,'quiet','no_relevant_job',now()-interval '20 hours' FROM auth.users WHERE email LIKE 'cohort-%' AND created_at=now()-interval '30 days';
INSERT INTO public.email_lifecycle_recipients(user_id,status,reason,evaluated_at)
 SELECT id,'deferred','cadence_or_quiet_hours',now()-interval '1 hour' FROM auth.users
 WHERE email LIKE 'cohort-%' AND created_at<>now()-interval '30 days' AND email<>'cohort-106@example.com';
ALTER TABLE public.email_lifecycle_recipients DISABLE TRIGGER track_email_due_age;
INSERT INTO public.email_lifecycle_recipients(user_id,job,episode,status,reason,evaluated_at,first_due_at)
 VALUES ('c0de0000-0000-4000-8000-000000000106','activation','onboarding','due','eligible',now()-interval '1 hour',now()-interval '2 hours');
ALTER TABLE public.email_lifecycle_recipients ENABLE TRIGGER track_email_due_age;
INSERT INTO public.email_contact_attempts(user_id,email_type,lifecycle_job,episode,state) VALUES
 ('c0de0000-0000-4000-8000-000000000102','welcome','welcome','onboarding','accepted'),
 ('c0de0000-0000-4000-8000-000000000105','welcome','welcome','onboarding','cancelled');
INSERT INTO public.email_send_log(user_id,email_type,sent_at) VALUES ('c0de0000-0000-4000-8000-000000000103','founder_story',now()-interval '9 hours');

SET LOCAL ROLE service_role;
DO $$ DECLARE cohort jsonb := public.email_lifecycle_cohort(); p text := 'c0de0000-0000-4000-8000-000000000'; BEGIN
 ASSERT jsonb_array_length(cohort)=50,'the run limit must stay 50';
 ASSERT cohort->>0=p||'106','an overdue unsent recipient still goes first';
 ASSERT cohort ? (p||'101'),'a new signup with no welcome must be checked on every run';
 ASSERT cohort ? (p||'105'),'a cancelled welcome try must not end the priority';
 ASSERT NOT cohort ? (p||'102'),'a sent welcome ends the priority';
 ASSERT NOT cohort ? (p||'103'),'an earlier founder email ends the priority';
 ASSERT NOT cohort ? (p||'104'),'the priority ends after 48 hours';
END $$;
RESET ROLE;
ROLLBACK;

DO $$ BEGIN
 ASSERT has_function_privilege('service_role','public.email_lifecycle_cohort()','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.email_lifecycle_cohort()','EXECUTE')
  AND NOT has_function_privilege('anon','public.email_lifecycle_cohort()','EXECUTE'),'grants changed';
END $$;
