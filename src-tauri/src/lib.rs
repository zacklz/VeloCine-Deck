use serde::Serialize;
use std::ffi::{CStr, CString};
use std::os::raw::{c_char, c_int, c_void};
use std::ptr;
use std::sync::Mutex;
use tauri::{Manager, State};

#[cfg(target_os = "linux")]
use gtk::prelude::*;

// Minimal stable C ABI bindings for libmpv (identical across libmpv.so.1 and libmpv.so.2).
// Avoids libmpv2 crate's strict client API VersionMismatch error on Ubuntu 22.04 (libmpv1).
#[link(name = "mpv")]
extern "C" {
    fn mpv_create() -> *mut c_void;
    fn mpv_initialize(ctx: *mut c_void) -> c_int;
    fn mpv_terminate_destroy(ctx: *mut c_void);
    fn mpv_set_property_string(ctx: *mut c_void, name: *const c_char, data: *const c_char) -> c_int;
    fn mpv_get_property_string(ctx: *mut c_void, name: *const c_char) -> *mut c_char;
    fn mpv_free(data: *mut c_void);
    fn mpv_command(ctx: *mut c_void, args: *const *const c_char) -> c_int;
    fn mpv_error_string(error: c_int) -> *const c_char;
}

pub struct MpvHandle(*mut c_void);
unsafe impl Send for MpvHandle {}

impl Drop for MpvHandle {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                mpv_terminate_destroy(self.0);
            }
            self.0 = ptr::null_mut();
        }
    }
}

fn mpv_err(code: c_int) -> String {
    unsafe {
        let p = mpv_error_string(code);
        if p.is_null() {
            format!("mpv error {code}")
        } else {
            CStr::from_ptr(p).to_string_lossy().into_owned()
        }
    }
}

impl MpvHandle {
    fn new(wid: Option<i64>) -> Result<Self, String> {
        #[cfg(target_os = "linux")]
        unsafe {
            // GTK calls setlocale(LC_ALL, ""), which makes libmpv reject mpv_create() with NULL.
            let c = CString::new("C").unwrap();
            libc::setlocale(libc::LC_NUMERIC, c.as_ptr());
        }
        let ctx = unsafe { mpv_create() };
        if ctx.is_null() {
            return Err("mpv_create() returned null (check LC_NUMERIC=C)".into());
        }
        let handle = Self(ctx);
        // Write diagnostic log under user cache so SteamOS playback issues are immediately inspectable.
        if let Ok(home) = std::env::var("HOME") {
            let log_dir = format!("{home}/.cache/velocine-deck");
            let _ = std::fs::create_dir_all(&log_dir);
            let _ = handle.set_prop("log-file", &format!("{log_dir}/mpv.log"));
            let _ = handle.set_prop("msg-level", "all=info,cplayer=v,vo=v,hwdec=v,ffmpeg=warn");
        }
        // Set safe defaults (including X11 wid when available) BEFORE mpv_initialize
        if let Some(xid) = wid {
            let _ = handle.set_prop("wid", &xid.to_string());
        }
        let vo = std::env::var("VC_MPV_VO").unwrap_or_else(|_| "gpu".into());
        let gpu_ctx = std::env::var("VC_MPV_GPU_CONTEXT").unwrap_or_else(|_| "x11egl,auto".into());
        let _ = handle.set_prop("hwdec", "auto-safe");
        let _ = handle.set_prop("vo", &vo);
        if vo == "gpu" || vo == "gpu-next" {
            let _ = handle.set_prop("gpu-context", &gpu_ctx);
        }
        let _ = handle.set_prop("keep-open", "yes");
        let _ = handle.set_prop("force-window", "no");
        let _ = handle.set_prop("ytdl", "no");
        let rc = unsafe { mpv_initialize(handle.0) };
        if rc < 0 {
            return Err(format!("mpv_initialize failed: {}", mpv_err(rc)));
        }
        Ok(handle)
    }

    fn set_prop(&self, name: &str, value: &str) -> Result<(), String> {
        let cn = CString::new(name).map_err(|e| e.to_string())?;
        let cv = CString::new(value).map_err(|e| e.to_string())?;
        let rc = unsafe { mpv_set_property_string(self.0, cn.as_ptr(), cv.as_ptr()) };
        if rc < 0 {
            Err(format!("set {name}={value}: {}", mpv_err(rc)))
        } else {
            Ok(())
        }
    }

    fn get_prop(&self, name: &str) -> Option<String> {
        let cn = CString::new(name).ok()?;
        let raw = unsafe { mpv_get_property_string(self.0, cn.as_ptr()) };
        if raw.is_null() {
            return None;
        }
        let s = unsafe { CStr::from_ptr(raw).to_string_lossy().into_owned() };
        unsafe { mpv_free(raw as *mut c_void) };
        Some(s)
    }

    fn get_f64(&self, name: &str) -> f64 {
        self.get_prop(name).and_then(|s| s.parse::<f64>().ok()).unwrap_or(0.0)
    }

    fn get_i64(&self, name: &str) -> i64 {
        self.get_prop(name).and_then(|s| s.parse::<i64>().ok()).unwrap_or(0)
    }

    fn get_bool(&self, name: &str) -> bool {
        matches!(self.get_prop(name).as_deref(), Some("yes") | Some("true") | Some("1"))
    }

    fn command(&self, args: &[&str]) -> Result<(), String> {
        let cstrings: Vec<CString> = args
            .iter()
            .map(|a| CString::new(*a).map_err(|e| e.to_string()))
            .collect::<Result<_, _>>()?;
        let mut ptrs: Vec<*const c_char> = cstrings.iter().map(|s| s.as_ptr()).collect();
        ptrs.push(ptr::null());
        let rc = unsafe { mpv_command(self.0, ptrs.as_ptr()) };
        if rc < 0 {
            Err(mpv_err(rc))
        } else {
            Ok(())
        }
    }
}

pub struct MpvState {
    pub mpv: Mutex<Option<MpvHandle>>,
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
    loop {
        let hid = g_signal_handler_find(
            ptr as *mut libc::c_void,
            G_SIGNAL_MATCH_ID,
            sig_id,
            0,
            ptr::null_mut(),
            ptr::null_mut(),
            ptr::null_mut(),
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

    gtk_win.set_app_paintable(true);
    if let Some(screen) = gtk::prelude::GtkWindowExt::screen(&gtk_win) {
        if let Some(visual) = screen.rgba_visual() {
            gtk_win.set_visual(Some(&visual));
        }
    }

    let mpv_area = gtk::DrawingArea::new();
    mpv_area.set_hexpand(true);
    mpv_area.set_vexpand(true);
    mpv_area.set_can_focus(false);
    // Let libmpv own the X11 child window directly; do NOT paint opaque black in connect_draw.
    mpv_area.set_app_paintable(true);
    mpv_area.show();

    let children = vbox.children();
    for child in &children {
        disconnect_resize_handlers_recursive(child);
    }

    let overlay = gtk::Overlay::new();
    overlay.set_hexpand(true);
    overlay.set_vexpand(true);
    overlay.set_app_paintable(true);
    overlay.add(&mpv_area);

    for child in children {
        vbox.remove(&child);
        child.set_app_paintable(true);
        if let Some(vis) = child.screen().and_then(|s| s.rgba_visual()) {
            child.set_visual(Some(&vis));
        }
        overlay.add_overlay(&child);
        overlay.set_overlay_pass_through(&child, false);
    }

    vbox.set_app_paintable(true);
    let css = gtk::CssProvider::new();
    let _ = css.load_from_data(b"window, overlay, box { background-color: transparent; background-image: none; }");
    if let Some(screen) = gtk::prelude::GtkWindowExt::screen(&gtk_win) {
        gtk::StyleContext::add_provider_for_screen(
            &screen,
            &css,
            gtk::STYLE_PROVIDER_PRIORITY_APPLICATION,
        );
    }

    let state = app.state::<MpvState>();
    let app_handle = app.handle().clone();
    mpv_area.connect_realize(move |w| {
        if let Some(xid) = unsafe { get_gtk_window_xid(w.upcast_ref::<gtk::Widget>()) } {
            let st = app_handle.state::<MpvState>();
            if let Ok(mut wid_guard) = st.wid.lock() {
                *wid_guard = Some(xid);
            }
            if let Ok(mpv_guard) = st.mpv.lock() {
                if let Some(mpv) = mpv_guard.as_ref() {
                    let _ = mpv.set_prop("wid", &xid.to_string());
                }
            };
        }
    });

    vbox.pack_start(&overlay, true, true, 0);
    overlay.show_all();

    // Ensure WebView itself uses transparent RGBA background so libmpv shows through underneath
    let _ = webview_window.with_webview(|wv| {
        #[cfg(target_os = "linux")]
        {
            use webkit2gtk::WebViewExt;
            let view = wv.inner();
            view.set_app_paintable(true);
            if let Some(vis) = view.screen().and_then(|s| s.rgba_visual()) {
                view.set_visual(Some(&vis));
            }
            let transparent = gdk::RGBA::new(0.0, 0.0, 0.0, 0.0);
            view.set_background_color(&transparent);
            view.set_can_focus(true);
            view.grab_focus();
        }
    });
    gtk_win.present();

    let mpv_area_clone = mpv_area.clone();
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
    let wid = state.wid.lock().ok().and_then(|g| *g);
    let mpv = MpvHandle::new(wid)?;
    *guard = Some(mpv);
    Ok(())
}

#[tauri::command]
fn mpv_load(state: State<MpvState>, url: String, start_sec: Option<f64>) -> Result<(), String> {
    ensure_mpv(&state)?;
    let guard = state.mpv.lock().map_err(|e| e.to_string())?;
    let mpv = guard.as_ref().ok_or("mpv not initialized")?;

    if let Ok(wid_guard) = state.wid.lock() {
        if let Some(xid) = *wid_guard {
            let _ = mpv.set_prop("wid", &xid.to_string());
        }
    }

    // Always explicitly reset `start` so previous resume positions never leak into the next item
    match start_sec {
        Some(sec) if sec > 1.0 && sec.is_finite() => {
            let _ = mpv.set_prop("start", &format!("{sec:.2}"));
        }
        _ => {
            let _ = mpv.set_prop("start", "none");
        }
    }

    let _ = mpv.set_prop("pause", "no");
    mpv.command(&["loadfile", &url, "replace"])
        .map_err(|e| format!("loadfile failed: {e}"))?;
    Ok(())
}

#[tauri::command]
fn mpv_set_paused(state: State<MpvState>, paused: bool) -> Result<(), String> {
    let guard = state.mpv.lock().map_err(|e| e.to_string())?;
    if let Some(mpv) = guard.as_ref() {
        mpv.set_prop("pause", if paused { "yes" } else { "no" })?;
    }
    Ok(())
}

#[tauri::command]
fn mpv_seek(state: State<MpvState>, seconds: f64, absolute: bool) -> Result<(), String> {
    let guard = state.mpv.lock().map_err(|e| e.to_string())?;
    if let Some(mpv) = guard.as_ref() {
        let mode = if absolute { "absolute" } else { "relative" };
        mpv.command(&["seek", &format!("{seconds:.2}"), mode])?;
    }
    Ok(())
}

#[tauri::command]
fn mpv_set_volume(state: State<MpvState>, volume: f64) -> Result<(), String> {
    let guard = state.mpv.lock().map_err(|e| e.to_string())?;
    if let Some(mpv) = guard.as_ref() {
        let clamped = volume.clamp(0.0, 150.0);
        mpv.set_prop("volume", &format!("{clamped:.1}"))?;
    }
    Ok(())
}

#[tauri::command]
fn mpv_set_brightness(state: State<MpvState>, brightness: f64) -> Result<(), String> {
    let guard = state.mpv.lock().map_err(|e| e.to_string())?;
    if let Some(mpv) = guard.as_ref() {
        let mpv_val = ((brightness.clamp(0.2, 1.0) - 1.0) * 75.0).round() as i64;
        mpv.set_prop("brightness", &mpv_val.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn mpv_set_speed(state: State<MpvState>, speed: f64) -> Result<(), String> {
    let guard = state.mpv.lock().map_err(|e| e.to_string())?;
    if let Some(mpv) = guard.as_ref() {
        let clamped = speed.clamp(0.25, 4.0);
        mpv.set_prop("speed", &format!("{clamped:.2}"))?;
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
            Some(tid) => mpv.set_prop(prop, &tid.to_string())?,
            None => mpv.set_prop(prop, "no")?,
        }
    }
    Ok(())
}

#[tauri::command]
fn mpv_set_sub_delay(state: State<MpvState>, delay_sec: f64) -> Result<(), String> {
    let guard = state.mpv.lock().map_err(|e| e.to_string())?;
    if let Some(mpv) = guard.as_ref() {
        mpv.set_prop("sub-delay", &format!("{delay_sec:.2}"))?;
    }
    Ok(())
}

#[tauri::command]
fn mpv_stop(state: State<MpvState>) -> Result<(), String> {
    let guard = state.mpv.lock().map_err(|e| e.to_string())?;
    if let Some(mpv) = guard.as_ref() {
        let _ = mpv.set_prop("start", "none");
        let _ = mpv.command(&["stop"]);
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
        hwdec_current: mpv.get_prop("hwdec-current").unwrap_or_default(),
        video_codec: mpv.get_prop("video-codec").unwrap_or_default(),
        width: mpv.get_i64("video-params/w"),
        height: mpv.get_i64("video-params/h"),
        fps: mpv.get_f64("estimated-vf-fps"),
        bitrate: mpv.get_f64("video-bitrate"),
        position_sec: mpv.get_f64("time-pos"),
        duration_sec: mpv.get_f64("duration"),
        paused: mpv.get_bool("pause"),
        eof_reached: mpv.get_bool("eof-reached"),
        volume: mpv.get_f64("volume"),
        speed: mpv.get_f64("speed"),
        path: mpv.get_prop("path").unwrap_or_default(),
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
