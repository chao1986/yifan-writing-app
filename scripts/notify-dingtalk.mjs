import { createHmac } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const stages = { prepare: '发布准备', build: '多平台构建', publish: '正式发布' };
const labels = { success: '成功', failure: '失败', cancelled: '已取消', skipped: '未执行' };

export function releaseMessage(env) {
  const results = JSON.parse(env.RELEASE_RESULTS || '{}');
  const entries = Object.entries(stages).map(([id, name]) => ({ name, result: results[id]?.result }));
  const success = entries.every(({ result }) => result === 'success');
  const failed = entries.some(({ result }) => result === 'failure');
  const cancelled = entries.some(({ result }) => result === 'cancelled');
  const status = success ? '✅ 发布成功' : failed ? '❌ 发布失败' : cancelled ? '⏹ 发布已取消' : '⚠️ 发布未完成';
  const server = env.GITHUB_SERVER_URL || 'https://github.com';
  const repository = env.GITHUB_REPOSITORY;
  const tag = env.RELEASE_TAG;
  if (!repository || !tag || !env.GITHUB_RUN_ID) throw new Error('缺少发布通知所需的 GitHub 信息。');
  const title = `一凡文库 ${tag} ${status}`;
  const runUrl = `${server}/${repository}/actions/runs/${env.GITHUB_RUN_ID}`;
  const lines = [
    `### ${title}`, '',
    ...entries.map(({ name, result }) => `- ${name}：${labels[result] || '未知'}`),
    '', `[查看构建详情](${runUrl})`,
  ];
  if (success) lines.push('', `[下载安装包](${server}/${repository}/releases/tag/${encodeURIComponent(tag)})`);
  return { msgtype: 'markdown', markdown: { title, text: lines.join('\n') } };
}

export function signedWebhook(webhook, secret, timestamp = Date.now()) {
  if (!webhook?.trim() || !secret?.trim()) throw new Error('请配置 DINGTALK_WEBHOOK 和 DINGTALK_SECRET。');
  let url;
  try {
    url = new URL(webhook.trim());
  } catch {
    throw new Error('DINGTALK_WEBHOOK 地址格式不正确。');
  }
  if (url.protocol !== 'https:' || url.host !== 'oapi.dingtalk.com'
    || url.pathname !== '/robot/send' || !url.searchParams.get('access_token')
    || url.username || url.password) {
    throw new Error('DINGTALK_WEBHOOK 必须是钉钉机器人的 HTTPS Webhook 地址。');
  }
  const key = secret.trim();
  const sign = createHmac('sha256', key).update(`${timestamp}\n${key}`).digest('base64');
  url.searchParams.set('timestamp', String(timestamp));
  url.searchParams.set('sign', sign);
  return url;
}

export async function notifyDingTalk(env, fetchImpl = fetch) {
  const message = releaseMessage(env);
  const url = signedWebhook(env.DINGTALK_WEBHOOK, env.DINGTALK_SECRET);
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(15_000),
      redirect: 'error',
    });
  } catch {
    throw new Error('钉钉通知请求失败或超时，请检查机器人配置和网络。');
  }
  if (!response.ok) throw new Error(`钉钉通知 HTTP 请求失败（${response.status}）。`);
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error('钉钉返回了无效的响应。');
  }
  // DingTalk can reject a message while still returning HTTP 200.
  if (result?.errcode !== 0) {
    const code = Number.isInteger(result?.errcode) ? result.errcode : '未知';
    throw new Error(`钉钉未接受通知（错误码 ${code}），请检查加签和机器人的安全设置。`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  notifyDingTalk(process.env).then(() => {
    console.log('钉钉发布通知已发送。');
  }).catch((error) => {
    // Do not print response bodies, signed URLs, tokens, or network error causes.
    console.error(`::warning::${error.message}`);
    process.exitCode = 1;
  });
}
