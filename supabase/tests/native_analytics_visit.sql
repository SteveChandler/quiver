-- Run only in the disposable cluster provisioned by the matching test script.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users,
  allow_implicit_tracking boolean,
  deleted_at timestamptz,
  is_mock boolean,
  is_system_account boolean,
  analytics_is_real_user boolean
);
GRANT SELECT ON public.profiles TO service_role;
\ir ../migrations/20260718141000_get_my_analytics_tracking_allowed.sql
\ir ../migrations/20261215183000_add_native_analytics_visit_measurement.sql

INSERT INTO auth.users VALUES
 ('aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa'), ('bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb'),
 ('cccccccc-3333-4333-8333-cccccccccccc');
INSERT INTO public.profiles (id, allow_implicit_tracking, is_mock) SELECT
  id, true, id::text LIKE 'cccccccc-%' FROM auth.users;

CREATE FUNCTION public.fixture_assert(ok boolean, reason text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: %', reason; END IF;
END;
$$;

SELECT public.fixture_assert(
  NOT has_function_privilege('anon','public.record_native_analytics_visit_event_v1(uuid,uuid,text,timestamptz,text,integer,integer,text)','EXECUTE')
  AND NOT has_table_privilege('authenticated','public.native_analytics_visit_report_v1','SELECT')
  AND NOT has_table_privilege('authenticated','public.native_analytics_visit_actions','INSERT')
  AND NOT has_table_privilege('anon','public.native_analytics_visit_action_report_v1','SELECT')
  AND NOT has_table_privilege('authenticated','public.native_analytics_visit_control','UPDATE'),
  'ordinary users cannot reach report/write tables/control or unauthenticated RPC');

SET ROLE authenticated;
SET request.jwt.claim.sub = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
SELECT public.fixture_assert(
  public.record_native_analytics_visit_event_v1(auth.uid(), '11111111-1111-4111-8111-111111111111', 'open', now(), 'ios', NULL, NULL, NULL) = 'disabled',
  'processor disabled by default');
RESET ROLE;
UPDATE public.native_analytics_visit_control SET enabled = true;
\ir ../migrations/20261215183000_add_native_analytics_visit_measurement.sql

BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
DO $$
DECLARE
  owner_a uuid := auth.uid();
  owner_b uuid := 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
  recorded_id uuid := '11111111-1111-4111-8111-111111111111';
  killed_id uuid := '22222222-2222-4222-8222-222222222222';
  started timestamptz := now() - interval '30 seconds';
  acted timestamptz := now() - interval '20 seconds';
  stopped timestamptz := now() - interval '10 seconds';
BEGIN
  PERFORM public.fixture_assert(
    public.record_native_analytics_visit_event_v1(owner_b, recorded_id, 'open', started, 'ios', NULL, NULL, NULL) = 'not_authorized', 'reject expected account mismatch');
  PERFORM public.fixture_assert(
    public.record_native_analytics_visit_event_v1(owner_a, recorded_id, 'action', acted, NULL, NULL, 1, 'beach_view') = 'missing_visit', 'no orphan actions');
  PERFORM public.fixture_assert(
    public.record_native_analytics_visit_event_v1(owner_a, recorded_id, 'open', now() - interval '25 hours', 'ios', NULL, NULL, NULL) = 'invalid', 'older than 24 hours rejected');
  PERFORM public.fixture_assert(
    public.record_native_analytics_visit_event_v1(owner_a, recorded_id, 'open', clock_timestamp() + interval '10 minutes', 'ios', NULL, NULL, NULL) = 'invalid', 'more than 5 minutes ahead rejected');
  PERFORM public.fixture_assert(
    public.record_native_analytics_visit_event_v1(owner_a, recorded_id, NULL, started, NULL, NULL, NULL, NULL) = 'invalid', 'missing kind rejected');
  PERFORM public.fixture_assert(
    public.record_native_analytics_visit_event_v1(owner_a, recorded_id, 'open', started, 'ios', NULL, NULL, NULL) = 'recorded', 'first owner visit accepted');
  PERFORM public.fixture_assert(
    public.record_native_analytics_visit_event_v1(owner_a, recorded_id, 'open', started, 'ios', NULL, NULL, NULL) = 'duplicate', 'duplicate open idempotent');
  PERFORM public.fixture_assert(
    public.record_native_analytics_visit_event_v1(owner_a, recorded_id, 'open', started, 'android', NULL, NULL, NULL) = 'conflicting', 'conflicting retry cannot replace platform');
  PERFORM public.fixture_assert(
    public.record_native_analytics_visit_event_v1(owner_a, recorded_id, 'action', acted, NULL, NULL, 201, 'beach_view') = 'invalid', 'sequence cap');
  PERFORM public.fixture_assert(
    public.record_native_analytics_visit_event_v1(owner_a, recorded_id, 'action', acted, NULL, NULL, 1, 'checkout_open') = 'invalid', 'unknown action cannot be stored');
  PERFORM public.fixture_assert(
    public.record_native_analytics_visit_event_v1(owner_a, recorded_id, 'action', started - interval '1 second', NULL, NULL, 1, 'beach_view') = 'invalid', 'before start cannot enter timeline');
  PERFORM public.fixture_assert(
    public.record_native_analytics_visit_event_v1(owner_a, recorded_id, 'action', acted, NULL, NULL, 1, 'beach_view') = 'recorded', 'allowlisted action stored');
  PERFORM public.fixture_assert(
    public.record_native_analytics_visit_event_v1(owner_a, recorded_id, 'close', acted - interval '1 second', NULL, 0, NULL, NULL) = 'invalid', 'close cannot precede recorded action');
  PERFORM public.fixture_assert(
    public.record_native_analytics_visit_event_v1(owner_a, recorded_id, 'close', stopped, NULL, 100000, NULL, NULL) = 'invalid', 'duration cannot exceed observed time');
  PERFORM public.fixture_assert(
    public.record_native_analytics_visit_event_v1(owner_a, recorded_id, 'close', stopped, NULL, 1500, NULL, NULL) = 'recorded', 'store exact foreground milliseconds');
  PERFORM public.fixture_assert(
    public.record_native_analytics_visit_event_v1(owner_a, recorded_id, 'close', stopped, NULL, 1500, NULL, NULL) = 'duplicate', 'close idempotent');
  PERFORM public.fixture_assert(
    public.record_native_analytics_visit_event_v1(owner_a, recorded_id, 'close', stopped, NULL, 0, NULL, NULL) = 'conflicting', 'close never overwritten');
  PERFORM public.fixture_assert(
    public.record_native_analytics_visit_event_v1(owner_a, recorded_id, 'action', acted, NULL, NULL, 1, 'beach_view') = 'duplicate', 'no duplicate action on replay after close');
  PERFORM public.fixture_assert(
    public.record_native_analytics_visit_event_v1(owner_a, recorded_id, 'action', stopped, NULL, NULL, 2, 'beach_view') = 'already_closed', 'no new action after close');
  PERFORM public.fixture_assert(
    public.record_native_analytics_visit_event_v1(owner_a, killed_id, 'open', started, 'ios', NULL, NULL, NULL) = 'recorded', 'missing-end fixture');
END;
$$;
SET LOCAL request.jwt.claim.sub = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
SELECT public.fixture_assert(
  public.record_native_analytics_visit_event_v1(auth.uid(), '11111111-1111-4111-8111-111111111111', 'action', now(), NULL, NULL, 1, 'beach_view') = 'missing_visit',
  'same visit ID under another account cannot attach to first account');
SELECT public.fixture_assert(
  public.record_native_analytics_visit_event_v1(auth.uid(), '11111111-1111-4111-8111-111111111111', 'open', now(), 'android', NULL, NULL, NULL) = 'recorded',
  'same visit ID may open independently under different account');
SET LOCAL request.jwt.claim.sub = 'cccccccc-3333-4333-8333-cccccccccccc';
SELECT public.fixture_assert(
  public.record_native_analytics_visit_event_v1(auth.uid(), '11111111-1111-4111-8111-111111111111', 'open', now(), 'android', NULL, NULL, NULL) = 'suppressed',
  'mock account never contributes');
COMMIT;

SET ROLE service_role;
SELECT public.fixture_assert(
  (SELECT count(*) FROM public.native_analytics_visit_report_v1) = 3 AND
  (SELECT count(*) FROM public.native_analytics_visit_report_v1 WHERE measurement_status = 'incomplete' AND foreground_ms IS NULL) = 2 AND
  (SELECT count(*) FROM public.native_analytics_visit_report_v1 WHERE measurement_status = 'measured' AND foreground_ms = 1500) = 1 AND
  (SELECT count(*) FROM public.native_analytics_visit_action_report_v1) = 1,
  'private report projects only exact duration, incomplete NULL, and account-scoped action list');
RESET ROLE;

UPDATE public.profiles SET allow_implicit_tracking = false WHERE id = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
SET ROLE authenticated;
SET request.jwt.claim.sub = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
SELECT public.fixture_assert(
  public.record_native_analytics_visit_event_v1(auth.uid(), '22222222-2222-4222-8222-222222222222', 'close', now(), NULL, 1000, NULL, NULL) = 'suppressed',
  'server blocks in-flight close after opt-out');
RESET ROLE;
SET ROLE service_role;
SELECT public.fixture_assert(
  (SELECT count(*) FROM public.native_analytics_visit_report_v1) = 1 AND
  NOT EXISTS (SELECT FROM public.native_analytics_visit_action_report_v1),
  'private views remove opt-out rows immediately');
RESET ROLE;


-- Cap: account b has 1 visit. Fill to 500 in the last 24 hours, then a new open is refused.
INSERT INTO public.native_analytics_visits (user_id, visit_id, platform, opened_at)
SELECT 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb', gen_random_uuid(), 'android', now() - interval '1 hour'
FROM generate_series(1, 499);
SET ROLE authenticated;
SET request.jwt.claim.sub = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
SELECT public.fixture_assert(
  public.record_native_analytics_visit_event_v1(auth.uid(), '33333333-3333-4333-8333-333333333333', 'open', now(), 'android', NULL, NULL, NULL) = 'rate_limited',
  'visit 501 in 24 hours is refused');
SELECT public.fixture_assert(
  public.record_native_analytics_visit_event_v1(auth.uid(), '11111111-1111-4111-8111-111111111111', 'action', now(), NULL, NULL, 1, 'beach_view') = 'recorded',
  'an open visit under the cap still accepts actions');
RESET ROLE;
SELECT public.fixture_assert(
  (SELECT count(*) FROM public.native_analytics_visits WHERE user_id = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb') = 500,
  'refused open stores nothing');

-- Account deletion soft-deletes the profile. The trigger removes that account's rows only.
UPDATE public.profiles SET deleted_at = now() WHERE id = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
SELECT public.fixture_assert(
  NOT EXISTS (SELECT FROM public.native_analytics_visits WHERE user_id = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb')
  AND NOT EXISTS (SELECT FROM public.native_analytics_visit_actions WHERE user_id = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb')
  AND (SELECT count(*) FROM public.native_analytics_visits WHERE user_id = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa') = 2,
  'profile deletion purges that account and no other');
UPDATE public.profiles SET allow_implicit_tracking = true WHERE id = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
SELECT public.fixture_assert(
  (SELECT count(*) FROM public.native_analytics_visits WHERE user_id = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa') = 2,
  'an unrelated profile update purges nothing');
