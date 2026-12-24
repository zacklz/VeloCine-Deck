<p align="center">
  <img src="./assets/icons/velocine-wordmark.png" width="320" alt="VeloCine Deck" />
</p>

<p align="center">
  <a href="./README.md">简体中文</a> | <strong>English</strong>
</p>

<p align="center">
  A standalone Emby client for Steam Deck and SteamOS / Linux handhelds. Connects directly to Emby, built for gamepad control, powered by libmpv.
</p>

---

## Features

- **Direct Emby**: Enter your server URL and login—no companion backend needed. Optional danmaku API (`danmu_api` / Dandanplay v2).
- **Gamepad-first**: Shows focus outlines and bottom key hints when using a controller; hides them automatically on mouse or touch.
- **Hardware decoding**: Built with Tauri v2 + `libmpv`, shipped as a single `.AppImage` ready for Steam Game Mode.
- **Playback extras**: Danmaku, subtitles, intro/credits skip, progress sync, speed control, and software brightness.

### Controls (Xbox / SteamOS)

| Mode | Buttons |
|---|---|
| **Browse** | D-pad / Left stick move · Right stick scroll · `A` open · `B` back · `LB/RB` carousel / season / page · `X` favorite / sort · `Y` search · `Menu` settings |
| **Player** | `A` play/pause · `B` exit (tap confirm / hold exit) · `←/→` ±10s · `LB/RB` ±30s · `↑/↓` volume · `LT/RT` speed · `X` danmaku · `Y` skip intro / next / subs · `View` audio |

---

## Install

1. Download the latest `.AppImage` from [Releases](https://github.com/zacklz/VeloCine-Deck/releases).
2. Make it executable (file properties → Allow executing, or `chmod +x VeloCine-Deck*.AppImage`).
3. In Steam, choose **Add a Game → Add a Non-Steam Game** and pick the file.
4. Set controller layout to **`Gamepad with Joystick Trackpad`**.
5. Launch from Game Mode.

> If you hit a black screen under certain drivers or Gamescope, add this Steam launch option:
> `WEBKIT_DISABLE_DMABUF_RENDERER=1 %command%`

---

## Development

```bash
cd web
npm install
npm run dev
```

Typecheck and build:

```bash
npm --prefix web run typecheck
npm --prefix web run build
```

---

## License

[MIT](./LICENSE)
