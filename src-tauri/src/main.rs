#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(target_os = "linux")]
    {
        // libmpv strictly requires LC_NUMERIC=C; GTK init otherwise sets user locale and mpv_create() returns NULL.
        std::env::set_var("LC_NUMERIC", "C");

        // Steam Game Mode may launch without DISPLAY set; fall back to :0 so GTK/X11 connects.
        let has_display = std::env::var("DISPLAY")
            .map(|v| !v.trim().is_empty())
            .unwrap_or(false);
        if !has_display {
            std::env::set_var("DISPLAY", ":0");
        }

        // Prefer X11/XWayland backend so libmpv can cleanly embed via X11 wid
        // underneath the transparent WebKitGTK overlay on SteamOS / Gamescope.
        if std::env::var_os("GDK_BACKEND").is_none() {
            std::env::set_var("GDK_BACKEND", "x11");
        }

        // Ensure XDG_RUNTIME_DIR is set when launched from minimal Steam/SSH environments.
        let has_runtime = std::env::var("XDG_RUNTIME_DIR")
            .map(|v| !v.trim().is_empty())
            .unwrap_or(false);
        if !has_runtime {
            let uid = unsafe { libc::getuid() };
            std::env::set_var("XDG_RUNTIME_DIR", format!("/run/user/{uid}"));
        }

        // Allow overriding WebKitGTK DMA-BUF renderer via env; SteamOS/Gamescope needs DMA-BUF enabled (0)
        // so transparent WebView alpha cleanly punches through to the embedded libmpv X11 surface.
        if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
            std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "0");
        }

        // Point bundled libva inside the AppImage to SteamOS/Arch system DRI drivers for AMD/Intel VA-API hwdec.
        if std::env::var_os("LIBVA_DRIVERS_PATH").is_none() && std::path::Path::new("/usr/lib/dri").is_dir() {
            std::env::set_var("LIBVA_DRIVERS_PATH", "/usr/lib/dri");
        }
    }
    velocine_deck_lib::run()
}
