#!/usr/bin/env bash
# Puts GitHub's lockfile checker in the runner's tool cache (shyden-labs/repo-template#449: GitHub's own action gives
# up at the first HTTP 403). A failed request is tried again, a pause apart, each failure named, and fails after the
# third (Shyden, 2026-12-13).
#   fetch-actions-lock.sh find                         writes the latest version and its published SHA-256 as outputs
#   fetch-actions-lock.sh download <version> <sha256>  downloads that version unless the cache already held it
#   fetch-actions-lock.sh prove <program> <version>    refuses a program GitHub's release workflow did not build
set -uo pipefail

asset=linux-amd64
pause="${LOCK_DOWNLOAD_PAUSE:-15}"
tries=3
request=(curl --proto '=https' --fail --silent --show-error --location --connect-timeout 10 --max-time 60)

# Runs a command at most three times: again <what it does> <the error after the last try> <command>...
again() {
  local doing="$1" failed="$2" try
  shift 2
  for ((try = 1; try <= tries; try++)); do
    if "$@"; then return 0; fi
    echo "::warning title=fetch-actions-lock::$doing, try $try of $tries, failed"
    [ "$try" = "$tries" ] || sleep "$pause"
  done
  echo "::error title=fetch-actions-lock::$failed in $tries tries"
  return 1
}

find_release() {
  local url="$GITHUB_API_URL/repos/github/gh-actions-lock/releases/latest" release="$RUNNER_TEMP/gh-actions-lock.json"
  again "Reading gh-actions-lock's latest release" "$url could not be read" \
    "${request[@]}" --header "Authorization: Bearer $GH_TOKEN" --output "$release" "$url" || return 1
  local version digest
  version="$(jq -r .tag_name "$release")"
  digest="$(jq -r --arg name "$asset" '.assets[] | select(.name == $name) | .digest // empty' "$release")"
  if [[ ! "$digest" =~ ^sha256:[0-9a-f]{64}$ ]]; then
    echo "::error title=fetch-actions-lock::gh-actions-lock $version publishes no SHA-256 for $asset"
    return 1
  fi
  {
    echo "version=$version"
    echo "digest=${digest#sha256:}"
  } >> "$GITHUB_OUTPUT"
}

# The SHA-256 of a file, or nothing when it is not there.
digest_of() {
  [ ! -f "$1" ] || sha256sum "$1" | cut -d' ' -f1
}

# One download, checked; a failure says why on its own line.
fetch() {
  local url="$1" expected="$2" file="$3" got
  "${request[@]}" --output "$file" "$url" || return 1
  got="$(digest_of "$file")"
  if [ "$got" != "$expected" ]; then
    echo "$asset has SHA-256 $got, which is not the published SHA-256 $expected"
    return 1
  fi
}

download() {
  local version="$1" digest="$2"
  local url="$GITHUB_SERVER_URL/github/gh-actions-lock/releases/download/$version/$asset"
  local program="$RUNNER_TOOL_CACHE/gh-actions-lock/$version/gh-actions-lock"
  if [ "$(digest_of "$program")" = "$digest" ]; then
    echo "gh-actions-lock $version is already in the tool cache"
    return 0
  fi
  again "Downloading gh-actions-lock $version" "$url could not be downloaded" \
    fetch "$url" "$digest" "$RUNNER_TEMP/gh-actions-lock" || return 1
  mkdir -p "$(dirname "$program")" && install -m 0755 "$RUNNER_TEMP/gh-actions-lock" "$program"
}

# The SHA-256 comes from the same place as the file, so GitHub's signed record is what proves who built it.
prove() {
  local program="$1" version="$2"
  again "Proving gh-actions-lock $version" "gh-actions-lock $version could not be proven to be GitHub's own build" \
    gh attestation verify "$program" --repo github/gh-actions-lock \
    --signer-workflow github/gh-actions-lock/.github/workflows/release.yml \
    --source-ref "refs/tags/$version"
}

case "${1:-}" in
  find) find_release ;;
  download) download "$2" "$3" ;;
  prove) prove "$2" "$3" ;;
  *)
    echo "::error title=fetch-actions-lock::Use: fetch-actions-lock.sh find, download <version> <sha256>, or prove <program> <version>"
    exit 1
    ;;
esac
