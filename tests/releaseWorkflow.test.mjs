import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const workflow = fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8').replace(/\r\n/g, '\n');
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const tag = `v${version}`;
const linuxStep = { skip: process.platform === 'win32' };

function stepScript(name) {
  const start = workflow.indexOf(`      - name: ${name}\n`);
  assert.ok(start >= 0, `missing workflow step: ${name}`);
  const run = workflow.indexOf('        run: |\n', start);
  assert.ok(run > start);
  const lines = [];
  for (const line of workflow.slice(run + '        run: |\n'.length).split('\n')) {
    if (line && !line.startsWith('          ')) break;
    lines.push(line.slice(10));
  }
  return lines.join('\n');
}

const mockGh = `#!${process.execPath}
const fs = require('node:fs');
const data = JSON.parse(fs.readFileSync(process.env.FIXTURE, 'utf8'));
const args = process.argv.slice(2);
const endpoint = args.find(arg => arg.startsWith('repos/'));
const methodIndex = args.indexOf('--method');
const method = methodIndex < 0 ? 'GET' : args[methodIndex + 1];
fs.appendFileSync(process.env.CALLS, JSON.stringify({ method, endpoint, args }) + '\\n');
if (method === 'GET' && endpoint?.includes('/releases?')) {
  if (data.listError) { console.error('gh: Forbidden (HTTP 403)'); process.exit(1); }
  process.stdout.write((data.releases || []).map(r => [r.id, r.tag_name, r.draft].join('\\t')).join('\\n'));
} else if (method === 'POST' && endpoint === 'repos/owner/repo/releases') {
  process.stdout.write(String(data.createdId || 42) + '\\n');
} else if (method === 'GET' && endpoint === 'repos/owner/repo/releases/42/assets?per_page=100') {
  if (data.assetId) process.stdout.write(String(data.assetId) + '\\n');
} else if (method === 'GET' && endpoint === 'repos/owner/repo/releases/assets/777') {
  process.stdout.write(JSON.stringify(data.manifest) + '\\n');
} else if (method === 'PATCH' && endpoint === 'repos/owner/repo/releases/42') {
  process.stdout.write('https://github.com/owner/repo/releases/tag/' + process.env.RELEASE_TAG + '\\n');
} else {
  console.error('unexpected GitHub call: ' + JSON.stringify(args)); process.exit(2);
}
`;

function runStep(name, data) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'yifan-release-workflow-'));
  try {
    const bin = path.join(temporary, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(temporary, 'package.json'), '{"type":"commonjs"}\n');
    fs.writeFileSync(path.join(bin, 'gh'), mockGh, { mode: 0o700 });
    const fixture = path.join(temporary, 'fixture.json');
    const calls = path.join(temporary, 'calls.jsonl');
    const output = path.join(temporary, 'output');
    fs.writeFileSync(fixture, JSON.stringify(data));
    const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', stepScript(name)], {
      cwd: root, encoding: 'utf8',
      env: {
        ...process.env, PATH: `${bin}:${process.env.PATH}`,
        FIXTURE: fixture, CALLS: calls, RUNNER_TEMP: temporary,
        GITHUB_REPOSITORY: 'owner/repo', RELEASE_TAG: tag,
        RELEASE_ID: '42', GITHUB_OUTPUT: output,
        FORCE_COLOR: '0', NO_COLOR: '1',
      },
    });
    return {
      ...result,
      output: fs.existsSync(output) ? fs.readFileSync(output, 'utf8') : '',
      calls: fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse) : [],
    };
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

const prepare = 'Create or reuse a draft release';
const publish = 'Validate the complete update manifest, then publish';

test('workflow reuses a matching draft ID without looking up a tag URL', linuxStep, () => {
  const result = runStep(prepare, { releases: [
    { id: 21, tag_name: 'v0.0.1', draft: false },
    { id: 42, tag_name: tag, draft: true },
  ] });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.output, 'release_id=42\n');
  assert.equal(result.calls.length, 1);
  assert.ok(!result.calls.some(call => call.endpoint.includes('/releases/tags/')));
});

test('workflow takes a new draft ID directly from the create response', linuxStep, () => {
  const result = runStep(prepare, { releases: [], createdId: 321 });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.output, 'release_id=321\n');
  assert.deepEqual(result.calls.map(call => call.method), ['GET', 'POST']);
});

test('workflow refuses to overwrite an already published version', linuxStep, () => {
  const result = runStep(prepare, { releases: [{ id: 42, tag_name: tag, draft: false }] });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /已经公开发布/);
  assert.ok(!result.calls.some(call => call.method === 'POST'));
});

test('a release-list permission error does not create another draft', linuxStep, () => {
  const result = runStep(prepare, { listError: true });
  assert.notEqual(result.status, 0);
  assert.ok(!result.calls.some(call => call.method === 'POST'));
});

test('publish validates the manifest from the workflow commit', () => {
  const publishJob = workflow.slice(workflow.indexOf('\n  publish:'));
  assert.match(publishJob, /uses: actions\/checkout@v4\n/);
  assert.doesNotMatch(publishJob, /ref: \$\{\{ env\.RELEASE_TAG \}\}/);
  assert.match(publishJob, /validate-release\.mjs --manifest/);
});

test('publication downloads a draft asset and publishes through numeric IDs', linuxStep, () => {
  const platforms = Object.fromEntries(['darwin-aarch64', 'windows-x86_64']
    .map(target => [target, { signature: 'test', url: `https://example.com/${target}` }]));
  const result = runStep(publish, { assetId: 777, manifest: { version, platforms } });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.calls.map(call => call.endpoint), [
    'repos/owner/repo/releases/42/assets?per_page=100',
    'repos/owner/repo/releases/assets/777',
    'repos/owner/repo/releases/42',
  ]);
  assert.equal(result.calls.at(-1).method, 'PATCH');
});

test('missing draft assets prevent publication', linuxStep, () => {
  const result = runStep(publish, {});
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /缺少唯一的 latest.json/);
  assert.ok(!result.calls.some(call => call.method === 'PATCH'));
});

test('an incomplete platform manifest cannot publish a draft', linuxStep, () => {
  const result = runStep(publish, { assetId: 777, manifest: { version, platforms: {} } });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /缺少 darwin-aarch64 的签名或更新包/);
  assert.ok(!result.calls.some(call => call.method === 'PATCH'));
});
