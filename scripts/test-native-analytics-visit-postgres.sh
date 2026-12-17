#!/usr/bin/env bash
# Create a disposable, socket-only PostgreSQL 15 cluster. No saved credentials.
set -euo pipefail
# The macOS postmaster stops at startup without a valid locale.
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8
root="$(cd "$(dirname "$0")/.." && pwd)"
bin="${NATIVE_VISIT_TEST_PG_BIN:-/opt/homebrew/opt/postgresql@15/bin}"
tmp="$(mktemp -d /tmp/quiver-native-visit-test.XXXXXX)"
cleanup() {
  if [[ -f "$tmp/data/postmaster.pid" ]]; then
    "$bin/pg_ctl" -D "$tmp/data" -m fast stop >/dev/null
  fi
  rm -rf "$tmp"
}
trap cleanup EXIT
"$bin/initdb" -D "$tmp/data" -U native_visit_fixture -A trust --no-locale >/dev/null
"$bin/pg_ctl" -D "$tmp/data" -l "$tmp/postgres.log" \
  -o "-k $tmp -c listen_addresses='' -c jit=off" -w start >/dev/null
"$bin/psql" -X -h "$tmp" -p 5432 -U native_visit_fixture -d postgres \
  -v ON_ERROR_STOP=1 -f "$root/supabase/tests/native_analytics_visit.sql"
