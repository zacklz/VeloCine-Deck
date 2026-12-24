#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(target_os = "linux")]
    {
        // Prefer X11/XWayland backend so libmpv can cleanly embed via X11 wid
        // underneath the transparent WebKitGTK overlay on SteamOS / Gamescope.
        if std::env::var_os("GDK_BACKEND").is_none() && std::env::var_os("DISPLAY").is_some() {
            std::env::set_var("GDK_BACKEND", "x11");
        }
    }
    velocine_deck_lib::run()
}
