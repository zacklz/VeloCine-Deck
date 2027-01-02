export interface MpvStatsSnapshot {
  hwdec_current: string;
  video_codec: string;
  width: number;
  height: number;
  fps: number;
  bitrate: number;
  position_sec: number;
  duration_sec: number;
  paused: boolean;
  eof_reached: boolean;
  volume: number;
  speed: number;
  path: string;
  embedded: boolean;
  idle_active?: boolean;
  core_idle?: boolean;
}

export interface IPlayerBackend {
  kind: 'html5' | 'mpv';
  load(url: string, startSec?: number): Promise<void>;
  setPaused(paused: boolean): Promise<void>;
  seek(seconds: number, absolute: boolean): Promise<void>;
  setVolume(volume: number): Promise<void>;
  setBrightness(brightness: number): Promise<void>;
  setSpeed(speed: number): Promise<void>;
  setTrack(kind: 'audio' | 'sub', id: number | null): Promise<void>;
  setSubDelay(delaySec: number): Promise<void>;
  setSubStyle(scale: number, pos: number, bg: boolean): Promise<void>;
  stop(): Promise<void>;
  getStats(): Promise<MpvStatsSnapshot | null>;
}

interface TauriInternals {
  invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

function getTauriInvoke(): TauriInternals['invoke'] | null {
  if (typeof window === 'undefined') return null;
  const internals = (window as unknown as { __TAURI_INTERNALS__?: TauriInternals })
    .__TAURI_INTERNALS__;
  return typeof internals?.invoke === 'function' ? internals.invoke : null;
}

export function isTauriRuntime(): boolean {
  return getTauriInvoke() !== null;
}

let lastOpenKeyboardAt = 0;
let steamKeyboardRequested = false;

export async function openSteamKeyboard(): Promise<void> {
  const invoke = getTauriInvoke();
  if (!invoke) return;
  const now = Date.now();
  if (now - lastOpenKeyboardAt < 900) return;
  lastOpenKeyboardAt = now;
  steamKeyboardRequested = true;
  await invoke('open_steam_keyboard').catch(() => {});
}

export async function closeSteamKeyboard(): Promise<void> {
  const invoke = getTauriInvoke();
  if (!invoke) return;
  lastOpenKeyboardAt = 0;
  steamKeyboardRequested = false;
  await invoke('close_steam_keyboard').catch(() => {});
}

export async function closeSteamKeyboardIfOpen(): Promise<void> {
  if (!steamKeyboardRequested) return;
  await closeSteamKeyboard();
}

export async function writeClientLog(
  level: string,
  scope: string,
  message: string
): Promise<void> {
  const invoke = getTauriInvoke();
  if (!invoke) return;
  await invoke('client_log', { level, scope, message }).catch(() => {});
}

export async function getMpvLastError(): Promise<string> {
  const invoke = getTauriInvoke();
  if (!invoke) return '';
  try {
    return (await invoke<string>('mpv_get_last_error')) || '';
  } catch {
    return '';
  }
}

export async function collectDiagnosticLogs(): Promise<{
  saved_path: string;
  text: string;
} | null> {
  const invoke = getTauriInvoke();
  if (!invoke) return null;
  try {
    return await invoke<{ saved_path: string; text: string }>('collect_diagnostic_logs');
  } catch {
    return null;
  }
}

export interface NativeGamepadSnapshot {
  connected_count: number;
  buttons_mask: number;
  lx: number;
  ly: number;
  rx: number;
  ry: number;
  lt: number;
  rt: number;
  names: string[];
}

export async function getNativeGamepadState(): Promise<NativeGamepadSnapshot | null> {
  const invoke = getTauriInvoke();
  if (!invoke) return null;
  try {
    return await invoke<NativeGamepadSnapshot>('gamepad_get_native_state');
  } catch {
    return null;
  }
}

export function createMpvBackend(): IPlayerBackend | null {
  const invoke = getTauriInvoke();
  if (!invoke) return null;

  return {
    kind: 'mpv',
    load: (url, startSec) => invoke('mpv_load', { url, startSec }),
    setPaused: (paused) => invoke('mpv_set_paused', { paused }),
    seek: (seconds, absolute) => invoke('mpv_seek', { seconds, absolute }),
    setVolume: (volume) => invoke('mpv_set_volume', { volume: volume * 100 }),
    setBrightness: (brightness) => invoke('mpv_set_brightness', { brightness }),
    setSpeed: (speed) => invoke('mpv_set_speed', { speed }),
    setTrack: (kind, id) => invoke('mpv_set_track', { kind, id }),
    setSubDelay: (delaySec) => invoke('mpv_set_sub_delay', { delaySec }),
    setSubStyle: (scale, pos, bg) => invoke('mpv_set_sub_style', { scale, pos, bg }),
    stop: () => invoke('mpv_stop'),
    getStats: () => invoke<MpvStatsSnapshot | null>('mpv_get_stats'),
  };
}
