import { useEffect, useRef } from 'react';

interface BackLayerEntry {
  id: number;
  onBack: () => void;
}

const stack: BackLayerEntry[] = [];
let nextId = 1;
let initialized = false;
let ignoreNextPopCount = 0;
let pendingPopCount = 0;
let popFlushTimer: number | null = null;

function ensureInitialized(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  try {
    const current = window.history.state;
    if (!current || typeof current !== 'object' || !('vcRoot' in current || 'vcLayerId' in current)) {
      window.history.replaceState({ ...(current && typeof current === 'object' ? current : {}), vcRoot: true }, '');
    }
  } catch {
    // ignore restricted history environments
  }

  window.addEventListener('popstate', () => {
    if (ignoreNextPopCount > 0) {
      ignoreNextPopCount -= 1;
      return;
    }
    const top = stack.pop();
    if (top) {
      top.onBack();
    }
  });
}

function schedulePendingPop(): void {
  if (popFlushTimer !== null) return;
  popFlushTimer = window.setTimeout(() => {
    popFlushTimer = null;
    if (pendingPopCount <= 0) return;
    const count = pendingPopCount;
    pendingPopCount = 0;
    ignoreNextPopCount += 1;
    try {
      window.history.go(-count);
    } catch {
      ignoreNextPopCount = Math.max(0, ignoreNextPopCount - 1);
    }
  }, 0);
}

export function pushBackLayer(onBack: () => void): number {
  ensureInitialized();
  const id = nextId++;

  if (typeof window !== 'undefined') {
    // Reuse a pending popped history slot (e.g. CompatDialog closing while PlayerOverlay opens in the same tick)
    if (pendingPopCount > 0) {
      pendingPopCount -= 1;
      try {
        window.history.replaceState({ vcLayerId: id }, '');
      } catch {
        // ignore
      }
    } else {
      try {
        window.history.pushState({ vcLayerId: id }, '');
      } catch {
        // ignore
      }
    }
  }

  stack.push({ id, onBack });
  return id;
}

export function removeBackLayer(id: number): void {
  const idx = stack.findIndex((entry) => entry.id === id);
  if (idx === -1) return; // Already popped by browser popstate / edge swipe
  stack.splice(idx, 1);
  if (typeof window !== 'undefined') {
    pendingPopCount += 1;
    schedulePendingPop();
  }
}

export function triggerTopBack(): boolean {
  if (stack.length === 0) return false;
  if (typeof window !== 'undefined') {
    window.history.back();
    return true;
  }
  const top = stack.pop();
  top?.onBack();
  return true;
}

export function unwindBackLayers(ids: number[]): void {
  if (ids.length === 0) return;
  const idSet = new Set(ids);
  let removed = 0;
  for (let i = stack.length - 1; i >= 0; i--) {
    if (idSet.has(stack[i].id)) {
      stack.splice(i, 1);
      removed += 1;
    }
  }
  if (removed > 0 && typeof window !== 'undefined') {
    pendingPopCount += removed;
    schedulePendingPop();
  }
}

export function clearAllBackLayers(): void {
  const count = stack.length;
  stack.length = 0;
  if (count > 0 && typeof window !== 'undefined') {
    pendingPopCount += count;
    schedulePendingPop();
  }
}

export function useBackLayer(active: boolean, onBack: () => void): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!active) return;
    const id = pushBackLayer(() => onBackRef.current());
    return () => {
      removeBackLayer(id);
    };
  }, [active]);
}
