<p align="center">
  <img src="./assets/icons/velocine-wordmark.png" width="320" alt="VeloCine Deck" />
</p>

<p align="center">
  <strong>简体中文</strong> | <a href="./README_EN.md">English</a>
</p>

<p align="center">
  给 Steam Deck 及 SteamOS / Linux 掌机用的独立 Emby 客户端。直连 Emby，全程手柄操作，内置 libmpv 硬解。
</p>

---

## 功能

- **直连 Emby**：填服务器地址和账号就能用；可选填弹幕接口（兼容 `danmu_api` / 弹弹play v2）。
- **手柄操作**：接手柄自动显示焦点框和底部按键提示，切回鼠标或触屏自动隐藏。
- **硬解播放**：基于 Tauri v2 + `libmpv`，打成单个 `.AppImage`，放进 Steam 游戏模式就能播。
- **完整观影功能**：弹幕、字幕、跳过片头片尾、进度同步、倍速、软件亮度调节。

### 常用键位（Xbox / SteamOS）

| 场景 | 按键 |
|---|---|
| **浏览** | 十字键 / 左摇杆选片 · 右摇杆滚动 · `A` 确认 · `B` 返回 · `LB/RB` 切轮播/季/翻页 · `X` 收藏/排序 · `Y` 搜索 · `Menu` 设置 |
| **播放** | `A` 播停 · `B` 退出（短按确认 / 长按直退） · `←/→` ±10s · `LB/RB` ±30s · `↑/↓` 音量 · `LT/RT` 倍速 · `X` 弹幕 · `Y` 跳片头/下一集/字幕 · `View` 音轨 |

---

## 安装

### 方式一：AppImage（GitHub Releases）

1. 从 [Releases](https://github.com/zacklz/VeloCine-Deck/releases) 下载最新 `.AppImage`。
2. 桌面模式下赋予执行权限（右键属性勾选「允许作为程序执行」，或运行 `chmod +x VeloCine-Deck*.AppImage`）。
3. 在 Steam 左下角「添加游戏 → 添加非 Steam 游戏」选中该文件。
4. 控制器模板选 **`Gamepad`**（标准手柄模板；无触控板掌机推荐此项，如需模拟鼠标可改为摇杆鼠标模板）。
5. 切回游戏模式启动。

### 方式二：Flatpak（SteamOS Discover / 本地包）

也可从 [Releases](https://github.com/zacklz/VeloCine-Deck/releases) 下载 `VeloCine-Deck.flatpak` 在 SteamOS 桌面模式一键安装（或在 Flathub 审核通过后直接通过 Discover 商店搜索安装）：

```bash
flatpak install --user VeloCine-Deck.flatpak
flatpak run io.github.zacklz.VeloCine-Deck
```

> 若部分驱动或 Gamescope 下黑屏，可在 Steam 启动选项里加：
> `WEBKIT_DISABLE_DMABUF_RENDERER=1 %command%`

### SteamOS 启动与调试说明

- **官方启动包装脚本**：仓库提供 [scripts/velocine-deck-launch.sh](scripts/velocine-deck-launch.sh)，自动补齐 `DISPLAY=:0`、`GDK_BACKEND=x11`、`XDG_RUNTIME_DIR=/run/user/<uid>` 与 `WEBKIT_DISABLE_DMABUF_RENDERER=1`（`v0.1.3` 起应用自身也已内置相同回退逻辑）。
- **非 Steam 快捷方式拉起**：请使用完整的 64 位 ID：
  ```bash
  steam "steam://rungameid/<64位ID>"
  ```
  （不要使用 `steam.sh -applaunch <32位ID>`，非 Steam 快捷方式无法识别。）
- **SSH 下常驻调试启动**：请使用 `systemd-run --user --scope`（不要用 `nohup ... &`，否则会随 SSH 会话退出）：
  ```bash
  systemd-run --user --scope env DISPLAY=:0 GDK_BACKEND=x11 WEBKIT_DISABLE_DMABUF_RENDERER=1 ~/Applications/VeloCine-Deck.AppImage
  ```
- **非致命提示**：启动日志中的常规 GTK 警告不影响窗口创建与运行。

### 自定义 Steam 游戏模式封面（`assets/steam/`）

仓库内已附带全套 Steam 游戏模式美术素材，可在桌面模式右键「非 Steam 游戏」→ 管理 → 设置自定义图：
- **竖版封面**（600×900）：`assets/steam/poster.png`
- **横版海报**（920×430）：`assets/steam/grid-wide.png`
- **详情页背景**（1920×620）：`assets/steam/hero.png`
- **透明字标 Logo**：`assets/steam/logo.png`

---

## 开发

```bash
cd web
npm install
npm run dev
```

检查与构建：

```bash
npm --prefix web run typecheck
npm --prefix web run build
```

---

## License

[MIT](./LICENSE)
