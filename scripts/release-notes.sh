#!/bin/bash
set -eu
version=$(node -p "require('./package.json').version")
tag="v$version"
if [[ "${1:-$tag}" != "$tag" || "$(node -p "require('./src-tauri/tauri.conf.json').version")" != "$version" ]]; then
  echo "Tag and app versions must match." >&2
  exit 1
fi
root="https://github.com/ArB1t3r/WorkNeat"
changes=$(awk -v heading="## [$version](" '
  /^## / && found { exit }
  index($0, heading) == 1 { found=1; next }
  found { print }
' CHANGELOG.md)
test -n "$changes" || { echo "Add a CHANGELOG.md entry for $tag" >&2; exit 1; }
cat <<MARKDOWN
**[Download WorkNeat $version for Mac · 下载 Mac 版]($root/releases/download/$tag/WorkNeat_${version}_aarch64.dmg)**

Apple Silicon (M series) · macOS 14 Sonoma or later · [Changelog / 更新日志]($root/blob/$tag/CHANGELOG.md)

![WorkNeat layout editor with two displays and two saved layouts](https://raw.githubusercontent.com/ArB1t3r/WorkNeat/$tag/docs/screenshots/editor.png)

## What's new · 本次更新
$changes

## Install or update · 安装与更新

- **First install** — Open the DMG, drag WorkNeat to Applications, then launch it from there. Grant Accessibility access so WorkNeat can move windows.
- **Already installed** — Save your layouts and choose **Settings → General → Check for Updates**. If the old build cannot update, replace the app using the DMG.
- **首次安装** — 打开 DMG，将 WorkNeat 拖入「应用程序」后启动，并授予辅助功能权限。
- **已有版本** — 保存布局后，在 **Settings → General → Check for Updates** 中检查更新。旧版无法更新时，可以用 DMG 替换应用。

> This build is ad-hoc signed and has not been notarized by Apple. If macOS blocks launch, review it in **System Settings → Privacy & Security**. Only choose **Open Anyway** if you trust the download. You may need to grant Accessibility again after updating.
>
> 此版本采用本地签名，尚未通过 Apple 公证。如果首次启动被拦截，请在「系统设置 → 隐私与安全性」核对来源，确认信任后选择「仍要打开」。升级后可能需要重新授权辅助功能。

**Files** · Download the **.dmg** for installation. The archive, signature and JSON manifest are for the in-app updater.

**文件说明** · 手动安装只需下载 **.dmg**。压缩包、签名和 JSON 清单供应用内更新使用。
MARKDOWN
