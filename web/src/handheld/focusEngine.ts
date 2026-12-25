import { openSteamKeyboard } from '../lib/playerBackend';

export type FocusDirection = 'up' | 'down' | 'left' | 'right';

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function isVisible(el: HTMLElement): boolean {
  if (el.offsetParent === null) {
    const style = window.getComputedStyle(el);
    if (style.position !== 'fixed' && style.position !== 'sticky') {
      return false;
    }
  }
  const style = window.getComputedStyle(el);
  if (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 2 && rect.height > 2;
}

/**
 * Resolve the active focus boundary:
 * 1. Topmost [data-focus-trap="true"] element (modals, player drawers)
 * 2. Active [data-focus-scope="player-hud"] if visible
 * 3. Document body
 */
export function getActiveFocusScope(): HTMLElement | null {
  if (typeof document === 'undefined') return null;

  const traps = Array.from(document.querySelectorAll<HTMLElement>('[data-focus-trap="true"]')).filter(
    isVisible
  );
  if (traps.length > 0) {
    return traps[traps.length - 1];
  }

  const hudScope = document.querySelector<HTMLElement>('[data-focus-scope="player-hud"]');
  if (hudScope && isVisible(hudScope)) {
    return hudScope;
  }

  return document.body;
}

export function getFocusableElements(scope: HTMLElement | null = getActiveFocusScope()): HTMLElement[] {
  if (!scope) return [];
  return Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.dataset.gpSkip === 'true') return false;
    return isVisible(el);
  });
}

export function focusElement(el: HTMLElement | null): boolean {
  if (!el) return false;
  try {
    el.focus({ preventScroll: true });
    if (el.dataset.scrollTop === 'true' || el.closest('[data-scroll-top="true"]') || el.closest('header')) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      el.scrollIntoView({
        block: 'nearest',
        inline: 'nearest',
        behavior: 'smooth',
      });
    }
    return true;
  } catch {
    return false;
  }
}

export function focusFirstInScope(scope: HTMLElement | null = getActiveFocusScope()): boolean {
  if (!scope) return false;
  const preferred = scope.querySelector<HTMLElement>('[data-autofocus="true"]');
  if (preferred && isVisible(preferred)) {
    return focusElement(preferred);
  }
  const items = getFocusableElements(scope);
  if (items.length === 0) return false;
  return focusElement(items[0]);
}

function getCenter(rect: DOMRect) {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

/**
 * Spatial 2D navigation: scores candidates in the requested direction,
 * heavily favoring alignment along the movement axis.
 */
export function getActiveFocusCandidates(): HTMLElement[] {
  if (typeof document === 'undefined') return [];

  const traps = Array.from(document.querySelectorAll<HTMLElement>('[data-focus-trap="true"]')).filter(
    isVisible
  );
  if (traps.length > 0) {
    return getFocusableElements(traps[traps.length - 1]);
  }

  const hudScopes = Array.from(
    document.querySelectorAll<HTMLElement>('[data-focus-scope="player-hud"]')
  ).filter(isVisible);
  if (hudScopes.length > 0) {
    const seen = new Set<HTMLElement>();
    const out: HTMLElement[] = [];
    for (const s of hudScopes) {
      for (const el of getFocusableElements(s)) {
        if (!seen.has(el)) {
          seen.add(el);
          out.push(el);
        }
      }
    }
    return out;
  }

  return getFocusableElements(document.body);
}

export function moveFocusSpatial(direction: FocusDirection): boolean {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.inputMode = 'gamepad';
  }
  const candidates = getActiveFocusCandidates();
  if (candidates.length === 0) return false;

  const active = document.activeElement as HTMLElement | null;
  if (!active || !candidates.includes(active)) {
    const preferred = candidates.find((el) => el.dataset.autofocus === 'true');
    return focusElement(preferred || candidates[0]);
  }

  const originRect = active.getBoundingClientRect();
  const origin = getCenter(originRect);

  let best: HTMLElement | null = null;
  let bestScore = Infinity;

  for (const el of candidates) {
    if (el === active) continue;
    const rect = el.getBoundingClientRect();
    const target = getCenter(rect);

    const dx = target.x - origin.x;
    const dy = target.y - origin.y;

    let primary = 0;
    let secondary = 0;
    let inDirection = false;
    let overlaps = false;

    if (direction === 'left') {
      inDirection = dx < -4;
      primary = -dx;
      secondary = Math.abs(dy);
      overlaps = rect.bottom > originRect.top + 4 && rect.top < originRect.bottom - 4;
    } else if (direction === 'right') {
      inDirection = dx > 4;
      primary = dx;
      secondary = Math.abs(dy);
      overlaps = rect.bottom > originRect.top + 4 && rect.top < originRect.bottom - 4;
    } else if (direction === 'up') {
      inDirection = dy < -4;
      primary = -dy;
      secondary = Math.abs(dx);
      overlaps = rect.right > originRect.left + 4 && rect.left < originRect.right - 4;
    } else if (direction === 'down') {
      inDirection = dy > 4;
      primary = dy;
      secondary = Math.abs(dx);
      overlaps = rect.right > originRect.left + 4 && rect.left < originRect.right - 4;
    }

    if (!inDirection) continue;

    // Prioritize elements in the nearest band along the primary axis so UP/DOWN never skips a row
    // (e.g. from TopNav straight past the Hero Play button into lower shelves).
    const crossWeight = overlaps ? 0.55 : direction === 'up' || direction === 'down' ? 0.85 : 2.6;
    const primaryWeight = direction === 'up' || direction === 'down' ? 2.4 : 1.0;
    const score = primary * primaryWeight + secondary * crossWeight;

    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }

  if (best) {
    return focusElement(best);
  }
  return false;
}

/**
 * Jump multiple items inside the nearest horizontal scroll container (LT/RT in shelves).
 */
export function jumpInHorizontalRow(dir: -1 | 1, step = 4): boolean {
  const active = document.activeElement as HTMLElement | null;
  if (!active) return false;
  const row = active.closest<HTMLElement>('[data-focus-row="true"]');
  if (!row) return false;
  const items = getFocusableElements(row);
  const idx = items.indexOf(active);
  if (idx === -1) return false;
  const targetIdx = Math.max(0, Math.min(items.length - 1, idx + dir * step));
  if (targetIdx === idx) return false;
  return focusElement(items[targetIdx]);
}

/**
 * Click the currently focused element (A button).
 */
export function activateFocusedElement(): boolean {
  const candidates = getActiveFocusCandidates();
  const active = document.activeElement as HTMLElement | null;
  if (!active || !candidates.includes(active) || !isVisible(active)) {
    const preferred = candidates.find((el) => el.dataset.autofocus === 'true');
    return focusElement(preferred || candidates[0] || null);
  }
  const tag = active.tagName.toLowerCase();
  if (tag === 'select') {
    active.click();
    return true;
  }
  if (tag === 'input' || tag === 'textarea') {
    if (tag === 'input') {
      const input = active as HTMLInputElement;
      if (input.type === 'range') {
        return false;
      }
      if (input.type === 'checkbox' || input.type === 'radio') {
        input.click();
        return true;
      }
    }
    active.focus({ preventScroll: true });
    void openSteamKeyboard();
    return true;
  }
  active.click();
  return true;
}

/**
 * Adjust a focused range input slider using Left/Right D-pad.
 */
export function adjustFocusedRange(dir: -1 | 1): boolean {
  const active = document.activeElement as HTMLElement | null;
  if (!active || active.tagName.toLowerCase() !== 'input') return false;
  const input = active as HTMLInputElement;
  if (input.type !== 'range') return false;

  const min = Number(input.min || 0);
  const max = Number(input.max || 100);
  const stepAttr = Number(input.step || 1);
  const current = Number(input.value || 0);
  const next = Math.max(min, Math.min(max, Number((current + dir * stepAttr).toFixed(4))));
  if (next === current) return false;

  const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  if (nativeSetter) {
    nativeSetter.call(input, String(next));
  } else {
    input.value = String(next);
  }
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}
