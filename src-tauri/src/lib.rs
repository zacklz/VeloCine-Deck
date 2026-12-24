use serde::Serialize;
use std::sync::Mutex;
use libmpv2::Mpv;
use tauri::State;

pub struct MpvState(pub Mutex<Option<Mpv>>);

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
    pub volume: f64,
    pub speed: f64,
    pub path: String,
}

fn ensure_mpv(state: &State<MpvState>) -> Result<(), String> {
    let mut guard = state.0.lock().map_err(|e| e.to_string())?;
    if guard.is_some() {
        return Ok(());
    }
    let mpv = Mpv::new().map_err(|e| format!("Failed to initialize libmpv: {e}"))?;
    let _ = mpv.set_property("hwdec", "auto-safe");
    let _ = mpv.set_property("vo", "gpu-next");
    let _ = mpv.set_property("keep-open", "yes");
    let _ = mpv.set_property("ytdl", false);
    *guard = Some(mpv);
    Ok(())
}

#[tauri::command]
fn mpv_load(state: State<MpvState>, url: String, start_sec: Option<f64>) -> Result<(), String> {
    ensure_mpv(&state)?;
    let guard = state.0.lock().map_err(|e| e.to_string())?;
    let mpv = guard.as_ref().ok_or("mpv not initialized")?;
    if let Some(sec) = start_sec {
        if sec > 1.0 {
            let _ = mpv.set_property("start", format!("{sec:.2}"));
        }
    }
    mpv.command("loadfile", &[&url, "replace"])
        .map_err(|e| format!("loadfile failed: {e}"))?;
    Ok(())
}

#[tauri::command]
fn mpv_set_paused(state: State<MpvState>, paused: bool) -> Result<(), String> {
    let guard = state.0.lock().map_err(|e| e.to_string())?;
    if let Some(mpv) = guard.as_ref() {
        mpv.set_property("pause", paused)
            .map_err(|e| format!("set pause failed: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn mpv_seek(state: State<MpvState>, seconds: f64, absolute: bool) -> Result<(), String> {
    let guard = state.0.lock().map_err(|e| e.to_string())?;
    if let Some(mpv) = guard.as_ref() {
        let mode = if absolute { "absolute" } else { "relative" };
        mpv.command("seek", &[&format!("{seconds:.2}"), mode])
            .map_err(|e| format!("seek failed: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn mpv_set_volume(state: State<MpvState>, volume: f64) -> Result<(), String> {
    let guard = state.0.lock().map_err(|e| e.to_string())?;
    if let Some(mpv) = guard.as_ref() {
        let clamped = volume.clamp(0.0, 150.0);
        mpv.set_property("volume", clamped)
            .map_err(|e| format!("set volume failed: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn mpv_set_brightness(state: State<MpvState>, brightness: f64) -> Result<(), String> {
    let guard = state.0.lock().map_err(|e| e.to_string())?;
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
    let guard = state.0.lock().map_err(|e| e.to_string())?;
    if let Some(mpv) = guard.as_ref() {
        mpv.set_property("speed", speed.clamp(0.25, 4.0))
            .map_err(|e| format!("set speed failed: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn mpv_set_track(state: State<MpvState>, kind: String, id: Option<i64>) -> Result<(), String> {
    let guard = state.0.lock().map_err(|e| e.to_string())?;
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
    let guard = state.0.lock().map_err(|e| e.to_string())?;
    if let Some(mpv) = guard.as_ref() {
        mpv.set_property("sub-delay", delay_sec)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn mpv_stop(state: State<MpvState>) -> Result<(), String> {
    let guard = state.0.lock().map_err(|e| e.to_string())?;
    if let Some(mpv) = guard.as_ref() {
        let _ = mpv.command("stop", &[]);
    }
    Ok(())
}

#[tauri::command]
fn mpv_get_stats(state: State<MpvState>) -> Result<Option<MpvStats>, String> {
    let guard = state.0.lock().map_err(|e| e.to_string())?;
    let Some(mpv) = guard.as_ref() else {
        return Ok(None);
    };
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
        volume: mpv.get_property::<f64>("volume").unwrap_or(100.0),
        speed: mpv.get_property::<f64>("speed").unwrap_or(1.0),
        path: mpv.get_property::<String>("path").unwrap_or_default(),
    }))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(MpvState(Mutex::new(None)))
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
            mpv_get_stats
        ])
        .run(tauri::generate_context!())
        .expect("error while running VeloCine Deck");
}
