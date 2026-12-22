-- Rate Cowell Beach (Santa Cruz) for beginners.
--
-- 20260903200000 added the row without a skill level, so no Santa Cruz beach
-- matched the beginner/longboard filter and /longboard/santa-cruz and
-- /beginner/santa-cruz listed nothing. National Geographic, Hilltromper and
-- Islands all describe Cowell's as a gentle learner wave. The catalog has no
-- separate longboard value; both pages read 'beginner'.
--
-- Rating only: recommendation_eligible and seo_indexable stay as they are.
-- An existing rating is never overwritten.
--
-- Rollback:
--   UPDATE public.beaches
--   SET skill_level = NULL,
--       editorial_sources = (
--         SELECT COALESCE(jsonb_agg(source), '[]'::jsonb)
--         FROM jsonb_array_elements(editorial_sources) AS source
--         WHERE source -> 'fields' <> '["skill_level"]'::jsonb
--       )
--   WHERE id = '90df1267-5d2e-51b6-ba06-21e89405166c'::uuid;
BEGIN;

UPDATE public.beaches
SET
  skill_level = 'beginner',
  editorial_sources = COALESCE(editorial_sources, '[]'::jsonb) || '[
    {"url": "https://www.nationalgeographic.com/travel/article/santa-cruz-california-surfing", "publisher": "National Geographic", "retrievedAt": "2026-12-21", "fields": ["skill_level"]},
    {"url": "https://hilltromper.com/node/4121", "publisher": "Hilltromper", "retrievedAt": "2026-12-21", "fields": ["skill_level"]},
    {"url": "https://www.islands.com/2171875/santa-cruz-california-beautiful-spots-surf-watch-surfing-according-to-local/", "publisher": "Islands", "retrievedAt": "2026-12-21", "fields": ["skill_level"]}
  ]'::jsonb
WHERE id = '90df1267-5d2e-51b6-ba06-21e89405166c'::uuid
  AND slug = 'cowell-beach-santa-cruz-ca'
  AND deleted_at IS NULL
  AND skill_level IS NULL;

COMMIT;
