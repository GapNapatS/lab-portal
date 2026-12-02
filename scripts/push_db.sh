#!/usr/bin/env bash
# Push the database schema ONLY when every access test passes (ISS-038: a chained command once pushed past failing tests).
# Usage (repo root): bash scripts/push_db.sh
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ~/.lab-portal/secrets.env; set +a
out=$(cd tests && node --test --test-concurrency=1 2>&1) || true
summary=$(printf '%s\n' "$out" | grep -E '^# (pass|fail) ' || true)
printf '%s\n' "$out" | grep -E '^not ok' || true
echo "$summary"
fail=$(printf '%s\n' "$summary" | awk '/^# fail/{print $3}')
pass=$(printf '%s\n' "$summary" | awk '/^# pass/{print $3}')
if [ -z "$fail" ] || [ "$fail" != "0" ] || [ -z "$pass" ] || [ "$pass" = "0" ]; then
  echo "NOT PUSHED: tests are not all green." >&2; exit 1
fi
npx supabase db push --remote --yes
out2=$(cd tests && node --test --test-concurrency=1 2>&1) || true
printf '%s\n' "$out2" | grep -E '^(# (pass|fail) |not ok)' || true
