/**
 * This repository's lint: the rules every project shares, from packages/eslint-config, less the folders nothing here wrote.
 * A finding or an unused disable comment fails `npm run lint`, which runs with no warnings allowed.
 */
import shyden from '@shyden-labs/eslint-config';
import { defineConfig } from 'eslint/config';

export default defineConfig(
  { ignores: ['coverage/', 'node_modules/', 'scripts/workflow-lint/dist/', '**/.cloudflare/', '.superpowers/'] },
  shyden({ tsconfigRootDir: import.meta.dirname }),
);
