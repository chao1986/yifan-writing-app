import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export function validateVersions(tag, versions) {
  if (!/^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(tag)) {
    throw new Error('发布标签必须是稳定版本，例如 v0.1.22。');
  }
  const version = tag.slice(1);
  for (const [file, actual] of Object.entries(versions)) {
    if (actual !== version) throw new Error(`${file} 的版本 ${actual} 与标签 ${tag} 不一致。`);
  }
  return version;
}

export function validateManifest(manifest, version) {
  if (manifest.version?.replace(/^v/, '') !== version) throw new Error('latest.json 版本不一致。');
  for (const target of ['darwin-aarch64', 'windows-x86_64']) {
    const entry = manifest.platforms?.[target];
    if (!entry || typeof entry.signature !== 'string' || !entry.signature.trim()) {
      throw new Error(`latest.json 缺少 ${target} 的签名或更新包。`);
    }
    if (new URL(entry.url).protocol !== 'https:') throw new Error(`${target} 的更新包必须使用 HTTPS。`);
  }
}

function main() {
  if (process.argv[2] === '--manifest') {
    const version = validateVersions(process.argv[3], {});
    if (!process.argv[4]) throw new Error('缺少 latest.json 路径。');
    validateManifest(JSON.parse(fs.readFileSync(process.argv[4], 'utf8')), version);
    console.log(`发布清单检查通过：v${version}`);
    return;
  }
  const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), 'utf8');
  const pkg = JSON.parse(read('../package.json'));
  const lock = JSON.parse(read('../package-lock.json'));
  const config = JSON.parse(read('../src-tauri/tauri.conf.json'));
  const cargoVersion = read('../src-tauri/Cargo.toml').match(/^\[package\][\s\S]*?^version\s*=\s*"([^"]+)"/m)?.[1];
  const cargoLockVersion = read('../src-tauri/Cargo.lock').match(/\[\[package\]\]\nname = "yifan-writing-app"\nversion = "([^"]+)"/)?.[1];
  const version = validateVersions(process.argv[2], {
    'package.json': pkg.version,
    'package-lock.json': lock.version,
    'package-lock.json packages': lock.packages[''].version,
    'tauri.conf.json': config.version,
    'Cargo.toml': cargoVersion,
    'Cargo.lock': cargoLockVersion,
  });
  if (!config.bundle?.createUpdaterArtifacts || !config.plugins?.updater?.pubkey) {
    throw new Error('缺少更新包生成配置或更新签名公钥。');
  }
  if (process.argv[3]) validateManifest(JSON.parse(fs.readFileSync(process.argv[3], 'utf8')), version);
  console.log(`发布配置检查通过：v${version}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
