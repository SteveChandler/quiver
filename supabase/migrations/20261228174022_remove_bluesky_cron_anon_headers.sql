-- bluesky-auto-post runs with verify_jwt=false. Keep job IDs, schedules,
-- enabled states and post bodies intact. Never restore the retired JWT.
BEGIN;

DO $$
DECLARE
  job record;
  updated_command text;
BEGIN
  IF NOT EXISTS (SELECT FROM pg_extension WHERE extname = 'pg_cron') THEN
    RETURN;
  END IF;

  FOR job IN
    SELECT jobid, jobname, command FROM cron.job
    WHERE jobname IN ('bluesky-go-no', 'bluesky-weekend-wave',
                      'bluesky-longboard-sunday', 'bluesky-dev-notes')
      AND command LIKE '%/functions/v1/bluesky-auto-post%'
  LOOP
    updated_command := regexp_replace(job.command,
      ',\s*"apikey"\s*:\s*"eyJ[A-Za-z0-9_-]+[.][A-Za-z0-9_-]+[.][A-Za-z0-9_-]+"', '');
    IF updated_command LIKE '%eyJ%' THEN
      RAISE EXCEPTION 'Unexpected JWT format in %', job.jobname;
    END IF;
    IF updated_command <> job.command THEN
      PERFORM cron.alter_job(job.jobid, command := updated_command);
    END IF;
  END LOOP;
END $$;

COMMIT;
