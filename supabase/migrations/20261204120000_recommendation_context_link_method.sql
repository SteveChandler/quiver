-- Mark how a session was linked to a recommendation so explicit and inferred
-- attribution can be reported apart.
-- Rollback: recreate public.recommendation_feedback_summary from
-- 20260709090000_recommendation_feedback_loop.sql (DROP VIEW first: the column
-- list gets shorter), then
-- ALTER TABLE public.recommendation_session_contexts DROP COLUMN link_method;

BEGIN;

ALTER TABLE public.recommendation_session_contexts
  ADD COLUMN IF NOT EXISTS link_method text NOT NULL DEFAULT 'explicit';

ALTER TABLE public.recommendation_session_contexts
  DROP CONSTRAINT IF EXISTS recommendation_session_contexts_link_method_check;

ALTER TABLE public.recommendation_session_contexts
  ADD CONSTRAINT recommendation_session_contexts_link_method_check
  CHECK (link_method IN ('explicit', 'inferred'));

COMMENT ON COLUMN public.recommendation_session_contexts.link_method IS
  'explicit = the surfer logged the session from a recommendation button; inferred = the surfer saw the call for this beach earlier and later logged a session near its window without the button.';

-- An inferred link also sets sessions.recommendation_id, so the attribution view
-- carries the mark. A linked session with no context row is from before inferred
-- links existed and reads as explicit. The new column is last; the others keep
-- their order.
CREATE OR REPLACE VIEW public.recommendation_feedback_summary
WITH (security_invoker = true)
AS
SELECT
  ri.user_id,
  ri.recommendation_id,
  ri.beach_id,
  ri.surface,
  ri.rank,
  ri.score,
  ri.window_start,
  ri.window_end,
  ri.created_at AS impression_at,
  s.id AS session_id,
  s.created_at AS session_created_at,
  s.rating,
  s.recommendation_call_accuracy,
  s.wave_height_correct,
  s.tide_status_correct,
  CASE
    WHEN s.id IS NULL THEN NULL
    ELSE COALESCE(rsc.link_method, 'explicit')
  END AS link_method
FROM public.recommendation_impressions ri
LEFT JOIN public.sessions s
  ON s.user_id = ri.user_id
 AND s.recommendation_id = ri.recommendation_id
 AND s.deleted_at IS NULL
LEFT JOIN public.recommendation_session_contexts rsc
  ON rsc.user_id = s.user_id
 AND rsc.session_id = s.id
 AND rsc.recommendation_id = s.recommendation_id;

COMMENT ON COLUMN public.sessions.recommendation_id IS
  'Deterministic recommendation identifier of the recommendation a session is attributed to. Set when the session is logged from a recommendation surface, or by an inferred link; recommendation_session_contexts.link_method says which.';

NOTIFY pgrst, 'reload schema';

COMMIT;
