#!/usr/bin/env bash
# Runs the benchmark against this working tree, or against a git ref:
#   bench/run.sh            the working tree
#   bench/run.sh 0aa086e    that commit
# Everything runs in a throwaway folder with synthetic data; no real session, ledger or memory is read.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
stage="$(mktemp -d "${TMPDIR:-/tmp}/jarvis-bench.XXXXXX")"
trap 'rm -rf "$stage"' EXIT
if [ $# -gt 0 ]; then
  git -C "$root" archive "$1" hooks types tests/helpers.ts .claude-plugin/plugin.json | tar -x -C "$stage"
else
  mkdir -p "$stage/tests" "$stage/.claude-plugin"
  cp -R "$root/hooks" "$root/types" "$stage/"
  cp "$root/tests/helpers.ts" "$stage/tests/"
  cp "$root/.claude-plugin/plugin.json" "$stage/.claude-plugin/"
fi
cp "$root/bench/scenarios.ts" "$stage/tests/bench.test.ts"
claude plugin test "$stage" 2>&1 | sed -n -e 's/^bench //p' -e '/^(fail)/p' -e '/^ *[0-9]* fail/p'
