-- Founding access signup cutoff (2026-12-08). Accounts made before the cutoff
-- keep founding access; later signups get today's free gates and the trial
-- paywall. Ships with the cutoff NULL, so nothing changes until a reviewed
-- production update sets it. Set it only after the web code that reads the
-- cutoff is live on prod (see docs/2026-11-04-founding-surfer-access.md,
-- "Signup cutoff").
--
-- founding_access_enabled() now answers for the signed-in caller (auth.uid()).
-- The favorites cap, personal match and match candidates gates call it only
-- for the signed-in user, so they follow the cutoff with no other change.
-- A service-role caller (auth.uid() is null) still reads the switch alone:
-- the web server applies the cutoff per user, and get_week_scout_personalization
-- only scores matches, which the web server then shows per user.
--
-- The function starts from its production definition (pg_get_functiondef,
-- 2026-12-08). CREATE OR REPLACE keeps the grants, owner, SECURITY mode and
-- search_path.
--
-- Rollback: set accounts_created_before back to NULL (every gate returns to the
-- switch alone), or re-apply founding_access_enabled() from 20261104160000 and
-- drop the column.

BEGIN;

ALTER TABLE public.app_runtime_flags
  ADD COLUMN IF NOT EXISTS accounts_created_before timestamptz;

COMMENT ON COLUMN public.app_runtime_flags.accounts_created_before IS
  'When set, the flag applies only to accounts whose profiles.created_at is before this time. NULL: every account. Production writes need Steven''s approval.';

CREATE OR REPLACE FUNCTION public.founding_access_enabled()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(
    (
      SELECT f.enabled AND (
        f.accounts_created_before IS NULL
        OR auth.uid() IS NULL
        OR EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = auth.uid()
            AND p.created_at < f.accounts_created_before
        )
      )
      FROM public.app_runtime_flags f
      WHERE f.key = 'founding_access'
    ),
    false
  );
$$;

COMMENT ON FUNCTION public.founding_access_enabled() IS
  'True while the founding_access runtime switch is on for the signed-in caller: with accounts_created_before set, only for accounts made before it. Service-role callers read the switch alone. Missing row reads as off.';

NOTIFY pgrst, 'reload schema';

COMMIT;
