import type { ViteUserConfig } from 'vitest/config';
import { NODE_WARNINGS } from './tests/setup/files.ts';
import { failOnWarnings } from './tests/setup/warnings.ts';

// The integration suite (shyden-labs/repo-template#327, Shyden's ruling 2026-12-08): tests under
// tests/integration that start real processes or local servers, hermetic (nothing outside this machine).
// CI runs it on every pull request as checks.yml's `integration` job; the laptop runs the unit suite only.
// No coverage: the one overall threshold is the unit suite's. A type-only import: `defineConfig` only types the object.
export default {
  plugins: [failOnWarnings],
  test: {
    include: ['tests/integration/**/*.test.ts'],
    setupFiles: [NODE_WARNINGS],
    testTimeout: 10_000,
    hookTimeout: 10_000,
  },
} satisfies ViteUserConfig;
