#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

bun install --frozen-lockfile
bun run typecheck
bun run build
# Fail only on high and critical advisories; moderate ones are reported, not gating.
bun audit --audit-level=high

test_log="$(mktemp)"
trap 'rm -f "$test_log"' EXIT
set +e
bun test --timeout 30000 2>&1 | tee "$test_log"
test_status=${PIPESTATUS[0]}
set -e

# Counts come from bun's own totals; the integration suites are opt-in via env flags.
pass="$(grep -a -E '^ *[0-9]+ pass' "$test_log" | tail -1 | awk '{print $1}')"
skip="$(grep -a -E '^ *[0-9]+ skip' "$test_log" | tail -1 | awk '{print $1}')"
fail="$(grep -a -E '^ *[0-9]+ fail' "$test_log" | tail -1 | awk '{print $1}')"
summary="Tests: ${pass:-0} pass, ${skip:-0} skip, ${fail:-0} fail. Integration: SIMPLESWARM_SANDBOX_INTEGRATION=${SIMPLESWARM_SANDBOX_INTEGRATION:-unset}, SIMPLESWARM_BROWSER_INTEGRATION=${SIMPLESWARM_BROWSER_INTEGRATION:-unset}."
echo "$summary"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  echo "$summary" >> "$GITHUB_STEP_SUMMARY"
fi

exit "$test_status"
