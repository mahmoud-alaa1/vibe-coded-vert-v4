#!/usr/bin/env bash
# One command to run every maintained test: `npm test` (from the project folder).
# 1. builds the app against the LOCAL test backend (never your real Supabase),
# 2. runs each test in a clean state, 3. prints a summary and fails if anything failed.
# Takes about 15 minutes (test-e2e-a alone is ~3). Needs Chrome at /usr/bin/google-chrome and local-dev/postgrest (see local-dev/README.md).
# Not listed on purpose: older scripts (test-suppliers, test-settings, test-v3x, ...) are stale and fail for reasons unrelated to the current app.
set -u
cd "$(dirname "$0")"
TESTS="test-rls test-roles test-payments test-deposit test-v41 test-v43 test-v45 test-v46 test-v47 test-v48 test-v49 test-e2e-bc test-e2e-a"
(cd .. && VITE_SUPABASE_URL=http://localhost:54340 VITE_SUPABASE_ANON_KEY=local-anon npm run build) || exit 1
fail=0
for t in $TESTS; do
  pkill -9 -x postgres; pkill -9 -x postgrest; pkill -9 -x chrome; sleep 2
  rm -f pgdata/postmaster.pid /tmp/.s.PGSQL.543*
  timeout 600 node $t.mjs > "$t.log" 2>&1 < /dev/null
  line="$(grep -aE 'passed' "$t.log" | tail -1)"; f=$(grep -ac '^FAIL' "$t.log")
  echo "$t: ${line:-no result} (FAIL lines: $f)"
  { [ "$f" != 0 ] || [ -z "$line" ]; } && fail=1
done
pkill -9 -x postgres; pkill -9 -x postgrest
[ $fail = 0 ] && echo "ALL PASSED" || { echo "SOME FAILED (see local-dev/*.log)"; exit 1; }
