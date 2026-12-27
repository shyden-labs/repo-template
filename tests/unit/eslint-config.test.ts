import { readFileSync } from 'node:fs';
import prettier from '@shyden-labs/eslint-config/prettier';
import shyden from '@shyden-labs/eslint-config';
import { Linter } from 'eslint';
import { describe, expect, it } from 'vitest';

/**
 * The lint and format settings every project installs (shyden-labs/repo-template#391). Each case is a setting a project
 * would notice losing; repo-template's own lint and format checks run on the same package.
 */
interface Manifest {
  version: string;
  dependencies: Record<string, string>;
  peerDependencies: Record<string, string>;
  files: string[];
  publishConfig?: Record<string, string>;
}
const manifest = JSON.parse(readFileSync('packages/eslint-config/package.json', 'utf8')) as Manifest;
const root = JSON.parse(readFileSync('package.json', 'utf8')) as { prettier?: unknown; devDependencies: Record<string, string> };

const config = shyden({ tsconfigRootDir: '/project' });
const rules = Object.assign({}, ...config.map((entry) => entry.rules ?? {})) as Record<string, unknown>;

describe("the package's ESLint rules", () => {
  it("are typescript-eslint's strict type-checked ones on ESLint's recommended ones", () => {
    expect(rules['@typescript-eslint/no-floating-promises']).toBe('error');
    expect(rules['@typescript-eslint/no-non-null-assertion']).toBe('error');
    expect(config.some((entry) => entry.rules?.['no-unused-private-class-members'] === 'error')).toBe(true);
  });

  it("read types from the project's own folder", () => {
    const parser = config.find((entry) => entry.languageOptions?.parserOptions !== undefined)?.languageOptions?.parserOptions;
    expect(parser).toEqual({ projectService: true, tsconfigRootDir: '/project' });
  });

  it('fail on a disable comment nothing needs', () => {
    expect(config.some((entry) => entry.linterOptions?.reportUnusedDisableDirectives === 'error')).toBe(true);
  });

  it('allow a number in a template string, and nothing else that is not a string', () => {
    expect(rules['@typescript-eslint/restrict-template-expressions']).toEqual([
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
    ]);
  });

  it('allow a key left out of a copy', () => {
    expect(rules['@typescript-eslint/no-unused-vars']).toEqual(['error', { ignoreRestSiblings: true }]);
  });

  it('ignore no folder: that is for each project to say', () => {
    expect(config.filter((entry) => entry.ignores !== undefined)).toEqual([]);
  });

  it('are a config ESLint itself accepts', () => {
    const found = new Linter().verify('debugger;', [config[0] ?? {}], 'a.js');
    expect(found.map(({ ruleId }) => ruleId)).toEqual(['no-debugger']);
  });
});

describe("the package's Prettier settings", () => {
  it('are 140 columns and single quotes', () => {
    expect(prettier).toEqual({ printWidth: 140, singleQuote: true });
  });

  it("are repo-template's own", () => {
    expect(root.prettier).toBe('@shyden-labs/eslint-config/prettier');
  });
});

describe("the package's manifest", () => {
  it('brings the rules along, and leaves ESLint, Prettier and TypeScript to the project', () => {
    expect(Object.keys(manifest.dependencies)).toEqual(['@eslint/js', 'typescript-eslint']);
    expect(Object.keys(manifest.peerDependencies)).toEqual(['eslint', 'prettier', 'typescript']);
  });

  it('promises no TypeScript its typescript-eslint refuses', () => {
    const rulesPackage = JSON.parse(readFileSync('node_modules/typescript-eslint/package.json', 'utf8')) as Manifest;
    const newest = (range = '') => range.split(' ').find((part) => part.startsWith('<'));
    expect(newest(rulesPackage.peerDependencies['typescript'])).toMatch(/^<\d/);
    expect(newest(manifest.peerDependencies['typescript'])).toBe(newest(rulesPackage.peerDependencies['typescript']));
  });

  it("is where repo-template's own rules come from: the root lists neither", () => {
    expect(Object.keys(root.devDependencies)).not.toContain('@eslint/js');
    expect(Object.keys(root.devDependencies)).not.toContain('typescript-eslint');
  });

  // A scoped package is private unless its manifest says otherwise, and a private one needs a paid npm plan
  // (measured 2026-12-27: E402; shyden-labs/repo-template#488).
  it('is published public, whoever publishes it', () => {
    expect(manifest.publishConfig).toEqual({ access: 'public' });
  });

  it("carries the repository's licence", () => {
    expect(manifest.files).toContain('LICENSE');
    expect(readFileSync('packages/eslint-config/LICENSE', 'utf8')).toBe(readFileSync('LICENSE', 'utf8'));
  });
});
