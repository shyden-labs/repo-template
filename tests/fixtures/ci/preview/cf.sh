#!/usr/bin/env bash
# Stands in for Cloudflare in the self-test's preview cases (shyden-labs/repo-template#312), which never reach it. Each
# call first goes through the real cf with --dry-run, which refuses a wrong argument and needs no credentials; then
# this script answers from a list of databases in a file. FIXTURE_DATABASES names the databases the account starts
# with, and FIXTURE_NO_PREVIEW makes every preview delete fail, as for a preview that was never deployed.
set -euo pipefail

state="$RUNNER_TEMP/d1-databases.json"
if [ ! -f "$state" ]; then
  jq -n --arg names "${FIXTURE_DATABASES:-}" '[$names | splits(" +") | select(. != "") | { uuid: "uuid-\(.)", name: . }]' > "$state"
fi

echo "cf $*" >&2
"$GITHUB_WORKSPACE/node_modules/.bin/cf" "$@" --dry-run >&2

case "$1 $2" in
  'd1 list')
    cat "$state"
    ;;
  'd1 create')
    # cf d1 create --name <name>
    jq --arg name "$4" '. + [{ uuid: "uuid-\($name)", name: $name }]' "$state" > "$state.new"
    mv "$state.new" "$state"
    ;;
  'd1 delete')
    # cf d1 delete <uuid> --force
    if ! jq -e --arg uuid "$3" 'any(.uuid == $uuid)' "$state" > /dev/null; then
      echo "::error title=fixture::no database $3" >&2
      exit 1
    fi
    jq --arg uuid "$3" 'map(select(.uuid != $uuid))' "$state" > "$state.new"
    mv "$state.new" "$state"
    ;;
  'previews delete')
    if [ -n "${FIXTURE_NO_PREVIEW:-}" ]; then
      echo "::error title=fixture::no preview $3" >&2
      exit 1
    fi
    ;;
  *)
    echo "::error title=fixture::the stand-in has no answer for cf $*" >&2
    exit 1
    ;;
esac
