import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validateVersions } from './validate-release.mjs';

const VERSION_FILES = [
  'package.json',
  'package-lock.json',
  'src-tauri/tauri.conf.json',
  'src-tauri/Cargo.toml',
  'src-tauri/Cargo.lock',
];

const STABLE_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function parseRequestedVersion(raw) {
  if (raw == null || raw === '') return null;
  const version = String(raw).trim().replace(/^v/, '');
  if (!STABLE_VERSION.test(version)) {
    throw new Error(`版本号必须是稳定版本，例如 0.1.23，当前是 ${raw}。`);
  }
  return version;
}

export function parseCliVersion(argv) {
  const args = argv.slice(2).filter((arg) => arg !== '--');
  if (args.length === 0) return null;
  if (args[0] === '--version' || args[0] === '-v') {
    if (!args[1] || args.length > 2) throw new Error('用法：npm run release -- [版本号]');
    return parseRequestedVersion(args[1]);
  }
  if (args[0].startsWith('--version=')) {
    if (args.length > 1) throw new Error('用法：npm run release -- [版本号]');
    return parseRequestedVersion(args[0].slice('--version='.length));
  }
  if (args.length === 1 && !args[0].startsWith('-')) return parseRequestedVersion(args[0]);
  throw new Error('用法：npm run release -- [版本号]');
}

export function bumpPatch(version) {
  const match = STABLE_VERSION.exec(version);
  if (!match) throw new Error(`版本号必须是稳定版本，例如 0.1.22，当前是 ${version}。`);
  return `${match[1]}.${match[2]}.${Number(match[3]) + 1}`;
}

export function compareVersions(left, right) {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

export function parseGitHubRepo(remoteUrl) {
  const match = /github\.com[:/]([^/]+)\/([^/.]+?)(?:\.git)?$/.exec(remoteUrl.trim());
  if (!match) throw new Error(`无法从远程地址解析 GitHub 仓库：${remoteUrl}`);
  return { owner: match[1], repo: match[2] };
}

export function parseRemoteTags(lsRemoteOutput) {
  const tags = new Set();
  for (const line of lsRemoteOutput.split('\n')) {
    const ref = line.trim().split(/\s+/)[1];
    const name = ref?.replace(/^refs\/tags\//, '').replace(/\^\{\}$/, '');
    if (name) tags.add(name);
  }
  return tags;
}

export function parseLatestReleaseRedirect(location) {
  if (!location) return null;
  const match = /\/releases\/tag\/(v?(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))(?:[/?#]|$)/.exec(location);
  if (!match) return null;
  return match[1].startsWith('v') ? match[1] : `v${match[1]}`;
}

export function decideRelease({ currentVersion, remoteTags, latestPublicTag, requestedVersion = null }) {
  if (requestedVersion) {
    const tag = `v${requestedVersion}`;
    if (remoteTags.has(tag) || latestPublicTag === tag) {
      throw new Error(`${tag} 已经发布或打过标签，请指定一个新版本。`);
    }
    const comparison = compareVersions(requestedVersion, currentVersion);
    if (comparison < 0) {
      throw new Error(`指定版本 ${requestedVersion} 低于当前版本 ${currentVersion}。`);
    }
    if (comparison === 0) {
      return { action: 'publish-current', version: currentVersion, tag };
    }
    return { action: 'set', version: requestedVersion, tag };
  }

  const currentTag = `v${currentVersion}`;
  if (!remoteTags.has(currentTag)) {
    return { action: 'publish-current', version: currentVersion, tag: currentTag };
  }
  if (latestPublicTag === currentTag) {
    const version = bumpPatch(currentVersion);
    return { action: 'bump', version, tag: `v${version}` };
  }
  throw new Error(`${currentTag} 已推送但尚未公开发布。请等待当前打包完成，或在 Actions 中重跑该标签；不要递增版本号。`);
}

export function readProjectVersions(root) {
  const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');
  const pkg = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  const config = JSON.parse(read('src-tauri/tauri.conf.json'));
  const cargoToml = read('src-tauri/Cargo.toml').match(/^\[package\][\s\S]*?^version\s*=\s*"([^"]+)"/m)?.[1];
  const cargoLock = read('src-tauri/Cargo.lock').match(/\[\[package\]\]\nname = "yifan-writing-app"\nversion = "([^"]+)"/)?.[1];
  return {
    'package.json': pkg.version,
    'package-lock.json': lock.version,
    'package-lock.json packages': lock.packages['']?.version,
    'tauri.conf.json': config.version,
    'Cargo.toml': cargoToml,
    'Cargo.lock': cargoLock,
  };
}

export function applyVersion(root, version) {
  const writeJson = (relative, mutate) => {
    const file = path.join(root, relative);
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    mutate(data);
    fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
  };
  writeJson('package.json', (data) => { data.version = version; });
  writeJson('package-lock.json', (data) => {
    data.version = version;
    data.packages[''].version = version;
  });
  writeJson('src-tauri/tauri.conf.json', (data) => { data.version = version; });

  const cargoTomlPath = path.join(root, 'src-tauri/Cargo.toml');
  const cargoToml = fs.readFileSync(cargoTomlPath, 'utf8');
  const nextToml = cargoToml.replace(/^(version\s*=\s*")[^"]+(")/m, `$1${version}$2`);
  if (nextToml === cargoToml) throw new Error('没有更新 Cargo.toml 中的版本号。');
  fs.writeFileSync(cargoTomlPath, nextToml);

  const cargoLockPath = path.join(root, 'src-tauri/Cargo.lock');
  const cargoLock = fs.readFileSync(cargoLockPath, 'utf8');
  const nextLock = cargoLock.replace(
    /(\[\[package\]\]\nname = "yifan-writing-app"\nversion = ")[^"]+(")/,
    `$1${version}$2`,
  );
  if (nextLock === cargoLock) throw new Error('没有更新 Cargo.lock 中的版本号。');
  fs.writeFileSync(cargoLockPath, nextLock);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    stdio: options.stdio ?? 'pipe',
    cwd: options.cwd,
    env: options.env ?? process.env,
  });
  if (result.status !== 0) {
    const detail = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
    throw new Error(`${command} ${args.join(' ')} 失败${detail ? `：\n${detail}` : '。'}`);
  }
  return result.stdout ?? '';
}

function git(root, args, options) {
  return run('git', args, { cwd: root, ...options });
}

async function fetchLatestPublicTag(owner, repo) {
  const response = await fetch(`https://github.com/${owner}/${repo}/releases/latest`, {
    redirect: 'manual',
    headers: { Accept: 'text/html', 'User-Agent': 'yifan-writing-app-release' },
  });
  if (response.status === 404) return null;
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get('location') || '';
    const tag = parseLatestReleaseRedirect(location);
    if (tag) return tag;
    if (/\/releases\/?$/.test(new URL(location, 'https://github.com').pathname)) return null;
  }
  throw new Error(`无法查询 GitHub 最新 Release：HTTP ${response.status}`);
}

function assertReadyToRelease(root) {
  const branch = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  if (branch !== 'main') throw new Error(`请在 main 分支发布，当前分支是 ${branch}。`);
  if (git(root, ['status', '--porcelain']).trim()) {
    throw new Error('工作区还有未提交的更改。请先提交功能代码，再运行 npm run release。');
  }
  git(root, ['fetch', 'origin', 'main', '--tags']);
  const aheadBehind = git(root, ['rev-list', '--left-right', '--count', 'origin/main...HEAD']).trim().split(/\s+/);
  const behind = Number(aheadBehind[0]);
  if (behind > 0) throw new Error('本地 main 落后于 origin/main，请先拉取最新代码。');
}

function runTests(root) {
  run('npm', ['run', 'test:frontend'], { cwd: root, stdio: 'inherit' });
  run('npm', ['test'], { cwd: root, stdio: 'inherit' });
}

function commitVersion(root, version) {
  git(root, ['add', '--', ...VERSION_FILES]);
  git(root, ['commit', '-m', `发布 ${version}`]);
}

function pushRelease(root, tag) {
  git(root, ['tag', '-a', tag, '-m', tag]);
  git(root, ['push', 'origin', 'HEAD:main'], { stdio: 'inherit' });
  git(root, ['push', 'origin', tag], { stdio: 'inherit' });
}

async function main() {
  const root = fileURLToPath(new URL('../', import.meta.url));
  assertReadyToRelease(root);

  const versions = readProjectVersions(root);
  const currentVersion = validateVersions(`v${versions['package.json']}`, versions);
  const remoteUrl = git(root, ['remote', 'get-url', 'origin']).trim();
  const { owner, repo } = parseGitHubRepo(remoteUrl);
  const remoteTags = parseRemoteTags(git(root, ['ls-remote', '--tags', 'origin']));
  const latestPublicTag = await fetchLatestPublicTag(owner, repo);
  const requestedVersion = parseCliVersion(process.argv);
  const plan = decideRelease({ currentVersion, remoteTags, latestPublicTag, requestedVersion });

  console.log(`当前版本 ${currentVersion}，准备发布 ${plan.tag}。`);
  runTests(root);

  if (plan.version !== currentVersion) {
    applyVersion(root, plan.version);
    validateVersions(plan.tag, readProjectVersions(root));
    commitVersion(root, plan.version);
  } else {
    validateVersions(plan.tag, versions);
    if (git(root, ['tag', '-l', plan.tag]).trim()) {
      throw new Error(`本地已有标签 ${plan.tag}，但远程还没有。请先处理本地标签后再发布。`);
    }
  }

  pushRelease(root, plan.tag);
  console.log(`已推送 ${plan.tag}。GitHub Actions 会开始打包，完成后自动公开发布。`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
