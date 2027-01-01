# 自动更新与发布

当前首次支持自动更新的版本是 **0.1.22**。安装版启动时自动检查更新，之后每 4 小时检查一次；发现新版本会后台下载，用户确认保存作文后才安装并重启。设置页可关闭自动检查，也可手动检查。开发模式和浏览器预览不检查更新。

## GitHub 一次性设置

1. 仓库启用 GitHub Actions。
2. 到仓库 **Settings → Secrets and variables → Actions**，添加 `TAURI_SIGNING_PRIVATE_KEY`，值是本机私钥文件的完整内容。
3. 如果私钥设有密码，再添加 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。当前生成的密钥没有密码，不需要添加该 Secret。

当前电脑的私钥在 `~/.tauri/yifan-writing.key`，公钥在 `~/.tauri/yifan-writing.key.pub`。私钥位于代码仓库外，文件权限为 `600`；请自行备份，不要提交进 Git。后续发布必须使用同一把密钥，不能随意重新生成。

更新地址：

```text
https://github.com/chao1986/yifan-writing-app/releases/latest/download/latest.json
```

客户端必须能够直接访问该地址和下载链接。如果源码仓库为私有仓库，需改用公开的发行仓库或其他可访问的更新文件服务，不要把 GitHub 个人 Token 写进客户端。

同仓库发布使用 Actions 自动提供的 `GITHUB_TOKEN`，无需额外创建个人 Token。工作流仅对发布任务声明 `contents: write`。

## 首次发布

提交项目更改后，推送版本标签：

```bash
git tag v0.1.22
git push origin v0.1.22
```

`.github/workflows/release.yml` 会先建立草稿 Release，再依次构建 Apple Silicon Mac 和 Windows x64 的包。当前不再发布 Intel Mac 包。所有平台构建成功、`latest.json` 包含完整签名和下载地址后，才会公开发布。任何一项失败，Release 保持草稿，可修复构建环境后重新运行同一工作流。

Mac 任务使用 `macos-15-intel` 构建机，输出 `aarch64-apple-darwin`。`macos-latest` 是 ARM 托管机，高峰期容易排队；Intel 构建机通过 macOS SDK 交叉编译 Apple Silicon 包，构建机架构不影响所指定的输出架构。若报 `The job was not acquired by Runner`，任务尚未执行到项目代码；这是执行机器分配失败，可等待后重试。切换资源池也无法保证不会排队。

旧客户端没有更新插件，必须手动安装一次 0.1.22。之后发布 0.1.23 等更高版本，才能通过客户端完成升级。

如果某次发布因工作流错误失败，修复工作流并推送到主分支后，应在 **Actions → Publish desktop update → Run workflow** 中选择修复后的主分支，再填写原标签（例如 `v0.1.22`）发起新运行。旧运行的 “Re-run jobs” 使用原来的工作流提交，无法加载后续修复。已有同版本草稿会按 Release ID 复用，不必删除标签或提前公开草稿。

`publish` 任务使用当前工作流提交中的校验脚本，不再检出旧标签里的脚本。否则会出现安装包已经按新平台打好，但旧标签仍要求 `darwin-x86_64`，从而报 `latest.json 缺少 darwin-x86_64 的签名或更新包`。

## 后续发布

功能代码提交到 `main` 后，只需运行：

```bash
npm run release
npm run release -- 0.1.30
```

不指定版本时，脚本会在当前版本已经公开发布后自动递增补丁号，例如 `0.1.22` → `0.1.23`。指定版本时按该版本发布，例如 `0.1.30`。脚本会检查工作区是否干净、版本是否可发布，运行前端和 Rust 测试，同步 `package.json`、`package-lock.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml` 和 `src-tauri/Cargo.lock`，提交版本变更，打上 `v版本号` 标签并推送到 GitHub。标签推送会触发现有的自动打包流程。

如果当前版本已经打了标签但还没有公开发布，脚本会停止，不会升到下一版。这时应等待 Actions 完成，或在 **Actions → Publish desktop update → Run workflow** 中重跑原标签。已经公开的版本不能覆盖重发。

版本不匹配、签名密钥缺失，或发布包不齐全都会阻止公开发布。

## 在当前 Mac 上手动打包

```bash
TAURI_SIGNING_PRIVATE_KEY="$HOME/.tauri/yifan-writing.key" npm run tauri build
```

密钥文件路径通过环境变量传给官方签名工具，私钥不会复制进应用包。

macOS 当前使用 ad-hoc 签名，适用于当前个人测试流程；面向其他用户正式分发时，需要另行配置 Apple Developer ID 签名和公证。Updater 签名与 Apple 签名是独立机制。Windows 当前生成 NSIS 安装包，未配置商业代码签名证书。

## 验证更新

1. 手动安装 0.1.22，确认设置页显示当前版本。
2. 发布签名密钥相同的 0.1.23，并等待 Release 公开。
3. 启动 0.1.22 或点击“检查更新”，确认显示下载进度和更新内容。
4. 点击“更新并重启”，确认保存提示后安装。
5. 重启后版本应为 0.1.23，原文库和设置仍在各自原目录。

首个 Release 发布前，检查更新显示“尚未发布可用的更新包”属于正常情况。下载或安装失败可重试；失败不会触发自动重启。
