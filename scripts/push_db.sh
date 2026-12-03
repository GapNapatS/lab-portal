#!/usr/bin/env bash
# Push the database schema ONLY when every access test passes (ISS-038: a chained command once pushed past failing tests).
# Usage (repo root):
#   bash scripts/push_db.sh          -> BETA database (default, safe): tests on beta, push to beta, tests again.
#   bash scripts/push_db.sh prod     -> PRODUCTION: only if the same migrations are already on beta and beta tests are green;
#                                       takes an encrypted backup first, runs the tests against prod, pushes, tests again.
# Migrations must be ADDITIVE (the previous site release has to keep working on the newer schema, so a site rollback is safe).
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ~/.lab-portal/secrets.env; set +a
target="${1:-beta}"
BETA_REF=gcaubicfljdwsjwdoxfh

run_tests() { # $1 = beta|prod ; prints failures + summary, returns 0 only when all green
  local out summary fail pass
  out=$(cd tests && LAB_TARGET="$1" node --test --test-concurrency=1 2>&1) || true
  summary=$(printf '%s\n' "$out" | grep -E '^# (pass|fail) ' || true)
  printf '%s\n' "$out" | grep -E '^not ok' || true
  echo "$summary"
  fail=$(printf '%s\n' "$summary" | awk '/^# fail/{print $3}')
  pass=$(printf '%s\n' "$summary" | awk '/^# pass/{print $3}')
  [ -n "$fail" ] && [ "$fail" = "0" ] && [ -n "$pass" ] && [ "$pass" != "0" ]
}

case "$target" in
  beta)
    run_tests beta || { echo "NOT PUSHED: tests are not all green (beta)." >&2; exit 1; }
    npx supabase db push --remote="$BETA_REF" --password "$BETA_DB_PASSWORD" --yes
    run_tests beta || { echo "WARNING: tests not all green on beta AFTER the push." >&2; exit 1; }
    ;;
  prod)
    # 1. every migration file must already be applied on beta (beta is where changes are tried first)
    missing=$(npx supabase db push --remote="$BETA_REF" --password "$BETA_DB_PASSWORD" --dry-run 2>/dev/null | grep -F '"migrations":["' || true)
    if [ -n "$missing" ]; then echo "NOT PUSHED: these migrations are not on beta yet (run: bash scripts/push_db.sh):" >&2; echo "$missing" >&2; exit 1; fi
    run_tests beta || { echo "NOT PUSHED: tests are not all green on beta." >&2; exit 1; }
    # 2. nothing to do? then stop (no needless backup)
    pending=$(npx supabase db push --remote --dry-run 2>/dev/null | grep -F '"migrations":["' || true)
    if [ -z "$pending" ]; then echo "Production is already up to date."; exit 0; fi
    echo "Will push to PRODUCTION:"; echo "$pending"
    # 3. backup first, then tests against prod, then push
    node scripts/backup.js run || { echo "NOT PUSHED: backup failed." >&2; exit 1; }
    run_tests prod || { echo "NOT PUSHED: tests are not all green on production." >&2; exit 1; }
    npx supabase db push --remote --yes
    run_tests prod || { echo "WARNING: tests not all green on production AFTER the push." >&2; exit 1; }
    ;;
  *) echo "usage: bash scripts/push_db.sh [beta|prod]" >&2; exit 2;;
esac
