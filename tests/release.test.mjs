import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validateVersions, validateManifest } from '../scripts/validate-release.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

test('publishing requires a matching stable version across all project files', () => {
  assert.equal(validateVersions('v0.1.22', { npm: '0.1.22', tauri: '0.1.22', cargo: '0.1.22' }), '0.1.22');
  assert.throws(() => validateVersions('v0.1.23', { tauri: '0.1.22' }), /不一致/);
  assert.throws(() => validateVersions('main', { tauri: '0.1.22' }), /发布标签/);
});

test('a release needs signed HTTPS artifacts for every supported platform', () => {
  const platforms = Object.fromEntries(['darwin-aarch64', 'windows-x86_64']
    .map((target) => [target, { signature: 'test-signature', url: `https://example.com/${target}` }]));
  validateManifest({ version: '0.1.22', platforms }, '0.1.22');
  assert.throws(() => validateManifest({ version: '0.1.21', platforms }, '0.1.22'), /版本/);
  delete platforms['darwin-aarch64'];
  assert.throws(() => validateManifest({ version: '0.1.22', platforms }, '0.1.22'), /darwin-aarch64/);
  platforms['darwin-aarch64'] = { signature: 'test', url: 'http://example.com/update' };
  assert.throws(() => validateManifest({ version: '0.1.22', platforms }, '0.1.22'), /HTTPS/);
});

test('manifest-only validation accepts the platforms built by the current workflow', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'yifan-release-manifest-'));
  const manifestPath = path.join(directory, 'latest.json');
  try {
    const platforms = Object.fromEntries(['darwin-aarch64', 'windows-x86_64']
      .map((target) => [target, { signature: 'test-signature', url: `https://example.com/${target}` }]));
    fs.writeFileSync(manifestPath, JSON.stringify({ version: '0.1.22', platforms }));
    const result = spawnSync(process.execPath, ['scripts/validate-release.mjs', '--manifest', 'v0.1.22', manifestPath], {
      cwd: root, encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /发布清单检查通过/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
