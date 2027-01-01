import assert from 'node:assert/strict';
import test from 'node:test';
import { validateVersions, validateManifest } from '../scripts/validate-release.mjs';

test('publishing requires a matching stable version across all project files', () => {
  assert.equal(validateVersions('v0.1.22', { npm: '0.1.22', tauri: '0.1.22', cargo: '0.1.22' }), '0.1.22');
  assert.throws(() => validateVersions('v0.1.23', { tauri: '0.1.22' }), /不一致/);
  assert.throws(() => validateVersions('main', { tauri: '0.1.22' }), /发布标签/);
});

test('a release needs signed HTTPS artifacts for every supported platform', () => {
  const platforms = Object.fromEntries(['darwin-aarch64', 'darwin-x86_64', 'windows-x86_64']
    .map((target) => [target, { signature: 'test-signature', url: `https://example.com/${target}` }]));
  validateManifest({ version: '0.1.22', platforms }, '0.1.22');
  assert.throws(() => validateManifest({ version: '0.1.21', platforms }, '0.1.22'), /版本/);
  delete platforms['darwin-x86_64'];
  assert.throws(() => validateManifest({ version: '0.1.22', platforms }, '0.1.22'), /darwin-x86_64/);
  platforms['darwin-x86_64'] = { signature: 'test', url: 'http://example.com/update' };
  assert.throws(() => validateManifest({ version: '0.1.22', platforms }, '0.1.22'), /HTTPS/);
});
