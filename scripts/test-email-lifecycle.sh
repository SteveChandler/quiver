#!/usr/bin/env bash
set -euo pipefail
repo_dir="$(cd "$(dirname "$0")/.." && pwd)"
test_dir="$(mktemp -d "${TMPDIR:-/tmp}/quiver-email-lifecycle.XXXXXX")"
pg_bin="${LIFECYCLE_TEST_PG_BIN:-/opt/homebrew/opt/postgresql@15/bin}"
if [[ ! -x "$pg_bin/initdb" ]]; then pg_bin="$(pg_config --bindir)"; fi
"$pg_bin/initdb" -D "$test_dir/data" -A trust -U postgres > "$test_dir/init.log"
trap '"$pg_bin/pg_ctl" -D "$test_dir/data" -m fast stop >/dev/null 2>&1 || true' EXIT
"$pg_bin/pg_ctl" -D "$test_dir/data" -l "$test_dir/server.log" -o "-k $test_dir -h '' -p 55438" start >/dev/null
psql_local() { "$pg_bin/psql" -X -v ON_ERROR_STOP=1 -h "$test_dir" -p 55438 -U postgres -d postgres "$@"; }
psql_local -f "$repo_dir/__tests__/fixtures/email-lifecycle.sql" \
  -f "$repo_dir/supabase/migrations/20260912234500_lifecycle_account_read_permissions.sql" \
  -f "$repo_dir/supabase/migrations/20260903180000_email_contact_policy.sql" \
  -f "$repo_dir/supabase/migrations/20260912010000_startup_email_lifecycle.sql" \
  -f "$repo_dir/__tests__/integration/email-lifecycle.sql" \
  -f "$repo_dir/__tests__/integration/email-lifecycle-rules.sql"
pids=()
for worker in 1 2; do
  psql_local -c "SELECT claim_email_lifecycle('11111111-1111-4111-8111-111111111111',1,repeat('a',64))" > "$test_dir/worker-$worker.log" &
  pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
psql_local -c "DO \$\$ BEGIN ASSERT (SELECT count(*) FROM email_contact_attempts WHERE state='reserved')=1; END \$\$;"
psql_local -f "$repo_dir/supabase/migrations/20260622090000_create_earned_pro_grants.sql" \
  -f "$repo_dir/supabase/migrations/20260912020000_gmail_reply_ingestion.sql" \
  -f "$repo_dir/supabase/migrations/20260912030000_pro_offer_fulfillment.sql" \
  -f "$repo_dir/__tests__/integration/email-replies-offers.sql"
psql_local -f "$repo_dir/supabase/migrations/20260912040000_automated_lifecycle_offers.sql"
psql_local -f "$repo_dir/__tests__/integration/email-automation.sql"
psql_local -f "$repo_dir/supabase/migrations/20260912050000_lifecycle_audience_copy.sql"
psql_local -f "$repo_dir/supabase/migrations/20260912214631_lifecycle_full_audience.sql"
psql_local -f "$repo_dir/supabase/migrations/20260913150000_trial_cancellation_feedback.sql"
# Applied two times: the migration must be safe to run again. trial-feedback.sql then checks the earlier rules on the new function.
psql_local -f "$repo_dir/supabase/migrations/20261216160700_feedback_play_trial_match.sql" \
  -f "$repo_dir/supabase/migrations/20261216160700_feedback_play_trial_match.sql"
psql_local -f "$repo_dir/__tests__/integration/trial-feedback.sql"
pids=()
for worker in 1 2; do
  psql_local -c "SET ROLE service_role; SELECT submit_trial_feedback('dddd0000-0000-4000-8000-000000000001',gen_random_uuid(),'time','Concurrent fixture',NULL)" > "$test_dir/feedback-worker-$worker.log" &
  pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
psql_local -c "DO \$\$ BEGIN ASSERT (SELECT count(*) FROM trial_feedback_submissions WHERE user_id='dddd0000-0000-4000-8000-000000000001')=1; END \$\$;"
psql_local -f "$repo_dir/__tests__/integration/trial-feedback-play-trial.sql" \
  -c "DO \$\$ BEGIN ASSERT has_function_privilege('service_role','public.current_feedback_trial(uuid)','EXECUTE') AND NOT has_function_privilege('authenticated','public.current_feedback_trial(uuid)','EXECUTE') AND NOT has_function_privilege('anon','public.current_feedback_trial(uuid)','EXECUTE'), 'grants changed'; END \$\$" \
  -c "DO \$\$ BEGIN ASSERT (SELECT provolatile='s' AND prolang=(SELECT oid FROM pg_language WHERE lanname='sql') AND NOT prosecdef AND proconfig='{\"search_path=public, pg_temp\"}' FROM pg_proc WHERE oid='public.current_feedback_trial(uuid)'::regprocedure), 'function attributes changed'; END \$\$"
psql_local -f "$repo_dir/supabase/migrations/20260913230000_trial_feedback_web_recovery.sql"
psql_local -f "$repo_dir/supabase/migrations/20260914170000_gmail_reply_reconciliation.sql"
psql_local -f "$repo_dir/supabase/migrations/20260915132444_gmail_reply_retry_backoff.sql"
retire_migration="$repo_dir/supabase/migrations/20260917150000_retire_gmail_reply_""sync.sql"
psql_local -f "$retire_migration" -f "$repo_dir/__tests__/integration/email-reply-check.sql"
pids=()
for worker in 1 2; do
  psql_local -c "SELECT reserve_pro_offer('22222222-2222-4222-8222-222222222222',repeat('d',64),'Quiver Pro')" > "$test_dir/offer-worker-$worker.log" &
  pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
psql_local -c "DO \$\$ BEGIN ASSERT (SELECT count(*) FROM pro_offer_awards WHERE user_id='22222222-2222-4222-8222-222222222222' AND state='reserved')=1; END \$\$;"
python3 - "$test_dir" <<'PYTEST'
import pathlib,sys
texts = [p.read_text() for p in pathlib.Path(sys.argv[1]).glob('offer-worker-*.log')]
assert sum('"status": "reserved"' in s for s in texts)==1, texts
assert sum('"status": "busy"' in s for s in texts)==1, texts
PYTEST
psql_local -f "$repo_dir/__tests__/integration/email-lifecycle-audience.sql"
psql_local -f "$repo_dir/supabase/migrations/20260930152000_prioritize_due_lifecycle_recipients.sql"
psql_local -f "$repo_dir/__tests__/integration/email-full-audience.sql"
psql_local -f "$repo_dir/__tests__/integration/email-account-permissions.sql"
psql_local -f "$repo_dir/supabase/migrations/20260916180000_email_daily_cap_optional.sql" \
  -f "$repo_dir/__tests__/integration/email-daily-cap-optional.sql"
psql_local -f "$repo_dir/supabase/migrations/20261007030000_activate_startup_lifecycle_v2.sql" \
  -f "$repo_dir/__tests__/integration/email-lifecycle-v2-activation.sql"
psql_local -f "$repo_dir/supabase/migrations/20261031200000_lifecycle_timezone_fallback.sql" \
  -f "$repo_dir/__tests__/integration/email-lifecycle-timezone-fallback.sql"
psql_local -f "$repo_dir/supabase/migrations/20261117120000_lifecycle_trial_falls_through.sql" \
  -f "$repo_dir/__tests__/integration/email-lifecycle-trial-fall-through.sql"
psql_local -f "$repo_dir/__tests__/integration/email-lifecycle-v4-campaign.sql"
psql_local -f "$repo_dir/__tests__/integration/email-lifecycle-v5-campaign.sql"
psql_local -f "$repo_dir/supabase/migrations/20261117140000_alert_email_earliest.sql" \
  -f "$repo_dir/__tests__/integration/email-alert-earliest.sql"
psql_local -f "$repo_dir/__tests__/integration/email-bounce-suppression-seed.sql" \
  -f "$repo_dir/supabase/migrations/20261124160000_email_repeat_bounce_suppression.sql" \
  -f "$repo_dir/supabase/migrations/20261124160000_email_repeat_bounce_suppression.sql" \
  -f "$repo_dir/__tests__/integration/email-bounce-suppression.sql"
psql_local -f "$repo_dir/supabase/migrations/20261124161000_lifecycle_disable_friction_routine.sql" \
  -f "$repo_dir/supabase/migrations/20261124161000_lifecycle_disable_friction_routine.sql" \
  -f "$repo_dir/__tests__/integration/email-lifecycle-trim.sql"
# A later run of the migration must not undo an operator's off switch.
psql_local -c "UPDATE public.email_contact_controls SET disabled_jobs='{}', welcome_relay_only=false WHERE singleton" \
  -f "$repo_dir/supabase/migrations/20261124161000_lifecycle_disable_friction_routine.sql" \
  -c "DO \$\$ BEGIN ASSERT (SELECT disabled_jobs='{}' AND NOT welcome_relay_only FROM public.email_contact_controls WHERE singleton), 'rerun reset the off switch'; END \$\$" \
  -c "UPDATE public.email_contact_controls SET disabled_jobs='{friction,routine}', welcome_relay_only=true WHERE singleton"
psql_local -f "$repo_dir/supabase/migrations/20261124185600_welcome_relay_only_off.sql" \
  -c "DO \$\$ BEGIN ASSERT (SELECT NOT welcome_relay_only AND disabled_jobs='{friction,routine}' FROM public.email_contact_controls WHERE singleton), 'welcome_relay_only must be off and the job stops kept'; END \$\$"
psql_local -f "$repo_dir/supabase/migrations/20261201150000_android_launch_email.sql" \
  -f "$repo_dir/__tests__/integration/email-android-launch.sql"
# Two overlapping runs over one pending recipient reserve one email, never two.
pids=()
for worker in 1 2; do
  psql_local -c "SET ROLE service_role; SELECT claim_android_launch_email(repeat('a',64))" > "$test_dir/launch-worker-$worker.log" &
  pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
psql_local -c "DO \$\$ BEGIN ASSERT (SELECT count(*) FROM email_contact_attempts WHERE user_id='a1000000-0000-4000-8000-000000000012' AND lifecycle_job='android_launch' AND state='reserved')=1; END \$\$;"
python3 - "$test_dir" <<'PYTEST'
import pathlib,sys
texts = [p.read_text() for p in pathlib.Path(sys.argv[1]).glob('launch-worker-*.log')]
assert sum('"allowed": true' in s for s in texts)==1, texts
assert sum('"reason": "in_flight"' in s for s in texts)==1, texts
PYTEST
psql_local -f "$repo_dir/supabase/migrations/20261216150000_lifecycle_play_trial_match.sql" \
  -f "$repo_dir/supabase/migrations/20261216150000_lifecycle_play_trial_match.sql" \
  -f "$repo_dir/__tests__/integration/email-lifecycle-play-trial.sql" \
  -c "DO \$\$ BEGIN ASSERT has_function_privilege('service_role','public.evaluate_email_lifecycle(uuid,uuid)','EXECUTE') AND NOT has_function_privilege('authenticated','public.evaluate_email_lifecycle(uuid,uuid)','EXECUTE') AND NOT has_function_privilege('anon','public.evaluate_email_lifecycle(uuid,uuid)','EXECUTE'), 'grants changed'; END \$\$"
# The earlier trial rules still hold on the new function (the friction step needs the job turned on).
psql_local -c "UPDATE public.email_contact_controls SET disabled_jobs='{}' WHERE singleton" \
  -f "$repo_dir/__tests__/integration/email-lifecycle-trial-fall-through.sql" \
  -c "UPDATE public.email_contact_controls SET disabled_jobs='{friction,routine}' WHERE singleton"
psql_local -f "$repo_dir/supabase/migrations/20261223175000_lifecycle_cohort_new_signups_first.sql" \
  -f "$repo_dir/supabase/migrations/20261223175000_lifecycle_cohort_new_signups_first.sql" \
  -f "$repo_dir/__tests__/integration/email-lifecycle-cohort-new-signups.sql"
if [[ "${1:-}" == "--feedback-contract" ]]; then
  LIFECYCLE_TEST_SOCKET="$test_dir" LIFECYCLE_TEST_PSQL="$pg_bin/psql" \
    NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=local-fixture \
    NEXT_PUBLIC_SITE_URL=http://localhost:3119 \
    yarn test:unit --runInBand --testMatch '**/trial-feedback-postgres.integration.ts'
fi
printf 'PASS: disposable PostgreSQL lifecycle and concurrent claims. Evidence: %s\n' "$test_dir"
