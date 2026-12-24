import { useEffect, useState } from 'react';
import { isTauriRuntime } from '../lib/playerBackend';
import type { InputMode } from './types';

let currentMode: InputMode = isTauriRuntime() ? 'gamepad' : 'pointer';
const listeners = new Set<(mode: InputMode) => void>();
let initialized = false;
let lastPointerX: number | null = null;
let lastPointerY: number | null = null;

function applyModeToDom(mode: InputMode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.inputMode = mode;
}

export function getInputMode(): InputMode {
  return currentMode;
}

export function setInputMode(next: InputMode): void {
  if (currentMode === next) return;
  currentMode = next;
  applyModeToDom(next);
  listeners.forEach((fn) => fn(next));
}

export function subscribeInputMode(listener: (mode: InputMode) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function initInputModeListeners(): () => void {
  if (typeof window === 'undefined' || initialized) {
    return () => {};
  }
  initialized = true;
  applyModeToDom(currentMode);

  const onPointerDown = () => {
    if (currentMode === 'gamepad') {
      setInputMode('pointer');
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    if (lastPointerX === null || lastPointerY === null) {
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
      return;
    }
    const dist = Math.hypot(e.clientX - lastPointerX, e.clientY - lastPointerY);
    if (dist >= 10) {
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
      if (currentMode === 'gamepad') {
        setInputMode('pointer');
      }
    }
  };

  const onTouchStart = () => {
    if (currentMode === 'gamepad') {
      setInputMode('pointer');
    }
  };

  const onWheel = () => {
    if (currentMode === 'gamepad') {
      setInputMode('pointer');
    }
  };

  window.addEventListener('pointerdown', onPointerDown, { passive: true });
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('touchstart', onTouchStart, { passive: true });
  window.addEventListener('wheel', onWheel, { passive: true });

  return () => {
    window.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('touchstart', onTouchStart);
    window.removeEventListener('wheel', onWheel);
    initialized = false;
  };
}

export function useInputMode(): InputMode {
  const [mode, setMode] = useState<InputMode>(currentMode);

  useEffect(() => {
    setMode(currentMode);
    return subscribeInputMode(setMode);
  }, []);

  return mode;
}
