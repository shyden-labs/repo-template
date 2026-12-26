#!/usr/bin/env bash
# fetch-node.sh <version>: puts Node in the runner's tool cache, where actions/setup-node looks before it downloads
# anything (shyden-labs/repo-template#415). A failed download is tried again, a pause apart, each failure named, and
# fails after the third (Shyden, 2026-12-13). The file must match nodejs.org's published SHA-256.
set -uo pipefail

version="$1"
dist="${NODE_DIST:-https://nodejs.org/dist}"
pause="${NODE_DOWNLOAD_PAUSE:-15}"
tries=3
arch="$(tr '[:upper:]' '[:lower:]' <<< "$RUNNER_ARCH")"
target="$RUNNER_TOOL_CACHE/node/$version/$arch"
# Each system's own build, and the checksum command it comes with (shyden-labs/repo-template#442).
case "$RUNNER_OS" in
  Linux) system=linux; checksum=(sha256sum) ;;
  macOS) system=darwin; checksum=(shasum -a 256) ;;
  *)
    echo "::error title=fetch-node::No Node build for a $RUNNER_OS runner"
    exit 1
    ;;
esac
file="node-v$version-$system-$arch.tar.gz"
work="$RUNNER_TEMP/fetch-node"

if [ -f "$target.complete" ]; then
  echo "Node $version is already in the tool cache"
  exit 0
fi

# Downloads the file and checks it; each failure says why on its own line.
download() {
  rm -rf "$work" && mkdir -p "$work" || return 1
  curl --proto '=https' --fail --silent --show-error --location --connect-timeout 10 --max-time 20 \
    --output "$work/sums" "$dist/v$version/SHASUMS256.txt" || return 1
  curl --proto '=https' --fail --silent --show-error --location --connect-timeout 10 --max-time 60 \
    --output "$work/$file" "$dist/v$version/$file" || return 1
  local expected got
  expected="$(awk -v file="$file" '$2 == file { print $1 }' "$work/sums")"
  got="$("${checksum[@]}" "$work/$file" | cut -d' ' -f1)"
  if [ "$got" != "$expected" ]; then
    echo "$file has SHA-256 $got, which is not the published SHA-256 ${expected:-(none listed)}"
    return 1
  fi
}

for ((try = 1; try <= tries; try++)); do
  if download; then
    rm -rf "$target" && mkdir -p "$target" &&
      tar -xzf "$work/$file" -C "$target" --strip-components=1 &&
      touch "$target.complete" && rm -rf "$work" || exit 1
    echo "Node $version is in the tool cache, from $dist"
    exit 0
  fi
  echo "::warning title=fetch-node::Downloading Node $version, try $try of $tries, failed"
  [ "$try" = "$tries" ] || sleep "$pause"
done
echo "::error title=fetch-node::Node $version could not be downloaded in $tries tries"
exit 1
