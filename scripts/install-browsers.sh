#!/usr/bin/env bash
# browsers.yml's browser install (shyden-labs/repo-template#492), run in the project's folder:
#
#   BROWSERS='<names or empty>' CHANNELS='<branded channels>' bash "$TEMPLATE_ROOT/scripts/install-browsers.sh"
#
# With BROWSERS, it installs those alone; without, every browser the config can use, then each branded channel.
# A failed or stalled install is a failed download, tried again within this step, each failure named, failing at
# the third (Shyden, 2026-12-13). Each try has its own limit, so a hung download is named and tried again
# instead of holding the step until its timeout (measured 2026-12-27: a try hung for 20 minutes, printing nothing;
# AWS Builders' Library, "Timeouts, retries, and backoff with jitter"). A whole install took 19 to 71 s on the
# self-test's runners, so a try gets 180 s. Each try's output is shown as it runs.
set -uo pipefail

TRY_SECONDS="${INSTALL_TRY_SECONDS:-180}"
PAUSE_SECONDS="${INSTALL_PAUSE_SECONDS:-30}"
TRIES=3
log="$(mktemp)"
trap 'rm -f "$log"' EXIT

# Runs a command under the try's limit. GNU timeout stops the whole process group, Playwright's apt children
# included; GitHub's macOS image has no coreutils, so there Perl's alarm stops the command. Exit 124 or 142: timed out.
limited() {
  if command -v timeout >/dev/null 2>&1; then
    timeout --kill-after=10 "$TRY_SECONDS" "$@"
  else
    perl -e 'alarm shift @ARGV; exec @ARGV or die "cannot run $ARGV[0]: $!\n"' "$TRY_SECONDS" "$@"
  fi
}

try() {
  local what="$1" attempt code reason
  shift
  for ((attempt = 1; attempt <= TRIES; attempt++)); do
    limited "$@" 2>&1 | tee "$log"
    code="${PIPESTATUS[0]}"
    if [ "$code" = 0 ]; then return 0; fi
    # A branded channel already on the runner is not reinstalled: Playwright refuses without --force.
    if grep -q "is already installed on the system" "$log"; then
      echo "$what is already installed"
      return 0
    fi
    if [ "$code" = 124 ] || [ "$code" = 142 ] || [ "$code" = 137 ]; then reason="timed out after $TRY_SECONDS s"; else reason="failed"; fi
    echo "::warning::Installing $what, try $attempt of $TRIES, $reason"
    [ "$attempt" = "$TRIES" ] || sleep "$PAUSE_SECONDS"
  done
  echo "::error title=browsers::$what could not be installed in $TRIES tries"
  return 1
}

playwright=./node_modules/.bin/playwright
if [ -n "${BROWSERS:-}" ]; then
  for browser in $BROWSERS; do
    try "$browser" "$playwright" install --with-deps "$browser" || exit 1
  done
  exit 0
fi
try "Playwright's browsers" "$playwright" install --with-deps || exit 1
for channel in ${CHANNELS:-}; do
  try "the $channel channel" "$playwright" install --with-deps "$channel" || exit 1
done
