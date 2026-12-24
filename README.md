<p align="center">
  <img src="./assets/icons/velocine-icon-rounded.png" width="96" height="96" alt="VeloCine Deck Logo" />
</p>

<h1 align="center">VeloCine Deck</h1>

<p align="center">
  专为 <strong>SteamOS / Linux 掌机</strong>（ROG Ally、Steam Deck）与 <strong>XREAL 等 XR 眼镜</strong>打造的独立 Emby 客户端。<br />
  直连 Emby 服务器（可选填弹幕 API），全程手柄盲操，底层基于 <strong>Tauri v2 + libmpv</strong>。
</p>

---

## 核心特性

- **直连 Emby，零服务端依赖**：填写 Emby 服务器地址和账号即可使用，可选填兼容 `danmu_api` / 弹弹play v2 的弹幕接口。
- **完整 16 键手柄盲操（Xbox / SteamOS 布局）**：
  - 浏览态：十字键/左摇杆 2D 空间焦点导航、右摇杆平滑滚动、`A` 确认/播放、`B` 逐层返回、`LB/RB` 切轮播/翻页/切季、`X` 收藏/排序/刷新、`Y` 搜索、`Menu` 设置、`View` 自检/回首页、`L3` 置顶、`R3` 刷新。
  - 纯净观影态：`A` 播停、`B` 短按二次确认退出/长按直接退、十字键 `±10s` / 音量 `±5%`、`LB/RB` `±30s`、左摇杆飞梭预览进度、右摇杆画面软件亮度（`20%–100%`）、`LT/RT` 短按升降倍速/长按 `RT` 临时加速/长按 `LT` 复位 `1.0x`、`X` 弹幕开关/长按抽屉、`Y` 智能主动作（跳过片头/撤销/下一集/选集或字幕）、`View` 音轨/长按诊断、`Menu` 呼出 HUD、`L3` 静音、`R3` 诊断浮窗。
  - 抽屉 Focus Trap：`LB/RB` 直接在可用抽屉间左右切换，十字键 `←/→` 微调滑块数值。
- **双态自动切换**：检测到手柄自动亮起高对比焦点框与底部键位提示栏；鼠标或触屏操作自动隐藏。
- **SteamOS 硬件解码架构**：`src-tauri/` 集成 `libmpv`（默认 `hwdec=auto-safe` / `vo=gpu-next`），通过 Ubuntu 22.04 CI 打包为独立 `.AppImage`。

---

## SteamOS 安装与使用（GitHub Releases）

1. 从 [Releases](https://github.com/ZACKLZ/VeloCine-Deck/releases) 下载最新 `.AppImage` 文件。
2. 在 SteamOS 桌面模式右键文件 → 属性 → 权限 → 勾选「允许作为程序执行」（或终端执行 `chmod +x VeloCine-Deck*.AppImage`）。
3. 打开 Steam → 左下角「添加游戏」→「添加非 Steam 游戏」→ 选中该 `.AppImage`。
4. 控制器模板推荐选择 **`Gamepad with Joystick Trackpad`**。
5. 切回游戏模式启动即可全程手柄观影。

> 若在部分驱动/Gamescope 组合下出现 WebView 黑屏，可在 Steam 启动选项中加入：
> `WEBKIT_DISABLE_DMABUF_RENDERER=1 %command%`

---

## 本地开发

```bash
cd web
npm install
npm run dev
```

类型检查与前端构建：

```bash
npm --prefix web run typecheck
npm --prefix web run build
```

## License

[MIT](./LICENSE)
