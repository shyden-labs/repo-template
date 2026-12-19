import type { Config } from 'eslint/config';

/**
 * The rules every Shyden Labs project's code is linted with. `tsconfigRootDir` is the folder holding the project's
 * tsconfig.json: `import.meta.dirname` in its eslint.config.js.
 */
export default function shyden(options: { tsconfigRootDir: string }): Config[];
