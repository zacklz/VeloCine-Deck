use libmpv2::Mpv;
use serde::Serialize;
use std::sync::Mutex;
use tauri::{Manager, State};

#[cfg(target_os = "linux")]
use gtk::prelude::*;

pub struct MpvState {
    pub mpv: Mutex<Option<Mpv>>,
    pub wid: Mutex<Option<i64>>,
}

#[derive(Serialize)]
pub struct MpvStats {
    pub hwdec_current: String,
    pub video_codec: String,
    pub width: i64,
    pub height: i64,
    pub fps: f64,
    pub bitrate: f64,
    pub position_sec: f64,
    pub duration_sec: f64,
    pub paused: bool,
    pub eof_reached: bool,
    pub volume: f64,
    pub speed: f64,
    pub path: String,
    pub embedded: bool,
}

#[cfg(target_os = "linux")]
unsafe fn get_gtk_window_xid(window: &gtk::Widget) -> Option<i64> {
    extern "C" {
        fn gdk_x11_window_get_xid(window: *mut libc::c_void) -> libc::c_ulong;
    }
    let gdk_win = window.window()?;
    let ptr: *mut gdk::ffi::GdkWindow = gdk::glib::translate::ToGlibPtr::to_glib_none(&gdk_win).0;
    if ptr.is_null() {
        return None;
    }
    let xid = gdk_x11_window_get_xid(ptr as *mut libc::c_void);
    if xid > 0 {
        Some(xid as i64)
    } else {
        None
    }
}

#[cfg(target_os = "linux")]
unsafe fn disconnect_widget_signal(widget: &gtk::Widget, signal_name: &str) {
    use std::ffi::CString;
    extern "C" {
        fn g_signal_lookup(name: *const libc::c_char, itype: libc::c_ulong) -> libc::c_uint;
        fn g_signal_handler_find(
            instance: *mut libc::c_void,
            mask: libc::c_uint,
            signal_id: libc::c_uint,
            detail: libc::c_uint,
            closure: *mut libc::c_void,
            func: *mut libc::c_void,
            data: *mut libc::c_void,
        ) -> libc::c_ulong;
        fn g_signal_handler_disconnect(instance: *mut libc::c_void, handler_id: libc::c_ulong);
        fn gtk_widget_get_type() -> libc::c_ulong;
    }
    const G_SIGNAL_MATCH_ID: libc::c_uint = 1;
    let Ok(c_name) = CString::new(signal_name) else {
        return;
    };
    let sig_id = g_signal_lookup(c_name.as_ptr(), gtk_widget_get_type());
    if sig_id == 0 {
        return;
    }
    let ptr: *mut gtk::ffi::GtkWidget =
        gdk::glib::translate::ToGlibPtr::to_glib_none(widget).0;
    if ptr.is_null() {
        return;
    }
    // Disconnect handlers attached by tauri-runtime-wry::undecorated_resizing,
    // which panic when WebView is reparented under gtk::Overlay.
    // WebKitGTK's own class virtual method still delivers all clicks/input normally.
    loop {
        let hid = g_signal_handler_find(
            ptr as *mut libc::c_void,
            G_SIGNAL_MATCH_ID,
            sig_id,
            0,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        );
        if hid == 0 {
            break;
        }
        g_signal_handler_disconnect(ptr as *mut libc::c_void, hid);
    }
}

#[cfg(target_os = "linux")]
fn disconnect_resize_handlers_recursive(widget: &gtk::Widget) {
    unsafe {
        disconnect_widget_signal(widget, "button-press-event");
    }
    if let Some(container) = widget.downcast_ref::<gtk::Container>() {
        for child in container.children() {
            disconnect_resize_handlers_recursive(&child);
        }
    }
}

#[cfg(target_os = "linux")]
fn setup_embedded_mpv_surface(app: &tauri::App) {
    let Some(webview_window) = app.get_webview_window("main") else {
        return;
    };
    let Ok(gtk_win) = webview_window.gtk_window() else {
        return;
    };
    let Ok(vbox) = webview_window.default_vbox() else {
        return;
    };

    // Hide default background so the mpv surface underneath is visible through transparent WebView
    gtk_win.set_app_paintable(true);
    if let Some(screen) = gtk::prelude::GtkWindowExt::screen(&gtk_win) {
        if let Some(visual) = screen.rgba_visual() {
            gtk_win.set_visual(Some(&visual));
        }
    }

    // Create a dedicated DrawingArea placed behind the WebView inside a gtk::Overlay
    let mpv_area = gtk::DrawingArea::new();
    mpv_area.set_hexpand(true);
    mpv_area.set_vexpand(true);
    mpv_area.set_can_focus(false);
    mpv_area.show();

    let children = vbox.children();
    for child in &children {
        disconnect_resize_handlers_recursive(child);
    }

    let overlay = gtk::Overlay::new();
    overlay.set_hexpand(true);
    overlay.set_vexpand(true);
    overlay.add(&mpv_area);

    for child in children {
        vbox.remove(&child);
        overlay.add_overlay(&child);
        overlay.set_overlay_pass_through(&child, false);
    }

    vbox.pack_start(&overlay, true, true, 0);
    overlay.show_all();

    let state = app.state::<MpvState>();
    let mpv_area_clone = mpv_area.clone();
    let wid_arc = std::sync::Arc::new(Mutex::new(None::<i64>));
    let _ = wid_arc;

    // Ensure WebView itself uses transparent RGBA background so libmpv shows through underneath
    let _ = webview_window.with_webview(|wv| {
        #[cfg(target_os = "linux")]
        {
            use webkit2gtk::WebViewExt;
            let view = wv.inner();
            let transparent = gdk::RGBA::new(0.0, 0.0, 0.0, 0.0);
            view.set_background_color(&transparent);
        }
    });

    // Capture X11 window ID once realized (and immediately if already realized)
    let app_handle = app.handle().clone();
    mpv_area.connect_realize(move |w| {
        if let Some(xid) = unsafe { get_gtk_window_xid(w.upcast_ref::<gtk::Widget>()) } {
            let st = app_handle.state::<MpvState>();
            if let Ok(mut wid_guard) = st.wid.lock() {
                *wid_guard = Some(xid);
            }
            if let Ok(mpv_guard) = st.mpv.lock() {
                if let Some(mpv) = mpv_guard.as_ref() {
                    let _ = mpv.set_property("wid", xid);
                }
            };
        }
    });

    if mpv_area_clone.is_realized() {
        if let Some(xid) = unsafe { get_gtk_window_xid(mpv_area_clone.upcast_ref::<gtk::Widget>()) }
        {
            if let Ok(mut wid_guard) = state.wid.lock() {
                *wid_guard = Some(xid);
            }
        }
    }
}

fn ensure_mpv(state: &State<MpvState>) -> Result<(), String> {
    let mut guard = state.mpv.lock().map_err(|e| e.to_string())?;
    if guard.is_some() {
        return Ok(());
    }
    let mpv = Mpv::new().map_err(|e| format!("Failed to initialize libmpv: {e}"))?;
    let _ = mpv.set_property("hwdec", "auto-safe");
    let _ = mpv.set_property("vo", "gpu");
    let _ = mpv.set_property("gpu-context", "auto");
    let _ = mpv.set_property("keep-open", "yes");
    let _ = mpv.set_property("force-window", "no");
    let _ = mpv.set_property("ytdl", false);
    if let Ok(wid_guard) = state.wid.lock() {
        if let Some(xid) = *wid_guard {
            let _ = mpv.set_property("wid", xid);
        }
    }
    *guard = Some(mpv);
    Ok(())
}

#[tauri::command]
fn mpv_load(state: State<MpvState>, url: String, start_sec: Option<f64>) -> Result<(), String> {
    ensure_mpv(&state)?;
    let guard = state.mpv.lock().map_err(|e| e.to_string())?;
    let mpv = guard.as_ref().ok_or("mpv not initialized")?;

    // Re-apply wid if it became available after mpv init
    if let Ok(wid_guard) = state.wid.lock() {
        if let Some(xid) = *wid_guard {
            let _ = mpv.set_property("wid", xid);
        }
    }

    // Always explicitly reset `start` so previous resume positions never leak into the next item
    match start_sec {
        Some(sec) if sec > 1.0 && sec.is_finite() => {
            let _ = mpv.set_property("start", format!("{sec:.2}"));
        }
        _ => {
            let _ = mpv.set_property("start", "none");
        }
    }

    let _ = mpv.set_property("pause", false);
    mpv.command("loadfile", &[&url, "replace"])
        .map_err(|e| format!("loadfile failed: {e}"))?;
    Ok(())
}

#[tauri::command]
fn mpv_set_paused(state: State<MpvState>, paused: bool) -> Result<(), String> {
    let guard = state.mpv.lock().map_err(|e| e.to_string())?;
    if let Some(mpv) = guard.as_ref() {
        mpv.set_property("pause", paused)
            .map_err(|e| format!("set pause failed: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn mpv_seek(state: State<MpvState>, seconds: f64, absolute: bool) -> Result<(), String> {
    let guard = state.mpv.lock().map_err(|e| e.to_string())?;
    if let Some(mpv) = guard.as_ref() {
        let mode = if absolute { "absolute" } else { "relative" };
        mpv.command("seek", &[&format!("{seconds:.2}"), mode])
            .map_err(|e| format!("seek failed: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn mpv_set_volume(state: State<MpvState>, volume: f64) -> Result<(), String> {
    let guard = state.mpv.lock().map_err(|e| e.to_string())?;
    if let Some(mpv) = guard.as_ref() {
        let clamped = volume.clamp(0.0, 150.0);
        mpv.set_property("volume", clamped)
            .map_err(|e| format!("set volume failed: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn mpv_set_brightness(state: State<MpvState>, brightness: f64) -> Result<(), String> {
    let guard = state.mpv.lock().map_err(|e| e.to_string())?;
    if let Some(mpv) = guard.as_ref() {
        // Map frontend [0.2, 1.0] to mpv brightness [-60, 0]
        let mpv_val = ((brightness.clamp(0.2, 1.0) - 1.0) * 75.0).round() as i64;
        mpv.set_property("brightness", mpv_val)
            .map_err(|e| format!("set brightness failed: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn mpv_set_speed(state: State<MpvState>, speed: f64) -> Result<(), String> {
    let guard = state.mpv.lock().map_err(|e| e.to_string())?;
    if let Some(mpv) = guard.as_ref() {
        mpv.set_property("speed", speed.clamp(0.25, 4.0))
            .map_err(|e| format!("set speed failed: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn mpv_set_track(state: State<MpvState>, kind: String, id: Option<i64>) -> Result<(), String> {
    let guard = state.mpv.lock().map_err(|e| e.to_string())?;
    if let Some(mpv) = guard.as_ref() {
        let prop = match kind.as_str() {
            "audio" => "aid",
            "sub" => "sid",
            _ => return Err(format!("Unsupported track kind: {kind}")),
        };
        match id {
            Some(tid) => mpv.set_property(prop, tid).map_err(|e| e.to_string())?,
            None => mpv.set_property(prop, "no").map_err(|e| e.to_string())?,
        }
    }
    Ok(())
}

#[tauri::command]
fn mpv_set_sub_delay(state: State<MpvState>, delay_sec: f64) -> Result<(), String> {
    let guard = state.mpv.lock().map_err(|e| e.to_string())?;
    if let Some(mpv) = guard.as_ref() {
        mpv.set_property("sub-delay", delay_sec)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn mpv_stop(state: State<MpvState>) -> Result<(), String> {
    let guard = state.mpv.lock().map_err(|e| e.to_string())?;
    if let Some(mpv) = guard.as_ref() {
        let _ = mpv.set_property("start", "none");
        let _ = mpv.command("stop", &[]);
    }
    Ok(())
}

#[tauri::command]
fn mpv_get_stats(state: State<MpvState>) -> Result<Option<MpvStats>, String> {
    let guard = state.mpv.lock().map_err(|e| e.to_string())?;
    let Some(mpv) = guard.as_ref() else {
        return Ok(None);
    };
    let embedded = state.wid.lock().ok().and_then(|g| *g).is_some();
    Ok(Some(MpvStats {
        hwdec_current: mpv.get_property::<String>("hwdec-current").unwrap_or_default(),
        video_codec: mpv.get_property::<String>("video-codec").unwrap_or_default(),
        width: mpv.get_property::<i64>("video-params/w").unwrap_or(0),
        height: mpv.get_property::<i64>("video-params/h").unwrap_or(0),
        fps: mpv.get_property::<f64>("estimated-vf-fps").unwrap_or(0.0),
        bitrate: mpv.get_property::<f64>("video-bitrate").unwrap_or(0.0),
        position_sec: mpv.get_property::<f64>("time-pos").unwrap_or(0.0),
        duration_sec: mpv.get_property::<f64>("duration").unwrap_or(0.0),
        paused: mpv.get_property::<bool>("pause").unwrap_or(false),
        eof_reached: mpv.get_property::<bool>("eof-reached").unwrap_or(false),
        volume: mpv.get_property::<f64>("volume").unwrap_or(100.0),
        speed: mpv.get_property::<f64>("speed").unwrap_or(1.0),
        path: mpv.get_property::<String>("path").unwrap_or_default(),
        embedded,
    }))
}

#[tauri::command]
fn open_steam_keyboard() -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        let _ = std::process::Command::new("xdg-open")
            .arg("steam://open/keyboard")
            .spawn();
    }
    Ok(())
}

#[tauri::command]
fn close_steam_keyboard() -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        let _ = std::process::Command::new("xdg-open")
            .arg("steam://close/keyboard")
            .spawn();
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(MpvState {
            mpv: Mutex::new(None),
            wid: Mutex::new(None),
        })
        .setup(|app| {
            #[cfg(target_os = "linux")]
            setup_embedded_mpv_surface(app);
            let _ = app;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            mpv_load,
            mpv_set_paused,
            mpv_seek,
            mpv_set_volume,
            mpv_set_brightness,
            mpv_set_speed,
            mpv_set_track,
            mpv_set_sub_delay,
            mpv_stop,
            mpv_get_stats,
            open_steam_keyboard,
            close_steam_keyboard
        ])
        .run(tauri::generate_context!())
        .expect("error while running VeloCine Deck");
}
