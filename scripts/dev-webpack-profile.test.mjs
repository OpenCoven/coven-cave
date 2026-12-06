import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import nextConfig from '../next.config.ts';
import { researchPackageConfig } from './research-package-config.mjs';
import { submissionsBuildConfig } from './submissions-build-config.mjs';

test('Webpack retains existing aliases and the same optional-feature profile as Turbopack', () => {
  const original = { resolve: { alias: { existing: '/keep-existing' } } };
  const config = nextConfig.webpack(original, { dev: true, isServer: true, nextRuntime: 'nodejs' });
  assert.equal(config, original);
  assert.equal(config.resolve.alias.existing, '/keep-existing');
  const expected = { ...researchPackageConfig().aliases, ...submissionsBuildConfig().aliases };
  for (const [key, target] of Object.entries(expected)) {
    assert.equal(nextConfig.turbopack.resolveAlias[key], target, key);
    assert.equal(config.resolve.alias[key], target.startsWith('.') ? path.resolve(target) : target, key);
  }
});

test('runtime selection stays explicit rather than falling through to TypeScript implementation paths', () => {
  const config = nextConfig.webpack({ resolve: { alias: {} } }, { dev: true, isServer: false });
  for (const key of ['@opencoven/submissions-availability', '@opencoven/submissions-runtime', '@opencoven/submissions-page']) {
    assert.ok(path.isAbsolute(config.resolve.alias[key]), key);
  }
});
