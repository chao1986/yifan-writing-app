import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { notifyDingTalk, releaseMessage, signedWebhook } from '../scripts/notify-dingtalk.mjs';

const env = {
  RELEASE_TAG: 'v0.1.25', GITHUB_REPOSITORY: 'owner/repo', GITHUB_RUN_ID: '123',
  GITHUB_SERVER_URL: 'https://github.com',
  DINGTALK_WEBHOOK: 'https://oapi.dingtalk.com/robot/send?access_token=test-token',
  DINGTALK_SECRET: 'SEC-test-only',
};
const withResults = (prepare, build, publish) => ({ ...env, RELEASE_RESULTS: JSON.stringify({
  prepare: { result: prepare }, build: { result: build }, publish: { result: publish },
}) });
const successful = withResults('success', 'success', 'success');

test('successful publication includes download and workflow links', () => {
  const message = releaseMessage(successful);
  assert.equal(message.msgtype, 'markdown');
  assert.match(message.markdown.title, /v0\.1\.25.*发布成功/);
  assert.match(message.markdown.text, /https:\/\/github.com\/owner\/repo\/releases\/tag\/v0.1.25/);
  assert.match(message.markdown.text, /https:\/\/github.com\/owner\/repo\/actions\/runs\/123/);
});

test('prepare, build, and publication failures never advertise a successful download', () => {
  for (const results of [
    ['failure', 'skipped', 'skipped'], ['success', 'failure', 'skipped'], ['success', 'success', 'failure'],
  ]) {
    const message = releaseMessage(withResults(...results)).markdown;
    assert.match(message.title, /发布失败/);
    assert.match(message.text, /：失败/);
    assert.match(message.text, /查看构建详情/);
    assert.doesNotMatch(message.text, /下载安装包/);
  }
});

test('cancelled, skipped, and missing results cannot be mistaken for success', () => {
  assert.match(releaseMessage(withResults('success', 'cancelled', 'skipped')).markdown.title, /发布已取消/);
  assert.match(releaseMessage(withResults('skipped', 'skipped', 'skipped')).markdown.title, /发布未完成/);
  assert.match(releaseMessage(env).markdown.title, /发布未完成/);
});

test('DingTalk signing matches a fixed protocol fixture and round-trips URL encoding', () => {
  const url = signedWebhook(env.DINGTALK_WEBHOOK, env.DINGTALK_SECRET, 1700000000000);
  assert.equal(url.searchParams.get('timestamp'), '1700000000000');
  assert.equal(url.searchParams.get('sign'), 'vm6qUlTkzH9OmnkTgpg0rHUzdSB89K77W+lgRQ0lrYc=');
  assert.equal(url.searchParams.get('access_token'), 'test-token');
});

test('missing credentials and invalid destinations are rejected before sending', async () => {
  for (const webhook of ['', 'invalid', 'http://oapi.dingtalk.com/robot/send?access_token=x',
    'https://example.com/robot/send?access_token=x', 'https://oapi.dingtalk.com/robot/send']) {
    await assert.rejects(notifyDingTalk({ ...successful, DINGTALK_WEBHOOK: webhook }, () => {
      assert.fail('must not make a network request');
    }), /DINGTALK_WEBHOOK/);
  }
  assert.throws(() => signedWebhook(env.DINGTALK_WEBHOOK, ''), /DINGTALK_SECRET/);
});

test('sending posts one signed Markdown message with a deadline and no redirects', async () => {
  let count = 0;
  await notifyDingTalk(successful, async (url, options) => {
    count += 1;
    assert.ok(url.searchParams.get('sign'));
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    assert.deepEqual(JSON.parse(options.body), releaseMessage(successful));
    return { ok: true, json: async () => ({ errcode: 0, errmsg: 'ok' }) };
  });
  assert.equal(count, 1);
});

test('HTTP 200 with a DingTalk error is treated as failed delivery without leaking response text', async () => {
  await assert.rejects(notifyDingTalk(successful, async () => ({
    ok: true, json: async () => ({ errcode: 310000, errmsg: env.DINGTALK_SECRET }),
  })), (error) => {
    assert.match(error.message, /310000/);
    assert.ok(!error.message.includes(env.DINGTALK_SECRET));
    return true;
  });
});

test('HTTP, malformed response, and network errors are reported safely', async () => {
  await assert.rejects(notifyDingTalk(successful, async () => ({ ok: false, status: 503 })), /503/);
  await assert.rejects(notifyDingTalk(successful, async () => ({ ok: true, json: async () => {
    throw new Error(env.DINGTALK_SECRET);
  } })), /无效的响应/);
  await assert.rejects(notifyDingTalk(successful, async () => { throw new Error(env.DINGTALK_WEBHOOK); }),
    (error) => !error.message.includes('access_token') && /失败或超时/.test(error.message));
});

test('workflow sends one aggregate notification after all release jobs, including failures', () => {
  const workflow = fs.readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
  const notify = workflow.slice(workflow.indexOf('\n  notify:'));
  assert.match(notify, /needs: \[prepare, build, publish\]/);
  assert.match(notify, /if: \$\{\{ always\(\) \}\}/);
  assert.match(notify, /continue-on-error: true/);
  assert.match(notify, /secrets\.DINGTALK_WEBHOOK/);
  assert.match(notify, /secrets\.DINGTALK_SECRET/);
  assert.match(notify, /toJSON\(needs\)/);
  assert.match(notify, /ref: \$\{\{ github\.sha \}\}/);
  assert.equal((notify.match(/run: node scripts\/notify-dingtalk\.mjs/g) || []).length, 1);
});
