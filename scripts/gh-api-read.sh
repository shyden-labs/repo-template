#!/usr/bin/env bash
# One GitHub API read for the self-test's asserts (shyden-labs/repo-template#497), with gh api's own arguments:
#
#   bash scripts/gh-api-read.sh <gh api arguments...>
#
# It prints what gh api answers on stdout; its warnings and errors go to stderr, which the runner also reads.
# A server error (HTTP 5xx) is tried again, a growing pause apart, each failed try warned by name, failing by
# name at the third; any other failure, such as a 4xx, fails at once (Shyden,
# 2026-12-28: an API read counts as a download, "5xx only"; GitHub REST docs, "Best practices for using the REST
# API": wait and retry after a server error). Measured 2026-12-28: one 502 failed assert-browsers-mac on run
# 52193422944 although every case had passed.
set -uo pipefail

TRIES=3
PAUSE_SECONDS="${GH_API_PAUSE_SECONDS:-15}"
what="${*: -1}"
for arg in "$@"; do
  case "$arg" in repos/*) what="$arg" ;; esac
done
err="$(mktemp)"
out="$(mktemp)"
trap 'rm -f "$err" "$out"' EXIT

for ((attempt = 1; attempt <= TRIES; attempt++)); do
  if gh api "$@" >"$out" 2>"$err"; then
    cat "$out"
    exit 0
  fi
  if ! grep -qE '\(HTTP 5[0-9]{2}\)' "$err"; then
    cat "$err" >&2
    exit 1
  fi
  echo "::warning::Reading $what, try $attempt of $TRIES, failed: $(tr '\n' ' ' <"$err" | sed 's/ *$//')" >&2
  [ "$attempt" = "$TRIES" ] || sleep $((PAUSE_SECONDS * attempt))
done
echo "::error title=github-api::$what could not be read in $TRIES tries" >&2
exit 1
