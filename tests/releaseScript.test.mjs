import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  applyVersion,
  bumpPatch,
  decideRelease,
  parseCliVersion,
  parseGitHubRepo,
  parseLatestReleaseRedirect,
  parseRemoteTags,
  parseRequestedVersion,
  readProjectVersions,
} from '../scripts/release.mjs';
import { validateVersions } from '../scripts/validate-release.mjs';

test('release bumps only the patch version', () => {
  assert.equal(bumpPatch('0.1.22'), '0.1.23');
  assert.equal(bumpPatch('0.1.9'), '0.1.10');
  assert.throws(() => bumpPatch('v0.1.22'), /稳定版本/);
});

test('release accepts an optional explicit version', () => {
  assert.equal(parseRequestedVersion('0.1.30'), '0.1.30');
  assert.equal(parseRequestedVersion('v0.2.0'), '0.2.0');
  assert.equal(parseCliVersion(['node', 'scripts/release.mjs']), null);
  assert.equal(parseCliVersion(['node', 'scripts/release.mjs', '0.1.30']), '0.1.30');
  assert.equal(parseCliVersion(['node', 'scripts/release.mjs', '--', 'v0.1.30']), '0.1.30');
  assert.equal(parseCliVersion(['node', 'scripts/release.mjs', '--version', '0.1.30']), '0.1.30');
  assert.throws(() => parseRequestedVersion('1.2'), /稳定版本/);
  assert.throws(() => parseCliVersion(['node', 'scripts/release.mjs', '--foo']), /用法/);
});

test('an explicit version is used instead of the default bump', () => {
  assert.deepEqual(
    decideRelease({
      currentVersion: '0.1.22',
      remoteTags: new Set(['v0.1.22']),
      latestPublicTag: 'v0.1.22',
      requestedVersion: '0.1.30',
    }),
    { action: 'set', version: '0.1.30', tag: 'v0.1.30' },
  );
  assert.deepEqual(
    decideRelease({
      currentVersion: '0.1.22',
      remoteTags: new Set(),
      latestPublicTag: null,
      requestedVersion: '0.1.22',
    }),
    { action: 'publish-current', version: '0.1.22', tag: 'v0.1.22' },
  );
  assert.throws(
    () => decideRelease({
      currentVersion: '0.1.22',
      remoteTags: new Set(['v0.1.22']),
      latestPublicTag: 'v0.1.22',
      requestedVersion: '0.1.22',
    }),
    /已经发布或打过标签/,
  );
  assert.throws(
    () => decideRelease({
      currentVersion: '0.1.22',
      remoteTags: new Set(['v0.1.22']),
      latestPublicTag: 'v0.1.22',
      requestedVersion: '0.1.21',
    }),
    /低于当前版本/,
  );
});

test('an unpublished current tag cannot be skipped by bumping', () => {
  assert.deepEqual(
    decideRelease({ currentVersion: '0.1.22', remoteTags: new Set(), latestPublicTag: null }),
    { action: 'publish-current', version: '0.1.22', tag: 'v0.1.22' },
  );
  assert.deepEqual(
    decideRelease({
      currentVersion: '0.1.22',
      remoteTags: new Set(['v0.1.22']),
      latestPublicTag: 'v0.1.22',
    }),
    { action: 'bump', version: '0.1.23', tag: 'v0.1.23' },
  );
  assert.throws(
    () => decideRelease({
      currentVersion: '0.1.22',
      remoteTags: new Set(['v0.1.22']),
      latestPublicTag: null,
    }),
    /尚未公开发布/,
  );
});

test('GitHub remotes and annotated tags are parsed for release checks', () => {
  assert.deepEqual(parseGitHubRepo('git@github.com:chao1986/yifan-writing-app.git'), {
    owner: 'chao1986',
    repo: 'yifan-writing-app',
  });
  assert.deepEqual(
    [...parseRemoteTags('abc refs/tags/v0.1.22\ndef refs/tags/v0.1.22^{}\n')],
    ['v0.1.22'],
  );
  assert.equal(
    parseLatestReleaseRedirect('https://github.com/chao1986/yifan-writing-app/releases/tag/v0.1.22'),
    'v0.1.22',
  );
  assert.equal(parseLatestReleaseRedirect('https://github.com/chao1986/yifan-writing-app/releases'), null);
});

test('release updates every version file together', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yifan-release-script-'));
  try {
    fs.mkdirSync(path.join(root, 'src-tauri'));
    fs.writeFileSync(path.join(root, 'package.json'), `${JSON.stringify({ name: 'yifan-writing-app', version: '0.1.22' }, null, 2)}\n`);
    fs.writeFileSync(path.join(root, 'package-lock.json'), `${JSON.stringify({
      name: 'yifan-writing-app',
      version: '0.1.22',
      packages: { '': { name: 'yifan-writing-app', version: '0.1.22' } },
    }, null, 2)}\n`);
    fs.writeFileSync(path.join(root, 'src-tauri/tauri.conf.json'), `${JSON.stringify({ version: '0.1.22' }, null, 2)}\n`);
    fs.writeFileSync(path.join(root, 'src-tauri/Cargo.toml'), '[package]\nname = "yifan-writing-app"\nversion = "0.1.22"\n');
    fs.writeFileSync(path.join(root, 'src-tauri/Cargo.lock'), '[[package]]\nname = "yifan-writing-app"\nversion = "0.1.22"\n');
    applyVersion(root, '0.1.23');
    assert.equal(validateVersions('v0.1.23', readProjectVersions(root)), '0.1.23');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
