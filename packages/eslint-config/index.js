/**
 * Lint every code file with typescript-eslint's strict, type-checked rules on top of ESLint's recommended ones
 * (shyden-labs/repo-template#61, shared through this package by shyden-labs/repo-template#391). An unused disable comment is a finding too.
 */
import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

/** @param {{ tsconfigRootDir: string }} options */
export default function shyden({ tsconfigRootDir }) {
  return defineConfig(
    js.configs.recommended,
    tseslint.configs.strictTypeChecked,
    { languageOptions: { parserOptions: { projectService: true, tsconfigRootDir } } },
    { linterOptions: { reportUnusedDisableDirectives: 'error' } },
    {
      rules: {
        // A number formats one way in a template (`line ${n}`). Every other option is named, because options given
        // here replace the strict preset's, and the rule's own defaults allow null too.
        '@typescript-eslint/restrict-template-expressions': [
          'error',
          {
            allowAny: false,
            allowArray: false,
            allowBoolean: false,
            allowNever: false,
            allowNullish: false,
            allowNumber: true,
            allowRegExp: false,
          },
        ],
        // `{ key: _key, ...rest }` leaves a key out of a copy; the rule's other defaults stay.
        '@typescript-eslint/no-unused-vars': ['error', { ignoreRestSiblings: true }],
      },
    },
  );
}
