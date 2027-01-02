use serde::Serialize;
use std::cell::RefCell;
use std::ffi::{CStr, CString};
use std::os::raw::{c_char, c_int, c_uint, c_void};
use std::ptr;
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{Manager, State};

#[cfg(target_os = "linux")]
use gtk::prelude::*;

// Minimal stable C ABI bindings for libmpv + render_gl (identical across libmpv.so.1 and libmpv.so.2).
// Uses vo=libmpv + mpv_render_context into GtkGLArea so GTK3 itself composites video underneath
// the transparent WebKitGTK HUD/danmu overlay (works on X11, XWayland, Wayland, and Gamescope).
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

    fn mpv_render_context_create(
        res: *mut *mut c_void,
        mpv: *mut c_void,
        params: *mut MpvRenderParam,
    ) -> c_int;
    fn mpv_render_context_set_update_callback(
        ctx: *mut c_void,
        callback: Option<unsafe extern "C" fn(*mut c_void)>,
        callback_ctx: *mut c_void,
    );
    fn mpv_render_context_update(ctx: *mut c_void) -> u64;
    fn mpv_render_context_render(ctx: *mut c_void, params: *mut MpvRenderParam) -> c_int;
    fn mpv_render_context_report_swap(ctx: *mut c_void);
    fn mpv_render_context_free(ctx: *mut c_void);
}

#[repr(C)]
struct MpvRenderParam {
    param_type: c_int,
    data: *mut c_void,
}

#[repr(C)]
struct MpvOpenGLInitParams {
    get_proc_address: unsafe extern "C" fn(*mut c_void, *const c_char) -> *mut c_void,
    get_proc_address_ctx: *mut c_void,
    extra_exts: *const c_char,
}

#[repr(C)]
struct MpvOpenGLFbo {
    fbo: c_int,
    w: c_int,
    h: c_int,
    internal_format: c_int,
}

const MPV_RENDER_PARAM_INVALID: c_int = 0;
const MPV_RENDER_PARAM_API_TYPE: c_int = 1;
const MPV_RENDER_PARAM_OPENGL_INIT_PARAMS: c_int = 2;
const MPV_RENDER_PARAM_OPENGL_FBO: c_int = 3;
const MPV_RENDER_PARAM_FLIP_Y: c_int = 4;
const MPV_RENDER_PARAM_BLOCK_FOR_TARGET_TIME: c_int = 12;

static NEED_RENDER: AtomicBool = AtomicBool::new(false);
static RENDER_CTX_READY: AtomicBool = AtomicBool::new(false);

unsafe extern "C" fn on_mpv_render_update(_ctx: *mut c_void) {
    NEED_RENDER.store(true, Ordering::Release);
}

#[cfg(target_os = "linux")]
unsafe extern "C" fn gl_get_proc_address(_ctx: *mut c_void, name: *const c_char) -> *mut c_void {
    if name.is_null() {
        return ptr::null_mut();
    }

    // 1. Try eglGetProcAddress (Wayland / X11 EGL / Gamescope)
    let egl_name = b"eglGetProcAddress\0";
    let egl_sym = libc::dlsym(libc::RTLD_DEFAULT, egl_name.as_ptr() as *const c_char);
    if !egl_sym.is_null() {
        let egl_fn: unsafe extern "C" fn(*const c_char) -> *mut c_void =
            std::mem::transmute(egl_sym);
        let p = egl_fn(name);
        if !p.is_null() {
            return p;
        }
    }

    // 2. Try glXGetProcAddressARB (X11 GLX)
    let glx_name = b"glXGetProcAddressARB\0";
    let glx_sym = libc::dlsym(libc::RTLD_DEFAULT, glx_name.as_ptr() as *const c_char);
    if !glx_sym.is_null() {
        let glx_fn: unsafe extern "C" fn(*const c_char) -> *mut c_void =
            std::mem::transmute(glx_sym);
        let p = glx_fn(name);
        if !p.is_null() {
            return p;
        }
    }

    // 3. Fallback to dlsym on current process (libepoxy / libGL)
    libc::dlsym(libc::RTLD_DEFAULT, name)
}

#[cfg(target_os = "linux")]
unsafe fn gl_get_current_fbo() -> c_int {
    const GL_FRAMEBUFFER_BINDING: c_uint = 0x8CA6;
    let name = b"glGetIntegerv\0";
    let sym = gl_get_proc_address(ptr::null_mut(), name.as_ptr() as *const c_char);
    if sym.is_null() {
        return 0;
    }
    let gl_get_integerv: unsafe extern "C" fn(c_uint, *mut c_int) = std::mem::transmute(sym);
    let mut fbo: c_int = 0;
    gl_get_integerv(GL_FRAMEBUFFER_BINDING, &mut fbo);
    fbo
}

#[cfg(target_os = "linux")]
unsafe fn gl_clear_black() {
    const GL_COLOR_BUFFER_BIT: c_uint = 0x0000_4000;
    let cc_sym = gl_get_proc_address(ptr::null_mut(), b"glClearColor\0".as_ptr() as *const c_char);
    let cl_sym = gl_get_proc_address(ptr::null_mut(), b"glClear\0".as_ptr() as *const c_char);
    if !cc_sym.is_null() && !cl_sym.is_null() {
        let gl_clear_color: unsafe extern "C" fn(f32, f32, f32, f32) = std::mem::transmute(cc_sym);
        let gl_clear: unsafe extern "C" fn(c_uint) = std::mem::transmute(cl_sym);
        gl_clear_color(0.0, 0.0, 0.0, 1.0);
        gl_clear(GL_COLOR_BUFFER_BIT);
    }
}

#[cfg(target_os = "linux")]
fn append_gl_log(line: &str) {
    if let Some(dir) = cache_dir_path() {
        let _ = std::fs::create_dir_all(&dir);
        if let Ok(mut f) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(format!("{dir}/mpv-gl.log"))
        {
            use std::io::Write;
            let _ = writeln!(f, "{line}");
        }
    }
}

pub struct MpvHandle(*mut c_void);
unsafe impl Send for MpvHandle {}
unsafe impl Sync for MpvHandle {}

impl Drop for MpvHandle {
    fn drop(&mut self) {
        #[cfg(target_os = "linux")]
        {
            let pid = AUDIO_WATCHER_PID.swap(0, Ordering::AcqRel);
            if pid > 0 {
                unsafe {
                    libc::kill(pid as libc::pid_t, libc::SIGTERM);
                }
            }
        }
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
    fn new() -> Result<Self, String> {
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
        if let Some(log_dir) = cache_dir_path() {
            let _ = std::fs::create_dir_all(&log_dir);
            let _ = handle.set_prop("log-file", &format!("{log_dir}/mpv.log"));
            let _ = handle.set_prop("msg-level", "all=info,cplayer=v,vo=v,hwdec=v,ffmpeg=warn");
        }
        // vo=libmpv routes every frame into our GtkGLArea OpenGL render context.
        let _ = handle.set_prop("vo", "libmpv");
        // Prefer VA-API / Vulkan Video hardware decoding (handles 4K 10-bit HEVC/AV1 at 1.5x-2x smoothly on handheld APUs).
        let _ = handle.set_prop("hwdec", "vaapi,vaapi-copy,vulkan-copy,auto-safe");
        let _ = handle.set_prop("keep-open", "yes");
        let _ = handle.set_prop("force-window", "no");
        let _ = handle.set_prop("ytdl", "no");
        let _ = handle.set_prop("sid", "no");
        let _ = handle.set_prop("sub-auto", "no");
        let _ = handle.set_prop("sub-visibility", "yes");
        let _ = handle.set_prop("sub-font", "Noto Sans CJK SC");
        let _ = handle.set_prop("sub-scale", "1.0");
        let _ = handle.set_prop("sub-pos", "96");
        let _ = handle.set_prop("blend-subtitles", "no");
        let _ = handle.set_prop("ao", "pulse,alsa");
        let _ = handle.set_prop("audio-device", "auto");
        let _ = handle.set_prop("audio-stream-silence", "no");
        let _ = handle.set_prop("audio-client-name", "VeloCine Deck");
        // Generous streaming read-ahead cache for high-bitrate 4K cloud STRM streams (including 1.5x-2x speed).
        let _ = handle.set_prop("cache", "yes");
        let _ = handle.set_prop("demuxer-max-bytes", "150MiB");
        let _ = handle.set_prop("demuxer-max-back-bytes", "50MiB");
        let _ = handle.set_prop("demuxer-readahead-secs", "25");
        let _ = handle.set_prop("network-timeout", "20");
        let _ = handle.set_prop(
            "stream-lavf-o",
            "reconnect=1,reconnect_streamed=1,reconnect_delay_max=5",
        );
        let rc = unsafe { mpv_initialize(handle.0) };
        if rc < 0 {
            return Err(format!("mpv_initialize failed: {}", mpv_err(rc)));
        }
        Ok(handle)
    }

    fn raw_ptr(&self) -> *mut c_void {
        self.0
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
    pub mpv: Mutex<Option<Arc<MpvHandle>>>,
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
    pub idle_active: bool,
    pub core_idle: bool,
}

#[cfg(target_os = "linux")]
static LAST_AUDIO_SINK: Mutex<Option<String>> = Mutex::new(None);
#[cfg(target_os = "linux")]
static AUDIO_WATCHER_PID: AtomicU32 = AtomicU32::new(0);

#[cfg(target_os = "linux")]
fn run_system_pactl(args: &[&str]) -> Option<String> {
    let out = std::process::Command::new("pactl")
        .env_remove("LD_LIBRARY_PATH")
        .env_remove("LD_PRELOAD")
        .env_remove("APPIMAGE")
        .env_remove("APPDIR")
        .args(args)
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

#[cfg(target_os = "linux")]
fn move_velocine_sink_inputs(target_sink: &str) {
    let Some(listing) = run_system_pactl(&["list", "sink-inputs"]) else {
        return;
    };
    let my_pid = std::process::id().to_string();
    let mut current_id: Option<String> = None;
    let mut is_ours = false;

    let flush = |id: &Option<String>, ours: bool| {
        if let Some(ref input_id) = id {
            if ours {
                let _ = run_system_pactl(&["move-sink-input", input_id, target_sink]);
                append_gl_log(&format!(
                    "audio hot-switch: moved sink-input #{input_id} -> {target_sink}"
                ));
            }
        }
    };

    for line in listing.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("Sink Input #") {
            flush(&current_id, is_ours);
            current_id = Some(rest.trim().to_string());
            is_ours = false;
        } else if trimmed.contains("application.name = \"VeloCine Deck\"")
            || trimmed.contains(&format!("application.process.id = \"{my_pid}\""))
        {
            is_ours = true;
        }
    }
    flush(&current_id, is_ours);
}

#[cfg(target_os = "linux")]
fn sync_mpv_audio_to_default_sink(mpv: &MpvHandle, force: bool) {
    let Some(default_sink) = run_system_pactl(&["get-default-sink"]) else {
        return;
    };
    if default_sink.is_empty() || default_sink == "auto_null" {
        return;
    }
    let changed = {
        let mut last = LAST_AUDIO_SINK.lock().unwrap_or_else(|e| e.into_inner());
        let is_diff = last.as_deref() != Some(default_sink.as_str());
        if is_diff {
            *last = Some(default_sink.clone());
        }
        is_diff
    };
    if !changed && !force {
        return;
    }
    // 1. Hot-move any active PipeWire/PulseAudio stream seamlessly (zero stutter)
    move_velocine_sink_inputs(&default_sink);
    // 2. Bind mpv's pulse audio-device so newly opened / next episodes route directly to it
    let dev = format!("pulse/{default_sink}");
    if let Err(err) = mpv.set_prop("audio-device", &dev) {
        append_gl_log(&format!("audio-device set {dev} warn: {err}"));
        let _ = mpv.set_prop("audio-device", "auto");
    } else {
        append_gl_log(&format!("audio-device synced -> {dev}"));
    }
}

#[cfg(target_os = "linux")]
fn start_audio_sink_watcher(mpv_weak: std::sync::Weak<MpvHandle>) {
    use std::io::{BufRead, BufReader};
    use std::os::unix::process::CommandExt;
    std::thread::spawn(move || {
        loop {
            let mut cmd = std::process::Command::new("pactl");
            cmd.env_remove("LD_LIBRARY_PATH")
                .env_remove("APPIMAGE")
                .env_remove("APPDIR")
                .arg("subscribe")
                .stdout(std::process::Stdio::piped())
                .stderr(std::process::Stdio::null());
            // Guarantee the Linux kernel kills `pactl subscribe` the instant VeloCine Deck exits,
            // so Steam's reaper never gets stuck thinking the app is still running.
            unsafe {
                cmd.pre_exec(|| {
                    libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGTERM);
                    Ok(())
                });
            }
            let Ok(mut child) = cmd.spawn() else {
                return;
            };
            AUDIO_WATCHER_PID.store(child.id(), Ordering::Release);
            let Some(stdout) = child.stdout.take() else {
                let _ = child.kill();
                AUDIO_WATCHER_PID.store(0, Ordering::Release);
                return;
            };
            let reader = BufReader::new(stdout);
            for line in reader.lines().flatten() {
                let lower = line.to_lowercase();
                // React whenever a sink is added/removed (e.g. XREAL AR glasses / BT / HDMI)
                // or default server sink changes (e.g. SteamOS Quick Access audio switch)
                if lower.contains("on server")
                    || (lower.contains("on sink")
                        && !lower.contains("sink-input")
                        && (lower.contains("'new'") || lower.contains("'remove'")))
                {
                    // Let WirePlumber finish creating loopback sink & switching default sink
                    std::thread::sleep(std::time::Duration::from_millis(450));
                    let Some(mpv) = mpv_weak.upgrade() else {
                        let _ = child.kill();
                        AUDIO_WATCHER_PID.store(0, Ordering::Release);
                        return;
                    };
                    sync_mpv_audio_to_default_sink(&mpv, false);
                }
            }
            let _ = child.wait();
            AUDIO_WATCHER_PID.store(0, Ordering::Release);
            if mpv_weak.upgrade().is_none() {
                return;
            }
            std::thread::sleep(std::time::Duration::from_secs(2));
        }
    });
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

    // Eagerly create libmpv handle with vo=libmpv so GtkGLArea can bind mpv_render_context on realize.
    let state = app.state::<MpvState>();
    let mpv_arc: Option<Arc<MpvHandle>> = match MpvHandle::new() {
        Ok(h) => {
            let arc = Arc::new(h);
            if let Ok(mut g) = state.mpv.lock() {
                *g = Some(arc.clone());
            }
            append_gl_log("MpvHandle created with vo=libmpv");
            sync_mpv_audio_to_default_sink(&arc, true);
            start_audio_sink_watcher(Arc::downgrade(&arc));
            Some(arc)
        }
        Err(e) => {
            append_gl_log(&format!("MpvHandle::new failed: {e}"));
            None
        }
    };

    gtk_win.set_app_paintable(true);
    if let Some(screen) = gtk::prelude::GtkWindowExt::screen(&gtk_win) {
        if let Some(visual) = screen.rgba_visual() {
            gtk_win.set_visual(Some(&visual));
        }
    }

    let gl_area = gtk::GLArea::new();
    gl_area.set_hexpand(true);
    gl_area.set_vexpand(true);
    gl_area.set_can_focus(false);
    gl_area.set_auto_render(true);
    gl_area.set_has_alpha(false);

    let render_ctx_cell: Rc<RefCell<Option<*mut c_void>>> = Rc::new(RefCell::new(None));

    // Attach realize -> create mpv_render_context bound to GtkGLArea's GL context
    {
        let mpv_for_realize = mpv_arc.clone();
        let render_ctx_for_realize = render_ctx_cell.clone();
        gl_area.connect_realize(move |area| {
            area.make_current();
            if let Some(err) = area.error() {
                append_gl_log(&format!("GtkGLArea realize error: {err}"));
                return;
            }
            let Some(ref mpv) = mpv_for_realize else {
                append_gl_log("GtkGLArea realized, but MpvHandle is None");
                return;
            };
            unsafe {
                let mut init_params = MpvOpenGLInitParams {
                    get_proc_address: gl_get_proc_address,
                    get_proc_address_ctx: ptr::null_mut(),
                    extra_exts: ptr::null(),
                };
                let api_type = b"opengl\0";
                let mut params = [
                    MpvRenderParam {
                        param_type: MPV_RENDER_PARAM_API_TYPE,
                        data: api_type.as_ptr() as *mut c_void,
                    },
                    MpvRenderParam {
                        param_type: MPV_RENDER_PARAM_OPENGL_INIT_PARAMS,
                        data: (&mut init_params as *mut MpvOpenGLInitParams) as *mut c_void,
                    },
                    MpvRenderParam {
                        param_type: MPV_RENDER_PARAM_INVALID,
                        data: ptr::null_mut(),
                    },
                ];
                let mut rctx: *mut c_void = ptr::null_mut();
                let rc = mpv_render_context_create(&mut rctx, mpv.raw_ptr(), params.as_mut_ptr());
                if rc < 0 || rctx.is_null() {
                    append_gl_log(&format!(
                        "mpv_render_context_create failed: rc={rc} ({})",
                        mpv_err(rc)
                    ));
                    return;
                }
                mpv_render_context_set_update_callback(
                    rctx,
                    Some(on_mpv_render_update),
                    ptr::null_mut(),
                );
                *render_ctx_for_realize.borrow_mut() = Some(rctx);
                RENDER_CTX_READY.store(true, Ordering::Release);
                NEED_RENDER.store(true, Ordering::Release);
                append_gl_log("mpv_render_context_create succeeded (GtkGLArea OpenGL active)");
            }
        });
    }

    // Attach render -> draw libmpv frame straight into GtkGLArea's active FBO
    {
        let render_ctx_for_render = render_ctx_cell.clone();
        gl_area.connect_render(move |area, _gl_ctx| {
            let rctx_opt = *render_ctx_for_render.borrow();
            let Some(rctx) = rctx_opt else {
                unsafe {
                    gl_clear_black();
                }
                return glib::Propagation::Stop;
            };
            let scale = area.scale_factor().max(1);
            let w = (area.allocated_width() * scale).max(1);
            let h = (area.allocated_height() * scale).max(1);
            unsafe {
                let _ = mpv_render_context_update(rctx);
                let fbo_id = gl_get_current_fbo();
                let mut fbo = MpvOpenGLFbo {
                    fbo: fbo_id,
                    w,
                    h,
                    internal_format: 0,
                };
                let mut flip_y: c_int = 1;
                let mut block: c_int = 0;
                let mut params = [
                    MpvRenderParam {
                        param_type: MPV_RENDER_PARAM_OPENGL_FBO,
                        data: (&mut fbo as *mut MpvOpenGLFbo) as *mut c_void,
                    },
                    MpvRenderParam {
                        param_type: MPV_RENDER_PARAM_FLIP_Y,
                        data: (&mut flip_y as *mut c_int) as *mut c_void,
                    },
                    MpvRenderParam {
                        param_type: MPV_RENDER_PARAM_BLOCK_FOR_TARGET_TIME,
                        data: (&mut block as *mut c_int) as *mut c_void,
                    },
                    MpvRenderParam {
                        param_type: MPV_RENDER_PARAM_INVALID,
                        data: ptr::null_mut(),
                    },
                ];
                let _ = mpv_render_context_render(rctx, params.as_mut_ptr());
                mpv_render_context_report_swap(rctx);
            }
            glib::Propagation::Stop
        });
    }

    // Attach unrealize -> cleanly free mpv_render_context while GL context is current
    {
        let render_ctx_for_unrealize = render_ctx_cell.clone();
        gl_area.connect_unrealize(move |area| {
            area.make_current();
            if let Some(rctx) = render_ctx_for_unrealize.borrow_mut().take() {
                RENDER_CTX_READY.store(false, Ordering::Release);
                unsafe {
                    mpv_render_context_set_update_callback(rctx, None, ptr::null_mut());
                    mpv_render_context_free(rctx);
                }
            }
        });
    }

    // VSync-locked GTK frame clock tick: whenever mpv's background thread signals a new frame,
    // call queue_render() safely on the GTK main thread.
    gl_area.add_tick_callback(|area, _clock| {
        if NEED_RENDER.swap(false, Ordering::AcqRel) {
            area.queue_render();
        }
        glib::ControlFlow::Continue
    });

    gl_area.show();

    let children = vbox.children();
    for child in &children {
        disconnect_resize_handlers_recursive(child);
    }

    let overlay = gtk::Overlay::new();
    overlay.set_hexpand(true);
    overlay.set_vexpand(true);
    overlay.set_app_paintable(true);
    overlay.add(&gl_area);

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
    let _ = css.load_from_data(
        b"window, overlay, box { background-color: transparent; background-image: none; }",
    );
    if let Some(screen) = gtk::prelude::GtkWindowExt::screen(&gtk_win) {
        gtk::StyleContext::add_provider_for_screen(
            &screen,
            &css,
            gtk::STYLE_PROVIDER_PRIORITY_APPLICATION,
        );
    }

    vbox.pack_start(&overlay, true, true, 0);
    overlay.show_all();

    // Ensure WebView itself uses transparent RGBA background so GtkGLArea shows right through underneath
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
}

fn get_mpv(state: &State<MpvState>) -> Result<Arc<MpvHandle>, String> {
    let mut guard = state.mpv.lock().map_err(|e| e.to_string())?;
    if let Some(ref mpv) = *guard {
        return Ok(mpv.clone());
    }
    let mpv = Arc::new(MpvHandle::new()?);
    *guard = Some(mpv.clone());
    Ok(mpv)
}

#[tauri::command]
fn mpv_load(state: State<MpvState>, url: String, start_sec: Option<f64>) -> Result<(), String> {
    let mpv = get_mpv(&state)?;

    #[cfg(target_os = "linux")]
    sync_mpv_audio_to_default_sink(&mpv, true);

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
    NEED_RENDER.store(true, Ordering::Release);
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
            Some(tid) if tid > 0 => mpv.set_prop(prop, &tid.to_string())?,
            _ => mpv.set_prop(prop, "no")?,
        }
        NEED_RENDER.store(true, Ordering::Release);
    }
    Ok(())
}

#[tauri::command]
fn mpv_set_sub_delay(state: State<MpvState>, delay_sec: f64) -> Result<(), String> {
    let guard = state.mpv.lock().map_err(|e| e.to_string())?;
    if let Some(mpv) = guard.as_ref() {
        mpv.set_prop("sub-delay", &format!("{delay_sec:.2}"))?;
        NEED_RENDER.store(true, Ordering::Release);
    }
    Ok(())
}

#[tauri::command]
fn mpv_set_sub_style(
    state: State<MpvState>,
    scale: f64,
    pos: i64,
    bg: bool,
) -> Result<(), String> {
    let guard = state.mpv.lock().map_err(|e| e.to_string())?;
    if let Some(mpv) = guard.as_ref() {
        let clamped_scale = scale.clamp(0.5, 2.5);
        let clamped_pos = pos.clamp(50, 100);
        let _ = mpv.set_prop("sub-scale", &format!("{clamped_scale:.2}"));
        let _ = mpv.set_prop("sub-pos", &clamped_pos.to_string());
        let _ = mpv.set_prop("sub-back-color", if bg { "#AA000000" } else { "#00000000" });
        NEED_RENDER.store(true, Ordering::Release);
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
    NEED_RENDER.store(true, Ordering::Release);
    Ok(())
}

#[tauri::command]
fn mpv_get_stats(state: State<MpvState>) -> Result<Option<MpvStats>, String> {
    let mpv = {
        let guard = state.mpv.lock().map_err(|e| e.to_string())?;
        guard.clone()
    };
    let Some(mpv) = mpv else {
        return Ok(None);
    };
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
        embedded: RENDER_CTX_READY.load(Ordering::Acquire),
        idle_active: mpv.get_bool("idle-active"),
        core_idle: mpv.get_bool("core-idle"),
    }))
}

static KEYBOARD_LAST_OPEN_MS: AtomicU64 = AtomicU64::new(0);

#[cfg(target_os = "linux")]
fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(target_os = "linux")]
fn send_steam_uri(uri: &str) {
    // Prefer Steam's 32-bit IPC binary directly (~3ms) instead of xdg-open -> steam.sh (~3000ms),
    // stripping AppImage LD_LIBRARY_PATH so 64-bit bundled libs never interfere with Steam.
    let home = std::env::var("HOME").unwrap_or_default();
    let direct_candidates = [
        format!("{}/.local/share/Steam/ubuntu12_32/steam", home),
        format!("{}/.steam/root/ubuntu12_32/steam", home),
    ];

    for bin in &direct_candidates {
        if !home.is_empty() && std::path::Path::new(bin).is_file() {
            if std::process::Command::new(bin)
                .env_remove("LD_LIBRARY_PATH")
                .env_remove("LD_PRELOAD")
                .env_remove("APPIMAGE")
                .env_remove("APPDIR")
                .arg("-ifrunning")
                .arg(uri)
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .spawn()
                .is_ok()
            {
                return;
            }
        }
    }

    // Fallback: /usr/bin/steam -ifrunning, then xdg-open
    if std::process::Command::new("steam")
        .env_remove("LD_LIBRARY_PATH")
        .env_remove("LD_PRELOAD")
        .env_remove("APPIMAGE")
        .env_remove("APPDIR")
        .arg("-ifrunning")
        .arg(uri)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .is_ok()
    {
        return;
    }

    let _ = std::process::Command::new("xdg-open")
        .env_remove("LD_LIBRARY_PATH")
        .arg(uri)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn();
}

fn redact_secrets(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while !rest.is_empty() {
        let lower = rest.to_ascii_lowercase();
        let key_pos = ["api_key=", "token=", "password="]
            .iter()
            .filter_map(|k| lower.find(k).map(|p| (p, k.len())))
            .min_by_key(|(p, _)| *p);
        match key_pos {
            Some((pos, klen)) => {
                out.push_str(&rest[..pos + klen]);
                let after = &rest[pos + klen..];
                let end = after
                    .find(|c: char| matches!(c, '&' | ' ' | '"' | '\'' | '\n' | '\r' | ')' | ']'))
                    .unwrap_or(after.len());
                out.push_str("***");
                rest = &after[end..];
            }
            None => {
                out.push_str(rest);
                break;
            }
        }
    }
    out
}

fn cache_dir_path() -> Option<String> {
    if let Ok(xdg) = std::env::var("XDG_CACHE_HOME") {
        let trimmed = xdg.trim();
        if !trimmed.is_empty() {
            return Some(format!("{trimmed}/velocine-deck"));
        }
    }
    std::env::var("HOME")
        .ok()
        .map(|h| format!("{h}/.cache/velocine-deck"))
}

fn read_tail_lines(path: &str, max_lines: usize) -> String {
    let Ok(content) = std::fs::read_to_string(path) else {
        return String::new();
    };
    let lines: Vec<&str> = content.lines().collect();
    let start = lines.len().saturating_sub(max_lines);
    redact_secrets(&lines[start..].join("\n"))
}

#[derive(Serialize)]
struct DiagnosticBundle {
    saved_path: String,
    text: String,
}

// ============================================================================
// Native Linux /dev/input/js* multi-gamepad reader (zero external crates).
// Merges all readable joystick devices simultaneously so Steam Input's multi-pad
// virtual slots (e.g. js1="Xbox 360 pad 1" idle + js2="Xbox 360 pad 0" active)
// or WebKitGTK libmanette quirks can NEVER break handheld controls.
// ============================================================================
#[derive(Clone, Serialize)]
struct NativeGamepadSnapshot {
    connected_count: u32,
    buttons_mask: u32,
    lx: f32,
    ly: f32,
    rx: f32,
    ry: f32,
    lt: f32,
    rt: f32,
    names: Vec<String>,
}

impl Default for NativeGamepadSnapshot {
    fn default() -> Self {
        Self {
            connected_count: 0,
            buttons_mask: 0,
            lx: 0.0,
            ly: 0.0,
            rx: 0.0,
            ry: 0.0,
            lt: 0.0,
            rt: 0.0,
            names: Vec::new(),
        }
    }
}

static NATIVE_GAMEPAD_STATE: Mutex<Option<NativeGamepadSnapshot>> = Mutex::new(None);
static GAMEPAD_THREAD_STARTED: AtomicBool = AtomicBool::new(false);

// Button bitmask positions shared with web/src/handheld/gamepadManager.ts
#[cfg(target_os = "linux")]
const GP_BIT_A: u32 = 1 << 0;
#[cfg(target_os = "linux")]
const GP_BIT_B: u32 = 1 << 1;
#[cfg(target_os = "linux")]
const GP_BIT_X: u32 = 1 << 2;
#[cfg(target_os = "linux")]
const GP_BIT_Y: u32 = 1 << 3;
#[cfg(target_os = "linux")]
const GP_BIT_LB: u32 = 1 << 4;
#[cfg(target_os = "linux")]
const GP_BIT_RB: u32 = 1 << 5;
#[cfg(target_os = "linux")]
const GP_BIT_LT: u32 = 1 << 6;
#[cfg(target_os = "linux")]
const GP_BIT_RT: u32 = 1 << 7;
#[cfg(target_os = "linux")]
const GP_BIT_VIEW: u32 = 1 << 8;
#[cfg(target_os = "linux")]
const GP_BIT_MENU: u32 = 1 << 9;
#[cfg(target_os = "linux")]
const GP_BIT_L3: u32 = 1 << 10;
#[cfg(target_os = "linux")]
const GP_BIT_R3: u32 = 1 << 11;
#[cfg(target_os = "linux")]
const GP_BIT_UP: u32 = 1 << 12;
#[cfg(target_os = "linux")]
const GP_BIT_DOWN: u32 = 1 << 13;
#[cfg(target_os = "linux")]
const GP_BIT_LEFT: u32 = 1 << 14;
#[cfg(target_os = "linux")]
const GP_BIT_RIGHT: u32 = 1 << 15;

#[cfg(target_os = "linux")]
fn start_native_gamepad_watcher() {
    if GAMEPAD_THREAD_STARTED.swap(true, Ordering::AcqRel) {
        return;
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct JsEvent {
        time: u32,
        value: i16,
        ev_type: u8,
        number: u8,
    }

    struct OpenPad {
        path: String,
        name: String,
        fd: libc::c_int,
        btnmap: Vec<u16>,
        axmap: Vec<u8>,
        buttons: [bool; 32],
        axes: [i16; 32],
    }

    impl Drop for OpenPad {
        fn drop(&mut self) {
            unsafe {
                libc::close(self.fd);
            }
        }
    }

    const JS_EVENT_BUTTON: u8 = 0x01;
    const JS_EVENT_AXIS: u8 = 0x02;
    const JS_EVENT_INIT: u8 = 0x80;

    // Linux joystick ioctls (x86_64 / aarch64)
    const JSIOCGAXES: libc::c_ulong = 0x8001_6a11;
    const JSIOCGBUTTONS: libc::c_ulong = 0x8001_6a12;
    const JSIOCGNAME_128: libc::c_ulong = 0x8080_6a13;
    const JSIOCGAXMAP: libc::c_ulong = 0x8040_6a32;
    const JSIOCGBTNMAP: libc::c_ulong = 0x8400_6a34;

    fn try_open_pad(path: &str) -> Option<OpenPad> {
        let cpath = CString::new(path).ok()?;
        let fd = unsafe { libc::open(cpath.as_ptr(), libc::O_RDONLY | libc::O_NONBLOCK) };
        if fd < 0 {
            return None;
        }
        let mut n_axes: u8 = 0;
        let mut n_btns: u8 = 0;
        let mut name_buf = [0u8; 128];
        let mut ax_buf = [0u8; 64];
        let mut btn_buf = [0u16; 512];
        unsafe {
            let _ = libc::ioctl(fd, JSIOCGAXES as _, &mut n_axes);
            let _ = libc::ioctl(fd, JSIOCGBUTTONS as _, &mut n_btns);
            let _ = libc::ioctl(fd, JSIOCGNAME_128 as _, name_buf.as_mut_ptr());
            let _ = libc::ioctl(fd, JSIOCGAXMAP as _, ax_buf.as_mut_ptr());
            let _ = libc::ioctl(fd, JSIOCGBTNMAP as _, btn_buf.as_mut_ptr());
        }
        let end = name_buf.iter().position(|&b| b == 0).unwrap_or(name_buf.len());
        let name = String::from_utf8_lossy(&name_buf[..end]).trim().to_string();
        let axmap = ax_buf[..(n_axes as usize).min(32)].to_vec();
        let btnmap = btn_buf[..(n_btns as usize).min(32)].to_vec();
        // Initialize LT/RT axes to resting (-32767) if present so they don't appear half-pressed at 0
        let mut axes = [0i16; 32];
        for (i, &code) in axmap.iter().enumerate() {
            if code == 2 || code == 5 {
                axes[i] = -32767;
            }
        }
        Some(OpenPad {
            path: path.to_string(),
            name,
            fd,
            btnmap,
            axmap,
            buttons: [false; 32],
            axes,
        })
    }

    std::thread::spawn(move || {
        let mut pads: Vec<OpenPad> = Vec::new();
        let mut last_scan = std::time::Instant::now() - std::time::Duration::from_secs(5);
        let mut last_logged_sig = String::new();

        loop {
            // Rescan /dev/input/js0..js15 every 1.5s to pick up hot-plugged / Steam Input virtual pads
            if last_scan.elapsed() >= std::time::Duration::from_millis(1500) {
                last_scan = std::time::Instant::now();
                // Drop pads whose device node disappeared
                pads.retain(|p| std::path::Path::new(&p.path).exists());
                for idx in 0..16 {
                    let path = format!("/dev/input/js{idx}");
                    if pads.iter().any(|p| p.path == path) {
                        continue;
                    }
                    if let Some(pad) = try_open_pad(&path) {
                        pads.push(pad);
                    }
                }
                let sig = pads
                    .iter()
                    .map(|p| format!("{}:{}", p.path, p.name))
                    .collect::<Vec<_>>()
                    .join(", ");
                if sig != last_logged_sig {
                    last_logged_sig = sig.clone();
                    append_gl_log(&format!(
                        "native gamepad watcher active ({} pads): [{}]",
                        pads.len(),
                        sig
                    ));
                }
            }

            // Drain all pending events from every open pad
            let mut disconnected: Vec<usize> = Vec::new();
            for (pi, pad) in pads.iter_mut().enumerate() {
                let mut ev = JsEvent {
                    time: 0,
                    value: 0,
                    ev_type: 0,
                    number: 0,
                };
                loop {
                    let n = unsafe {
                        libc::read(
                            pad.fd,
                            (&mut ev as *mut JsEvent) as *mut c_void,
                            std::mem::size_of::<JsEvent>(),
                        )
                    };
                    if n == std::mem::size_of::<JsEvent>() as isize {
                        let base_type = ev.ev_type & !JS_EVENT_INIT;
                        let idx = ev.number as usize;
                        if base_type == JS_EVENT_BUTTON && idx < pad.buttons.len() {
                            pad.buttons[idx] = ev.value != 0;
                        } else if base_type == JS_EVENT_AXIS && idx < pad.axes.len() {
                            pad.axes[idx] = ev.value;
                        }
                    } else if n < 0 {
                        let err = std::io::Error::last_os_error();
                        if err.raw_os_error() == Some(libc::EAGAIN)
                            || err.raw_os_error() == Some(libc::EWOULDBLOCK)
                        {
                            break;
                        }
                        disconnected.push(pi);
                        break;
                    } else {
                        disconnected.push(pi);
                        break;
                    }
                }
            }
            for pi in disconnected.into_iter().rev() {
                pads.remove(pi);
            }

            // Merge live state across ALL connected pads (union buttons, max-magnitude axes)
            let mut snap = NativeGamepadSnapshot::default();
            snap.connected_count = pads.len() as u32;
            let pick_max = |a: f32, b: f32| if b.abs() > a.abs() { b } else { a };

            for pad in &pads {
                snap.names.push(format!("{} ({})", pad.name, pad.path));
                for (bi, &down) in pad.buttons.iter().enumerate() {
                    if !down {
                        continue;
                    }
                    let code = pad.btnmap.get(bi).copied().unwrap_or(0);
                    let bit = match code {
                        0x130 => GP_BIT_A,    // BTN_SOUTH / BTN_A
                        0x131 => GP_BIT_B,    // BTN_EAST / BTN_B
                        0x133 => GP_BIT_X,    // BTN_NORTH / BTN_X (Xbox physical X)
                        0x134 => GP_BIT_Y,    // BTN_WEST / BTN_Y (Xbox physical Y)
                        0x136 => GP_BIT_LB,   // BTN_TL
                        0x137 => GP_BIT_RB,   // BTN_TR
                        0x138 => GP_BIT_LT,   // BTN_TL2
                        0x139 => GP_BIT_RT,   // BTN_TR2
                        0x13a => GP_BIT_VIEW, // BTN_SELECT
                        0x13b => GP_BIT_MENU, // BTN_START
                        0x13d => GP_BIT_L3,   // BTN_THUMBL
                        0x13e => GP_BIT_R3,   // BTN_THUMBR
                        0x220 => GP_BIT_UP,   // BTN_DPAD_UP
                        0x221 => GP_BIT_DOWN, // BTN_DPAD_DOWN
                        0x222 => GP_BIT_LEFT, // BTN_DPAD_LEFT
                        0x223 => GP_BIT_RIGHT,// BTN_DPAD_RIGHT
                        _ => 0,
                    };
                    snap.buttons_mask |= bit;
                }
                for (ai, &raw) in pad.axes.iter().enumerate() {
                    let Some(&code) = pad.axmap.get(ai) else {
                        continue;
                    };
                    let norm = (raw as f32 / 32767.0).clamp(-1.0, 1.0);
                    match code {
                        0 => snap.lx = pick_max(snap.lx, norm),       // ABS_X
                        1 => snap.ly = pick_max(snap.ly, norm),       // ABS_Y
                        2 => {
                            // ABS_Z (LT trigger: -32767..32767 -> 0..1)
                            let t = ((norm + 1.0) * 0.5).clamp(0.0, 1.0);
                            if t > snap.lt {
                                snap.lt = t;
                            }
                            if t >= 0.45 {
                                snap.buttons_mask |= GP_BIT_LT;
                            }
                        }
                        3 => snap.rx = pick_max(snap.rx, norm),       // ABS_RX
                        4 => snap.ry = pick_max(snap.ry, norm),       // ABS_RY
                        5 => {
                            // ABS_RZ (RT trigger: -32767..32767 -> 0..1)
                            let t = ((norm + 1.0) * 0.5).clamp(0.0, 1.0);
                            if t > snap.rt {
                                snap.rt = t;
                            }
                            if t >= 0.45 {
                                snap.buttons_mask |= GP_BIT_RT;
                            }
                        }
                        16 => {
                            // ABS_HAT0X (D-Pad Left / Right)
                            if raw < -16000 {
                                snap.buttons_mask |= GP_BIT_LEFT;
                            } else if raw > 16000 {
                                snap.buttons_mask |= GP_BIT_RIGHT;
                            }
                        }
                        17 => {
                            // ABS_HAT0Y (D-Pad Up / Down)
                            if raw < -16000 {
                                snap.buttons_mask |= GP_BIT_UP;
                            } else if raw > 16000 {
                                snap.buttons_mask |= GP_BIT_DOWN;
                            }
                        }
                        _ => {}
                    }
                }
            }

            if let Ok(mut guard) = NATIVE_GAMEPAD_STATE.lock() {
                *guard = Some(snap);
            }
            std::thread::sleep(std::time::Duration::from_millis(8));
        }
    });
}

#[tauri::command]
fn gamepad_get_native_state() -> Result<NativeGamepadSnapshot, String> {
    #[cfg(target_os = "linux")]
    start_native_gamepad_watcher();
    let guard = NATIVE_GAMEPAD_STATE
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    Ok(guard.clone().unwrap_or_default())
}

#[tauri::command]
fn client_log(level: String, scope: String, message: String) -> Result<(), String> {
    if let Some(dir) = cache_dir_path() {
        let _ = std::fs::create_dir_all(&dir);
        let path = format!("{dir}/app.log");
        if let Ok(meta) = std::fs::metadata(&path) {
            if meta.len() > 1_048_576 {
                let _ = std::fs::rename(&path, format!("{dir}/app.log.prev"));
            }
        }
        if let Ok(mut f) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
        {
            use std::io::Write;
            let secs = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let safe = redact_secrets(&message);
            let _ = writeln!(f, "[{secs}] [{}] [{}] {}", level.to_uppercase(), scope, safe);
        }
    }
    Ok(())
}

#[tauri::command]
fn mpv_get_last_error() -> Result<String, String> {
    let Some(dir) = cache_dir_path() else {
        return Ok(String::new());
    };
    let path = format!("{dir}/mpv.log");
    let Ok(content) = std::fs::read_to_string(&path) else {
        return Ok(String::new());
    };
    for line in content.lines().rev().take(120) {
        if line.contains("][e][")
            || line.contains("Opening failed")
            || line.contains("loading failed")
            || line.contains("HTTP error")
        {
            // Skip harmless CUDA/VDPAU probe messages on AMD hardware
            if line.contains("libcuda") || line.contains("CUDA") || line.contains("vdp_device") {
                continue;
            }
            return Ok(redact_secrets(line.trim()));
        }
    }
    Ok(String::new())
}

#[tauri::command]
fn collect_diagnostic_logs() -> Result<DiagnosticBundle, String> {
    let mut parts: Vec<String> = Vec::new();
    parts.push(format!("=== VeloCine Deck v{} Diagnostics ===", env!("CARGO_PKG_VERSION")));

    #[cfg(target_os = "linux")]
    {
        let def_sink = run_system_pactl(&["get-default-sink"]).unwrap_or_else(|| "(unknown)".into());
        let sinks = run_system_pactl(&["list", "short", "sinks"]).unwrap_or_default();
        parts.push(format!(
            "=== Audio Routing (PipeWire/PulseAudio) ===\nDefault Sink: {def_sink}\nSinks:\n{sinks}"
        ));
        if let Ok(guard) = NATIVE_GAMEPAD_STATE.lock() {
            if let Some(ref gp) = *guard {
                parts.push(format!(
                    "=== Native Gamepads (/dev/input/js*) ===\nCount: {}\nDevices: {}",
                    gp.connected_count,
                    if gp.names.is_empty() {
                        "(none)".into()
                    } else {
                        gp.names.join(" | ")
                    }
                ));
            }
        }
    }

    let mut saved_path = String::new();
    if let Some(dir) = cache_dir_path() {
        let app_tail = read_tail_lines(&format!("{dir}/app.log"), 80);
        let mpv_tail = read_tail_lines(&format!("{dir}/mpv.log"), 120);
        let gl_tail = read_tail_lines(&format!("{dir}/mpv-gl.log"), 40);
        parts.push(format!("=== app.log (tail) ===\n{app_tail}"));
        parts.push(format!("=== mpv-gl.log (tail) ===\n{gl_tail}"));
        parts.push(format!("=== mpv.log (tail) ===\n{mpv_tail}"));

        let full = parts.join("\n\n");
        let _ = std::fs::create_dir_all(&dir);
        let out_path = format!("{dir}/diag-latest.txt");
        if std::fs::write(&out_path, &full).is_ok() {
            saved_path = out_path;
        }
        return Ok(DiagnosticBundle { saved_path, text: full });
    }

    Ok(DiagnosticBundle {
        saved_path,
        text: parts.join("\n\n"),
    })
}

#[tauri::command]
fn open_steam_keyboard() -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        // Strict 1.2s cooldown so rapid A-button presses never queue duplicate keyboard popups.
        let now = now_epoch_ms();
        let prev = KEYBOARD_LAST_OPEN_MS.load(Ordering::Acquire);
        if now.saturating_sub(prev) < 1200 {
            return Ok(());
        }
        if KEYBOARD_LAST_OPEN_MS
            .compare_exchange(prev, now, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return Ok(());
        }
        send_steam_uri("steam://open/keyboard");
    }
    Ok(())
}

#[tauri::command]
fn close_steam_keyboard() -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        KEYBOARD_LAST_OPEN_MS.store(0, Ordering::Release);
        send_steam_uri("steam://close/keyboard");
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(MpvState {
            mpv: Mutex::new(None),
        })
        .setup(|app| {
            #[cfg(target_os = "linux")]
            {
                setup_embedded_mpv_surface(app);
                start_native_gamepad_watcher();
            }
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
            mpv_set_sub_style,
            mpv_stop,
            mpv_get_stats,
            mpv_get_last_error,
            client_log,
            collect_diagnostic_logs,
            gamepad_get_native_state,
            open_steam_keyboard,
            close_steam_keyboard
        ])
        .run(tauri::generate_context!())
        .expect("error while running VeloCine Deck");
}
