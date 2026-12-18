#!/usr/bin/env bash
# The self-test's check that deploy-test-extension.yml signed the stand-in extension (shyden-labs/repo-template#318):
# BUILD must be a CRX3 package whose header carries the public half of the throwaway test key, committed beside
# this file. The private half is the fixture environment's CWS_SIGNING_KEY secret; it signs nothing real.
set -euo pipefail
key="$(dirname "$0")/test-signing-key.pub.pem"
if [ "$(head -c 4 "$BUILD")" != "Cr24" ]; then
  echo "::error title=self-test extension-test::$BUILD is not a CRX package: the build was not signed"
  exit 1
fi
public="$(openssl pkey -pubin -in "$key" -outform DER | od -An -v -tx1 | tr -d ' \n')"
package="$(od -An -v -tx1 "$BUILD" | tr -d ' \n')"
if [[ "$package" != *"$public"* ]]; then
  echo "::error title=self-test extension-test::$BUILD does not carry the test key's public half"
  exit 1
fi
echo "$BUILD is a CRX package signed with the test key."
