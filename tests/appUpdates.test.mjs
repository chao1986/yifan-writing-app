import assert from 'node:assert/strict';
import test from 'node:test';
import { UpdateController } from '../src/lib/appUpdates.ts';

function fixture(overrides = {}) {
  const calls = { check: 0, download: 0, install: 0, relaunch: 0 };
  const artifact = {
    version: '0.1.23', body: '改进作文编辑',
    async download(onEvent) {
      calls.download += 1;
      onEvent({ event: 'Started', data: { contentLength: 100 } });
      onEvent({ event: 'Progress', data: { chunkLength: 40 } });
      onEvent({ event: 'Progress', data: { chunkLength: 60 } });
      onEvent({ event: 'Finished' });
    },
    async install() { calls.install += 1; },
    async close() {},
  };
  const driver = {
    async getVersion() { return '0.1.22'; },
    async check() { calls.check += 1; return artifact; },
    async relaunch() { calls.relaunch += 1; },
    ...overrides,
  };
  return { calls, artifact, driver, controller: new UpdateController('0.1.22', driver) };
}

test('automatic check downloads and tracks progress without installing or restarting', async () => {
  const { controller, calls } = fixture();
  await controller.check();
  assert.equal(controller.getSnapshot().phase, 'ready');
  assert.equal(controller.getSnapshot().downloaded, 100);
  assert.equal(controller.getSnapshot().total, 100);
  assert.deepEqual(calls, { check: 1, download: 1, install: 0, relaunch: 0 });
  await controller.check();
  assert.equal(calls.check, 1, 'a background check must keep the downloaded update');
});

test('simultaneous checks share one request', async () => {
  let resolve;
  const pending = new Promise((done) => { resolve = done; });
  const { controller, calls, artifact, driver } = fixture();
  driver.check = () => { calls.check += 1; return pending; };
  const run = controller.check();
  await controller.check();
  assert.equal(calls.check, 1);
  resolve(artifact);
  await run;
  assert.equal(calls.download, 1);
});

test('no available update is reported as current', async () => {
  const { controller } = fixture({ check: async () => null });
  await controller.check();
  assert.equal(controller.getSnapshot().phase, 'current');
  assert.equal(controller.getSnapshot().version, undefined);
});

test('a missing first release produces a useful message and can be retried', async () => {
  const { controller, driver, artifact } = fixture({ check: async () => { throw new Error('404 Not Found'); } });
  await controller.check();
  assert.match(controller.getSnapshot().message, /尚未发布/);
  driver.check = async () => artifact;
  await controller.check();
  assert.equal(controller.getSnapshot().phase, 'ready');
});

test('a failed signed download never becomes installable and can be retried', async () => {
  const { controller, artifact, calls } = fixture();
  const download = artifact.download;
  artifact.download = async () => { throw new Error('signature verification failed'); };
  await controller.check();
  assert.equal(controller.getSnapshot().phase, 'available');
  assert.match(controller.getSnapshot().message, /签名/);
  await controller.install();
  assert.equal(calls.install, 0);
  artifact.download = download;
  await controller.download();
  assert.equal(controller.getSnapshot().phase, 'ready');
});

test('only an explicit install installs once and restarts', async () => {
  const { controller, calls } = fixture();
  await controller.check();
  await Promise.all([controller.install(), controller.install()]);
  assert.equal(calls.install, 1);
  assert.equal(calls.relaunch, 1);
  assert.equal(controller.getSnapshot().phase, 'installed');
});

test('installation failure keeps the downloaded update for a retry', async () => {
  const { controller, artifact, calls } = fixture();
  await controller.check();
  artifact.install = async () => { throw new Error('permission denied'); };
  await controller.install();
  assert.equal(controller.getSnapshot().phase, 'ready');
  assert.equal(calls.relaunch, 0);
});

test('restart failure keeps installation successful and does not install twice', async () => {
  const { controller, calls } = fixture({ relaunch: async () => { throw new Error('restart failed'); } });
  await controller.check();
  await controller.install();
  assert.equal(controller.getSnapshot().phase, 'installed');
  assert.match(controller.getSnapshot().message, /退出应用/);
  await controller.install();
  assert.equal(calls.install, 1);
});

test('browser and development modes cannot check or install updates', async () => {
  const { driver, calls } = fixture();
  const controller = new UpdateController('0.1.22', driver, '开发模式不检查更新');
  await controller.initialize();
  await controller.check();
  await controller.install();
  assert.equal(controller.getSnapshot().phase, 'disabled');
  assert.equal(calls.check, 0);
});
