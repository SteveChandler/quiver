\set ON_ERROR_STOP on
-- Only the disposable cluster created by scripts/test-match-score-new-break-type-copy-postgres.sh.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), 'service_role')
$$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
CREATE TABLE public.profiles (id uuid PRIMARY KEY, experience_level text);
CREATE TABLE public.beaches (
  id uuid PRIMARY KEY, break_type text, wind_offshore_deg numeric,
  preferred_tide_ft_min numeric, preferred_tide_ft_max numeric
);
CREATE TABLE public.boards (id uuid PRIMARY KEY, board_type text, name text, dimensions text);
CREATE TABLE public.sessions (
  id uuid PRIMARY KEY, user_id uuid, beach_id uuid, board_id uuid,
  board_snapshot jsonb, rating integer, status text, arrival_time timestamptz,
  deleted_at timestamptz, session_decomposition jsonb
);
CREATE TABLE public.session_forecast_snapshots (session_id uuid PRIMARY KEY, forecast_snapshot jsonb);
\ir ../migrations/20260420180000_add_parse_numeric_from_text.sql
\ir ../migrations/20260609201625_session_fit_match_score.sql
\ir ../migrations/20260923040000_share_match_score_inputs.sql
\ir ../migrations/20260927230000_board_model_merge_match_score.sql
\ir ../migrations/20260929120000_match_score_om_similarity_period.sql

\ir ../migrations/20261002200000_match_score_missing_inputs_neutral.sql
\ir ../migrations/20261010140000_match_score_hashable_joins.sql
\ir ../migrations/20261124180000_match_score_max_logged_wave.sql
\ir ../migrations/20261126120000_match_score_starter_body_copy.sql

CREATE FUNCTION fixture_id(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
-- Three beaches: 'beach', 'reef', and no break type (which pools every break type).
INSERT INTO public.profiles VALUES (fixture_id(1),'advanced'),(fixture_id(2),'intermediate'),
  (fixture_id(3),'beginner'),(fixture_id(4),'advanced'),(fixture_id(5),'intermediate');
INSERT INTO public.beaches VALUES (fixture_id(101),'beach',90,1,5),(fixture_id(102),'reef',270,NULL,NULL),
  (fixture_id(103),NULL,NULL,2,4);
-- User 1: 30 sessions rated 1-5 at every beach (learned). User 2: 8 sessions, all rated 2, at every
-- beach (no_positive_sessions). User 3: 3 sessions (starter). User 4: none (starter).
INSERT INTO public.sessions
SELECT fixture_id(1000+user_n*100+n), fixture_id(user_n), fixture_id(101+(n % 3)), NULL, NULL,
  CASE WHEN user_n = 2 THEN 2 ELSE 1+(n % 5) END, 'completed', now()-n*interval '1 day', NULL, NULL
FROM (VALUES (1,30),(2,8),(3,3)) AS users(user_n,session_n)
CROSS JOIN LATERAL generate_series(1,session_n) n;
INSERT INTO public.session_forecast_snapshots
SELECT s.id, jsonb_strip_nulls(jsonb_build_object(
  'wave_height', (2+(k % 6))::text || ' ft',
  'wave_period', (8+(k % 8))::text || 's',
  'wind_speed', CASE WHEN k % 7 = 0 THEN NULL ELSE (k % 18)::text || ' mph' END,
  'wind_direction_deg', CASE WHEN k % 9 = 0 THEN NULL ELSE ((k*37) % 360)::text END,
  'tide_height', CASE WHEN k % 11 = 0 THEN '-- ft' ELSE ((k % 6)*0.7)::text || ' ft' END,
  'tide_status', 'incoming'))
FROM (SELECT id, row_number() OVER (ORDER BY id) k FROM public.sessions) s;
-- User 5: 6 good sessions, all at the 'beach' break. At the 'reef' beach this user has 6 rated
-- sessions but none at that break type: the neutral branch this migration changes.
INSERT INTO public.sessions
SELECT fixture_id(1500+n), fixture_id(5), fixture_id(101), NULL, NULL, 4+(n % 2), 'completed',
  now()-n*interval '1 day', NULL, NULL FROM generate_series(1,6) n;
INSERT INTO public.session_forecast_snapshots
SELECT fixture_id(1500+n), jsonb_build_object('wave_height','3 ft','wave_period','10s','wind_speed','5 mph',
  'wind_direction_deg','90','tide_height','2 ft') FROM generate_series(1,6) n;

CREATE TABLE fixture_slots AS
SELECT jsonb_agg(slot ORDER BY idx) AS slots FROM (
  SELECT b*1000+h AS idx, jsonb_strip_nulls(jsonb_build_object(
    'beach_id', fixture_id(100+b),
    'forecast_at', to_char(timestamptz '2026-10-10 00:00+00' + h*interval '1 hour', 'YYYY-MM-DD"T"HH24:MI:SS"+00:00"'),
    'wave_height', (1+(h % 7))::text,
    'wave_period', (7+(h % 9))::text,
    'wind_speed', CASE WHEN h % 5 = 0 THEN '' ELSE (h % 20)::text END,
    'wind_direction', CASE WHEN h % 6 = 0 THEN 'null' ELSE ((h*29) % 360)::text END,
    'tide_height', CASE WHEN h % 4 = 0 THEN '-- ft' ELSE ((h % 8)*0.5)::text END)) AS slot
  FROM generate_series(1,3) b CROSS JOIN generate_series(0,47) h
) s;
CREATE FUNCTION all_scores() RETURNS TABLE(user_n integer, slot_idx integer, beach_id uuid, forecast_at text, result jsonb)
LANGUAGE sql AS $$
  SELECT u, m.* FROM generate_series(1,5) u
  CROSS JOIN LATERAL public.compute_user_match_scores(fixture_id(u),
    ARRAY[fixture_id(101),fixture_id(102),fixture_id(103)], (SELECT slots FROM fixture_slots)) m
$$;
CREATE TABLE scores_before AS SELECT * FROM all_scores();

\ir ../migrations/20261205120000_match_score_new_break_type_copy.sql

CREATE TABLE scores_after AS SELECT * FROM all_scores();

DO $$
DECLARE old_text constant text := 'We know what you tend to avoid. Rate a few good sessions to sharpen your match.';
  new_text constant text := 'Not enough rated sessions at this kind of break yet. Rate one here and this gets personal.';
  before_n integer; after_n integer; neutral_n integer; neutral_bad integer; avoid_n integer; avoid_bad integer;
  missing integer; extra integer; states text;
BEGIN
  SELECT count(*) INTO before_n FROM scores_before;
  SELECT count(*) INTO after_n FROM scores_after;
  SELECT string_agg(DISTINCT result->>'state', ',' ORDER BY result->>'state') INTO states FROM scores_after;
  IF before_n <> 5 * 144 OR after_n <> before_n OR states IS DISTINCT FROM 'avoidance_learned,learned,starter' THEN
    RAISE EXCEPTION 'Fixture coverage: before %, after %, states %', before_n, after_n, states;
  END IF;
  -- (i) Neutral rows: only the text changes. score stays NULL, label and every other key the same.
  SELECT count(*), count(*) FILTER (WHERE a.result IS DISTINCT FROM
      jsonb_set(b.result, '{reason_bullets}', jsonb_build_array(new_text))
      OR b.result->'reason_bullets' IS DISTINCT FROM jsonb_build_array(old_text)
      OR a.result->'score' IS DISTINCT FROM 'null'::jsonb
      OR a.result->>'fit_label' IS DISTINCT FROM 'Need a few more ratings'
      OR a.result->>'state' IS DISTINCT FROM 'avoidance_learned')
    INTO neutral_n, neutral_bad
  FROM scores_before b JOIN scores_after a USING (user_n, slot_idx)
  WHERE b.result->>'profile_kind' = 'neutral';
  IF neutral_n = 0 OR neutral_bad <> 0
    OR neutral_n <> (SELECT count(*) FROM scores_after WHERE user_n = 5 AND beach_id = fixture_id(102)) THEN
    RAISE EXCEPTION 'Neutral rows: % rows, % wrong', neutral_n, neutral_bad;
  END IF;
  -- (ii) no_positive_sessions keeps the avoidance text (it is true there).
  SELECT count(*), count(*) FILTER (WHERE result->'reason_bullets' IS DISTINCT FROM jsonb_build_array(old_text)
      OR result->'score' IS DISTINCT FROM 'null'::jsonb)
    INTO avoid_n, avoid_bad FROM scores_after WHERE result->>'reason' = 'no_positive_sessions';
  IF avoid_n = 0 OR avoid_bad <> 0 THEN
    RAISE EXCEPTION 'no_positive_sessions rows: % rows, % wrong', avoid_n, avoid_bad;
  END IF;
  -- (iii) Every other row is unchanged.
  SELECT count(*) INTO missing FROM (SELECT * FROM scores_before WHERE result->>'profile_kind' IS DISTINCT FROM 'neutral'
    EXCEPT ALL SELECT * FROM scores_after WHERE result->>'profile_kind' IS DISTINCT FROM 'neutral') x;
  SELECT count(*) INTO extra FROM (SELECT * FROM scores_after WHERE result->>'profile_kind' IS DISTINCT FROM 'neutral'
    EXCEPT ALL SELECT * FROM scores_before WHERE result->>'profile_kind' IS DISTINCT FROM 'neutral') y;
  IF missing <> 0 OR extra <> 0 THEN
    RAISE EXCEPTION 'Other results changed: missing %, extra %', missing, extra;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = 'public.compute_user_match_scores(uuid,uuid[],jsonb)'::regprocedure
    AND 'enable_nestloop=off' = ANY(proconfig) AND prosecdef AND provolatile = 's') THEN
    RAISE EXCEPTION 'compute_user_match_scores must stay STABLE SECURITY DEFINER with enable_nestloop=off';
  END IF;
END $$;

-- (iv) The rollback (re-run 20261126120000) restores every row exactly.
\ir ../migrations/20261126120000_match_score_starter_body_copy.sql

DO $$
DECLARE missing integer; extra integer;
BEGIN
  SELECT count(*) INTO missing FROM (SELECT * FROM scores_before EXCEPT ALL SELECT * FROM all_scores()) x;
  SELECT count(*) INTO extra FROM (SELECT * FROM all_scores() EXCEPT ALL SELECT * FROM scores_before) y;
  IF missing <> 0 OR extra <> 0 THEN
    RAISE EXCEPTION 'Rollback did not restore results: missing %, extra %', missing, extra;
  END IF;
END $$;

SELECT 'match score new-break-type copy checks passed' AS result;
