-- Let a recommendation context store "no personal match score" as NULL.
-- compute_user_match_scores returns a NULL score when it cannot rate a surfer
-- (for example a break type with no rated good or bad session). Apps saved 0
-- in that case, and 0 is also a real score, so the two could not be told apart.
-- The CHECK already passes NULL. Rows saved before the app sends NULL keep 0.
-- Rollback (only when no row holds NULL):
-- ALTER TABLE public.recommendation_session_contexts
--   ALTER COLUMN personal_match_score SET NOT NULL;

BEGIN;

ALTER TABLE public.recommendation_session_contexts
  ALTER COLUMN personal_match_score DROP NOT NULL;

COMMENT ON COLUMN public.recommendation_session_contexts.personal_match_score IS
  'Personal match score (0-10) shown with the call. NULL = no score was available. Rows saved before 2026-12 may hold 0 for no score.';

NOTIFY pgrst, 'reload schema';

COMMIT;
