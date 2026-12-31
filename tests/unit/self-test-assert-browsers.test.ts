import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/**
 * `assert-browsers` checks that the warm call restored apt's downloads. apt's key names the runner image, and GitHub
 * rolls an image out over several days, so the cold and warm jobs of one run can land on different versions (run
 * 52846865522: 20261214.36.1 then 20261220.41.1). The check then still fails, as nothing was measured, but it names
 * both images so the cause is read at once (shyden-labs/repo-template#548).
 */
interface Step {
  name?: string;
  env?: Record<string, string>;
  run?: string;
}
interface Workflow {
  jobs: Record<string, { steps?: Step[] }>;
}
const { jobs } = parse(readFileSync('.github/workflows/self-test.yml', 'utf8')) as Workflow;
const step = jobs['assert-browsers']?.steps?.find(
  (each) => each.name === 'browsers.yml passed twice, missing the cache and then restoring it',
);
const run = step?.run ?? '';

describe('assert-browsers', () => {
  it('reads the runner image of both the cold and the warm call', () => {
    expect(step?.env).toMatchObject({
      COLD_IMAGE: '${{ needs.browsers-cold.outputs.image-version }}',
      WARM_IMAGE: '${{ needs.browsers-warm.outputs.image-version }}',
    });
  });

  it('fails naming both images when the runner image changed between the two calls', () => {
    expect(run).toContain(
      `if [ "$COLD_IMAGE" != "$WARM_IMAGE" ]; then
  echo "::error title=self-test browsers-warm::the runner image changed between the jobs: browsers-cold ran on '$COLD_IMAGE', browsers-warm on '$WARM_IMAGE', and apt's cache key names the image, so this run could not measure a restore; the next run measures it"; status=1
elif [ "$WARM_APT" != false ]; then
  echo "::error title=self-test browsers-warm::apt-fetched was '$WARM_APT', expected 'false' (a hit downloads nothing)"; status=1
fi`,
    );
  });

  it('keeps the check that the cold call downloaded, whatever the images', () => {
    expect(run).toContain(`if [ "$COLD_APT" != true ]; then`);
  });
});
