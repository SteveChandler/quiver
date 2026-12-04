-- Mark how a session was linked to a recommendation so explicit and inferred
-- attribution can be reported apart.
-- Rollback: ALTER TABLE public.recommendation_session_contexts DROP COLUMN link_method;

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

COMMIT;
