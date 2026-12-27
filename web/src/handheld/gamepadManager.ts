import { useEffect, useRef } from 'react';
import { logClientEvent } from '../lib/logger';
import {
  getNativeGamepadState,
  isTauriRuntime,
  type NativeGamepadSnapshot,
} from '../lib/playerBackend';
import { setInputMode } from './inputMode';
import type { GamepadAxesState, GamepadButton, GamepadButtonEvent, GamepadHandler } from './types';

/**
 * W3C Standard Gamepad button index mapping (Xbox / SteamOS / Steam Deck)
 */
const STANDARD_BUTTON_MAP: Partial<Record<number, GamepadButton>> = {
  0: 'A',
  1: 'B',
  2: 'Y',
  3: 'X',
  4: 'LB',
  5: 'RB',
  6: 'LT',
  7: 'RT',
  8: 'VIEW',
  9: 'MENU',
  10: 'L3',
  11: 'R3',
  12: 'UP',
  13: 'DOWN',
  14: 'LEFT',
  15: 'RIGHT',
};

/**
 * Native Linux /dev/input/js* bitmask mapping from Rust backend
 */
const NATIVE_BIT_MAP: Array<[number, GamepadButton]> = [
  [1 << 0, 'A'],
  [1 << 1, 'B'],
  [1 << 2, 'X'],
  [1 << 3, 'Y'],
  [1 << 4, 'LB'],
  [1 << 5, 'RB'],
  [1 << 6, 'LT'],
  [1 << 7, 'RT'],
  [1 << 8, 'VIEW'],
  [1 << 9, 'MENU'],
  [1 << 10, 'L3'],
  [1 << 11, 'R3'],
  [1 << 12, 'UP'],
  [1 << 13, 'DOWN'],
  [1 << 14, 'LEFT'],
  [1 << 15, 'RIGHT'],
];

const REPEAT_BUTTONS = new Set<GamepadButton>(['UP', 'DOWN', 'LEFT', 'RIGHT', 'LB', 'RB']);
const STICK_DEADZONE = 0.28;
const TRIGGER_THRESHOLD = 0.45;
const REPEAT_INITIAL_MS = 380;
const REPEAT_INTERVAL_MS = 110;
const LONG_PRESS_MS = 320;

interface HoldState {
  pressed: boolean;
  pressedAt: number;
  lastRepeatAt: number;
  longFired: boolean;
}

const handlerStack: GamepadHandler[] = [];
let rafId: number | null = null;
let started = false;
let lastWebPadSig = '';
let nativeSnap: NativeGamepadSnapshot | null = null;
let nativePollInFlight = false;
let nativePollTimer: number | null = null;

const buttonStates = new Map<GamepadButton, HoldState>();
const axesState: GamepadAxesState = {
  lx: 0,
  ly: 0,
  rx: 0,
  ry: 0,
  lt: 0,
  rt: 0,
  connected: false,
};

function getHoldState(btn: GamepadButton): HoldState {
  let state = buttonStates.get(btn);
  if (!state) {
    state = { pressed: false, pressedAt: 0, lastRepeatAt: 0, longFired: false };
    buttonStates.set(btn, state);
  }
  return state;
}

function applyDeadzone(value: number, dz = STICK_DEADZONE): number {
  const abs = Math.abs(value);
  if (abs < dz) return 0;
  return ((abs - dz) / (1 - dz)) * Math.sign(value);
}

function pickMaxMagnitude(a: number, b: number): number {
  return Math.abs(b) > Math.abs(a) ? b : a;
}

function dispatch(event: GamepadButtonEvent): void {
  setInputMode('gamepad');
  for (let i = handlerStack.length - 1; i >= 0; i -= 1) {
    const consumed = handlerStack[i](event);
    if (consumed) break;
  }
}

function getConnectedWebGamepads(): Gamepad[] {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
    return [];
  }
  const pads = navigator.getGamepads();
  if (!pads) return [];
  const out: Gamepad[] = [];
  for (const pad of pads) {
    if (pad && pad.connected) {
      out.push(pad);
    }
  }
  const sig = out.map((p) => `${p.index}:${p.id}(${p.mapping})`).join(' | ');
  if (sig !== lastWebPadSig) {
    lastWebPadSig = sig;
    logClientEvent('info', 'gamepad', `Web Gamepads (${out.length}): ${sig || '(none)'}`);
  }
  return out;
}

function refreshNativeGamepad(): void {
  if (!isTauriRuntime() || nativePollInFlight) return;
  nativePollInFlight = true;
  void getNativeGamepadState()
    .then((snap) => {
      if (snap) nativeSnap = snap;
    })
    .finally(() => {
      nativePollInFlight = false;
    });
}

function poll(): void {
  const now = performance.now();
  const webPads = getConnectedWebGamepads();
  const hasNative = Boolean(nativeSnap && nativeSnap.connected_count > 0);

  if (webPads.length === 0 && !hasNative) {
    axesState.connected = false;
    axesState.lx = 0;
    axesState.ly = 0;
    axesState.rx = 0;
    axesState.ry = 0;
    axesState.lt = 0;
    axesState.rt = 0;
    rafId = window.requestAnimationFrame(poll);
    return;
  }

  let rawLx = 0;
  let rawLy = 0;
  let rawRx = 0;
  let rawRy = 0;
  let rawLt = 0;
  let rawRt = 0;
  const pressedNow = new Set<GamepadButton>();

  // 1. Merge ALL connected W3C Web Gamepads (never lock onto an idle pads[0] ghost slot!)
  for (const pad of webPads) {
    rawLx = pickMaxMagnitude(rawLx, pad.axes[0] ?? 0);
    rawLy = pickMaxMagnitude(rawLy, pad.axes[1] ?? 0);
    rawRx = pickMaxMagnitude(rawRx, pad.axes[2] ?? 0);
    rawRy = pickMaxMagnitude(rawRy, pad.axes[3] ?? 0);
    rawLt = Math.max(rawLt, pad.buttons[6]?.value ?? 0);
    rawRt = Math.max(rawRt, pad.buttons[7]?.value ?? 0);

    for (const [idxStr, btn] of Object.entries(STANDARD_BUTTON_MAP)) {
      if (!btn) continue;
      const idx = Number(idxStr);
      const b = pad.buttons[idx];
      if (!b) continue;
      const isTrigger = btn === 'LT' || btn === 'RT';
      const down = isTrigger ? b.value >= TRIGGER_THRESHOLD || b.pressed : b.pressed;
      if (down) {
        pressedNow.add(btn);
      }
    }

    // Non-standard raw Linux Xbox 360 D-pad hat axes fallback
    if (pad.mapping !== 'standard' && pad.axes.length >= 8) {
      if ((pad.axes[6] ?? 0) < -0.5) pressedNow.add('LEFT');
      if ((pad.axes[6] ?? 0) > 0.5) pressedNow.add('RIGHT');
      if ((pad.axes[7] ?? 0) < -0.5) pressedNow.add('UP');
      if ((pad.axes[7] ?? 0) > 0.5) pressedNow.add('DOWN');
    }
  }

  // 2. Merge native Linux /dev/input/js* snapshot (idempotent Set union -> zero double-fires!)
  if (nativeSnap && nativeSnap.connected_count > 0) {
    rawLx = pickMaxMagnitude(rawLx, nativeSnap.lx);
    rawLy = pickMaxMagnitude(rawLy, nativeSnap.ly);
    rawRx = pickMaxMagnitude(rawRx, nativeSnap.rx);
    rawRy = pickMaxMagnitude(rawRy, nativeSnap.ry);
    rawLt = Math.max(rawLt, nativeSnap.lt);
    rawRt = Math.max(rawRt, nativeSnap.rt);
    const mask = nativeSnap.buttons_mask;
    if (mask !== 0) {
      for (const [bit, btn] of NATIVE_BIT_MAP) {
        if ((mask & bit) !== 0) {
          pressedNow.add(btn);
        }
      }
    }
  }

  axesState.connected = true;
  axesState.lx = applyDeadzone(rawLx);
  axesState.ly = applyDeadzone(rawLy);
  axesState.rx = applyDeadzone(rawRx);
  axesState.ry = applyDeadzone(rawRy);
  axesState.lt = rawLt;
  axesState.rt = rawRt;

  // Merge Left Stick directions into virtual D-pad buttons when pushed past threshold
  const stickDirThreshold = 0.55;
  if (axesState.ly < -stickDirThreshold) pressedNow.add('UP');
  if (axesState.ly > stickDirThreshold) pressedNow.add('DOWN');
  if (axesState.lx < -stickDirThreshold) pressedNow.add('LEFT');
  if (axesState.lx > stickDirThreshold) pressedNow.add('RIGHT');

  // If Right Stick moves noticeably, switch to gamepad mode for seamless visual feedback
  if (Math.abs(axesState.rx) > 0.25 || Math.abs(axesState.ry) > 0.25) {
    setInputMode('gamepad');
  }

  const allButtons = Object.values(STANDARD_BUTTON_MAP) as GamepadButton[];
  for (const btn of allButtons) {
    const state = getHoldState(btn);
    const down = pressedNow.has(btn);

    if (down && !state.pressed) {
      state.pressed = true;
      state.pressedAt = now;
      state.lastRepeatAt = now;
      state.longFired = false;
      dispatch({ button: btn, phase: 'press', timestamp: now });
    } else if (down && state.pressed) {
      const heldMs = now - state.pressedAt;
      if (!state.longFired && heldMs >= LONG_PRESS_MS) {
        state.longFired = true;
        dispatch({ button: btn, phase: 'long', timestamp: now });
      }
      if (REPEAT_BUTTONS.has(btn) && heldMs >= REPEAT_INITIAL_MS) {
        if (now - state.lastRepeatAt >= REPEAT_INTERVAL_MS) {
          state.lastRepeatAt = now;
          dispatch({ button: btn, phase: 'repeat', timestamp: now });
        }
      }
    } else if (!down && state.pressed) {
      const wasLong = state.longFired;
      state.pressed = false;
      state.longFired = false;
      dispatch({ button: btn, phase: 'release', wasLong, timestamp: now });
    }
  }

  rafId = window.requestAnimationFrame(poll);
}

export function startGamepadPolling(): () => void {
  if (typeof window === 'undefined' || started) {
    return () => {};
  }
  started = true;
  if (isTauriRuntime()) {
    refreshNativeGamepad();
    nativePollTimer = window.setInterval(refreshNativeGamepad, 16);
  }
  rafId = window.requestAnimationFrame(poll);
  return () => {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (nativePollTimer !== null) {
      window.clearInterval(nativePollTimer);
      nativePollTimer = null;
    }
    started = false;
  };
}

export function getAxesState(): GamepadAxesState {
  return axesState;
}

export function pushGamepadHandler(handler: GamepadHandler): () => void {
  handlerStack.push(handler);
  return () => {
    const idx = handlerStack.lastIndexOf(handler);
    if (idx !== -1) {
      handlerStack.splice(idx, 1);
    }
  };
}

export function useGamepadHandler(handler: GamepadHandler, enabled = true): void {
  const ref = useRef(handler);
  ref.current = handler;

  useEffect(() => {
    if (!enabled) return;
    return pushGamepadHandler((event) => ref.current(event));
  }, [enabled]);
}
