import { useEffect, useRef } from 'react';
import { setInputMode } from './inputMode';
import type { GamepadAxesState, GamepadButton, GamepadButtonEvent, GamepadHandler } from './types';

/**
 * W3C Standard Gamepad button index mapping (Xbox / SteamOS / ROG Ally / Steam Deck)
 */
const STANDARD_BUTTON_MAP: Partial<Record<number, GamepadButton>> = {
  0: 'A',
  1: 'B',
  2: 'X',
  3: 'Y',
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

function dispatch(event: GamepadButtonEvent): void {
  setInputMode('gamepad');
  for (let i = handlerStack.length - 1; i >= 0; i -= 1) {
    const consumed = handlerStack[i](event);
    if (consumed) break;
  }
}

function getActiveGamepad(): Gamepad | null {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
    return null;
  }
  const pads = navigator.getGamepads();
  if (!pads) return null;
  // Prefer a standard-mapped connected gamepad
  for (const pad of pads) {
    if (pad && pad.connected && pad.mapping === 'standard') {
      return pad;
    }
  }
  for (const pad of pads) {
    if (pad && pad.connected) {
      return pad;
    }
  }
  return null;
}

function poll(): void {
  const now = performance.now();
  const pad = getActiveGamepad();

  if (!pad) {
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

  axesState.connected = true;
  const rawLx = pad.axes[0] ?? 0;
  const rawLy = pad.axes[1] ?? 0;
  const rawRx = pad.axes[2] ?? 0;
  const rawRy = pad.axes[3] ?? 0;
  axesState.lx = applyDeadzone(rawLx);
  axesState.ly = applyDeadzone(rawLy);
  axesState.rx = applyDeadzone(rawRx);
  axesState.ry = applyDeadzone(rawRy);
  axesState.lt = pad.buttons[6]?.value ?? 0;
  axesState.rt = pad.buttons[7]?.value ?? 0;

  const pressedNow = new Set<GamepadButton>();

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
  rafId = window.requestAnimationFrame(poll);
  return () => {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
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
