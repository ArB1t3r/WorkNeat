<h1 align="center">WorkNeat</h1>

<p align="center">
  <b>A native macOS window layout manager for multi-display workflows.</b><br/>
  Save where every app's windows belong on each monitor, then restore your whole workspace in one keystroke.
</p>

<p align="center">
  <b>原生 macOS 多屏窗口布局管理器</b> —— 保存每个 App 的窗口在各显示器上的位置，一个快捷键瞬间还原整个工作区。
</p>

<p align="center">
  <img alt="platform: macOS 14+" src="https://img.shields.io/badge/platform-macOS%2014%2B-black?logo=apple" />
  <img alt="built with Tauri" src="https://img.shields.io/badge/built%20with-Tauri%202-24C8DB?logo=tauri&logoColor=white" />
  <img alt="React 19" src="https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white" />
  <img alt="Rust" src="https://img.shields.io/badge/Rust-backend-DEA584?logo=rust&logoColor=white" />
</p>

<p align="center">
  <a href="https://github.com/ArB1t3r/WorkNeat/releases/latest"><b>Download for Mac · 下载最新版</b></a> ·
  <a href="CHANGELOG.md">Changelog · 更新日志</a>
</p>

<p align="center"><a href="#english">English</a> · <a href="#中文">简体中文</a></p>

---

<a id="english"></a>

## What is WorkNeat?

**WorkNeat** is a fast, native **macOS window manager** that saves and restores **multi‑monitor window layouts**. Create a layout ("profile") that remembers which display each app window lives on and how it's sized, then snap everything back into place with a **global hotkey** — even while the app is hidden in the menu bar.

It's an open, lightweight take on the idea behind tools like **Moom, Stay, and Workspaces**: instead of dragging windows around every time you dock/undock or switch tasks, you define the arrangement once and recall it instantly.

> Keywords: macOS window manager · window layout manager · save & restore window positions · multi‑monitor / multi‑display window arrangement · global hotkeys · menu bar app · Tauri · Moom / Stay alternative.

## Features

- 🖥️ **Multi‑display layouts** — visually arrange app windows across every connected monitor on a scaled canvas.
- ⌨️ **Native global hotkeys** — each layout gets a shortcut, registered and applied entirely in the Rust backend for low‑latency, IPC‑free triggering (works even when hidden).
- 🪄 **Capture & mirror** — snapshot your current window positions into a layout, or mirror an app's live windows.
- 🧲 **Snap‑to‑grid editor** — drag/resize windows on a configurable grid (2–48 columns × rows).
- 🍫 **Menu bar mode** — run from the menu bar with no Dock icon; the close button tucks the app away instead of quitting.
- 🚀 **Launch at login** — start automatically (and optionally straight into the menu bar).
- 🌗 **Light / Dark / System theme** with native macOS **vibrancy** and an overlaid title bar.
- ☁️ **iCloud Drive sync** + **JSON import/export** to roam or back up your layouts.
- ♻️ **Built‑in auto‑update** (signed) via GitHub Releases.
- 🔔 **Clear feedback** — toasts for actions, and a notice when a window can't be moved (e.g. it's on another Space).

## Screenshots

![WorkNeat with two saved layouts and an external display split between Arc and Cursor](docs/screenshots/editor.png)

## Install

1. Download `WorkNeat_x.y.z_aarch64.dmg` from the [**Releases**](https://github.com/ArB1t3r/WorkNeat/releases) page.
2. Open the DMG and drag **WorkNeat** to **Applications**.
3. This build is not Apple-notarized. If macOS blocks the first launch, review the app in **System Settings → Privacy & Security** and use **Open Anyway** only if you trust the download.
4. Grant **Accessibility** access when prompted (required to move other apps' windows).

Requires **macOS 14+** on Apple Silicon.

**Updating** — WorkNeat 0.2.1 and later check GitHub on startup and every 24 hours while running. Save edits and choose **Install & Restart** to install a verified update. For a manual check, use **Settings → General → Check for Updates**. macOS may ask you to re-enable Accessibility after an upgrade.

## How it works

1. WorkNeat opens a saved layout for the connected displays. If none matches, it starts a draft with the visible windows. **New from desktop** captures another layout without replacing existing ones.
2. Drag windows between displays. Snap to a side for half, a corner for a quarter, the top to maximize, or the bottom for thirds. Hold **Option** for free movement or press **Esc** to cancel.
3. Use **Arrange** to select overlapping windows and choose a tile. **Apps** manages layers and launch behavior.
4. Name the layout and **Save**. Each display combination can have multiple layouts with separate hotkeys. **Apply** moves the actual windows.


## Settings

Open with **⌘,** or the **Settings** button at the bottom of the sidebar:

- **General** — Accessibility status, check for updates.
- **Appearance** — theme (System / Light / Dark) and app‑icon mark.
- **Menu Bar & Startup** — run from the menu bar, launch at login.
- **Editor** — snap to grid, grid divisions, move‑failure warnings.
- **Sync & Backup** — iCloud Drive sync, import/export layouts (JSON).
- **About** — version, identifier, connected displays.

## Build from source

WorkNeat's UI uses **HeroUI Pro** (`@heroui-pro/react`), a licensed package, so building from source needs your HeroUI Pro token. The compiled app does **not** need it at runtime.

```sh
export HEROUI_AUTH_TOKEN=your-heroui-cicd-token
npm install
npm run tauri dev
```

A release build also needs the updater signing key (auto‑update artifacts are enabled):

```sh
TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/workneat-updater.key)" \
TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" \
npm run tauri build
```

Outputs: `src-tauri/target/release/bundle/` → `dmg/WorkNeat_*.dmg`, `macos/WorkNeat.app`, and `macos/WorkNeat.app.tar.gz` (+ `.sig`) for the updater.

## Releasing (auto‑update)

Updates ship via **GitHub Releases** + the Tauri updater. `.github/workflows/release.yml` builds, signs and publishes a **draft** release (DMG, updater artifacts, `latest.json`) on every `v*` tag.

One‑time repo **Secrets** (Settings → Secrets and variables → Actions): `HEROUI_AUTH_TOKEN`, `TAURI_SIGNING_PRIVATE_KEY` (contents of `~/.tauri/workneat-updater.key`), `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

```sh
# Bump package.json, Cargo.toml, both lockfiles and tauri.conf.json.
# Add the matching CHANGELOG.md section before creating the tag.
tag="v$(node -p "require('./package.json').version")"
scripts/release-notes.sh "$tag"
git tag "$tag" && git push origin "$tag"
```

> The repo must be **public** for the updater's `releases/latest/download` URL to resolve. Source contains no secrets; cloning to build still requires your own HeroUI Pro token.

## Tech stack

[Tauri 2](https://tauri.app) (Rust backend) · [React 19](https://react.dev) · [HeroUI Pro v3](https://heroui.pro) · [Tailwind CSS v4](https://tailwindcss.com) · Vite. Window placement uses the macOS Accessibility (AX) API with an AppleScript/System Events fallback.

## Permissions & privacy

WorkNeat needs **Accessibility** access to inspect and move other apps' windows, and uses Apple Events (System Events) as a fallback. Layout data stays on your Mac by default. Update checks contact GitHub without sending layout data. Optional iCloud sync stores layouts in your own iCloud Drive.

## License

© 2026 WorkNeat. All rights reserved. _(Open an issue if you'd like a different license.)_

---

<a id="中文"></a>

## WorkNeat 是什么？

**WorkNeat** 是一款快速、原生的 **macOS 窗口管理器**，用于保存与还原**多显示器窗口布局**。你可以创建一个布局（"档案"），记住每个 App 窗口该放在哪台显示器、多大尺寸，然后用**全局快捷键**一键归位——即使应用正隐藏在菜单栏也能触发。

它是 **Moom、Stay、Workspaces** 这类工具思路的一个轻量开放实现：不必每次插拔显示器或切换任务时重新拖窗口，布局定义一次，随时秒级唤回。

> 关键词：macOS 窗口管理 · 窗口布局管理器 · 保存/还原窗口位置 · 多显示器窗口排布 · 全局快捷键 · 菜单栏应用 · Tauri · Moom / Stay 替代品。

## 功能

- 🖥️ **多屏布局** —— 在缩放画布上跨所有显示器可视化排布窗口。
- ⌨️ **原生全局快捷键** —— 每个布局一个快捷键，注册与应用全在 Rust 后端完成，低延迟、无 IPC 往返（隐藏时也能触发）。
- 🪄 **捕获与镜像** —— 一键把当前窗口位置存入布局，或镜像某 App 的实时窗口。
- 🧲 **网格吸附编辑器** —— 在可配置网格（2–48 列 × 行）上拖拽/缩放。
- 🍫 **菜单栏模式** —— 从菜单栏运行、无 Dock 图标；关闭按钮收回应用而非退出。
- 🚀 **开机启动** —— 登录自动启动（可直接进菜单栏）。
- 🌗 **浅色 / 深色 / 跟随系统** 主题，原生 **毛玻璃 vibrancy** + 透明标题栏。
- ☁️ **iCloud Drive 同步** + **JSON 导入/导出**，跨机漫游或备份布局。
- ♻️ **内置自动更新**（已签名），通过 GitHub Releases 分发。
- 🔔 **清晰反馈** —— 操作有 toast 提示；窗口无法移动时（如在其它 Space）会明确告知。

## 安装

1. 从 [**Releases**](https://github.com/ArB1t3r/WorkNeat/releases) 下载 `WorkNeat_x.y.z_aarch64.dmg`。
2. 打开 DMG，把 **WorkNeat** 拖进「应用程序」。
3. 当前版本尚未通过 Apple 公证。如果首次启动被拦截，请在「系统设置 → 隐私与安全性」中核对应用，确认信任下载来源后选择「仍要打开」。
4. 按提示授予 **辅助功能** 权限（移动其它 App 窗口所必需）。

需 **macOS 14+**（Apple Silicon）。

**应用内更新** — 从 0.2.1 起，启动时和持续运行期间每 24 小时自动检查 GitHub。保存布局后点击 **Install & Restart** 即可下载、验签、安装并重启。也可以在 **Settings → General → Check for Updates** 手动检查。升级后 macOS 可能要求重新授予辅助功能权限。

## 使用方式

1. 启动时优先打开与当前显示器组合匹配的布局。没有匹配项时，自动读取可见窗口生成草稿。点 **New from desktop** 可从当前桌面再建一套布局。
2. 直接跨屏拖动窗口。横屏左右边缘吸附半屏，四角吸附四分之一，顶部最大化，底部可选三分之一或三分之二。按住 **Option** 自由移动，按 **Esc** 取消拖动。
3. 在 **Arrange** 中选择被遮挡的窗口，点击分区图标调整位置。在 **Apps** 中管理应用层级和启动方式。
4. 命名后点 **Save**。每组显示器可保存多套布局，并分别设置快捷键。点 **Apply** 将布局应用到实际窗口。


## 设置

用 **⌘,** 或侧栏底部的 **Settings** 打开：常规 / 外观 / 菜单栏与启动 / 编辑器（含网格分割）/ 同步与备份（iCloud + 导入导出）/ 关于。

## 从源码构建

UI 使用 **HeroUI Pro**（`@heroui-pro/react`，付费包），构建需要你的 HeroUI Pro token；编译后的 app **运行时不需要** 它。

```sh
export HEROUI_AUTH_TOKEN=你的-heroui-cicd-token
npm install
npm run tauri dev
```

发布构建还需更新签名私钥（已开启自动更新工件）：

```sh
TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/workneat-updater.key)" \
TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" \
npm run tauri build
```

## 发布与自动更新

通过 **GitHub Releases** + Tauri updater 分发更新。推送 `v*` tag 即由 `.github/workflows/release.yml` 自动构建、签名并发布**草稿** Release（DMG、更新工件、`latest.json`）。需先在仓库 Secrets 配置 `HEROUI_AUTH_TOKEN`、`TAURI_SIGNING_PRIVATE_KEY`、`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`，更新版本号和 CHANGELOG.md 后推送对应的版本标签，CI 完成后到 Releases 点 Publish。

## 技术栈

Tauri 2（Rust 后端）· React 19 · HeroUI Pro v3 · Tailwind CSS v4 · Vite。窗口定位走 macOS 辅助功能 (AX) API，并以 AppleScript / System Events 兜底。

## 权限与隐私

需要 **辅助功能** 权限来检查/移动其它 App 窗口，并用 Apple Events 兜底。布局默认保存在本机。检查更新会连接 GitHub，不会发送布局数据。启用 iCloud 后，布局也会保存到你的 iCloud Drive。
