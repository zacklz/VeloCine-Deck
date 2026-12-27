import { useEffect, useMemo } from 'react';
import { triggerTopBack } from '../lib/backNav';
import { closeSteamKeyboard, closeSteamKeyboardIfOpen } from '../lib/playerBackend';
import {
  activateFocusedElement,
  adjustFocusedRange,
  focusFirstInScope,
  jumpInHorizontalRow,
  moveFocusSpatial,
} from './focusEngine';
import { getAxesState, startGamepadPolling, useGamepadHandler } from './gamepadManager';
import { GamepadHintBar } from './GamepadHintBar';
import { initInputModeListeners, setInputMode, subscribeInputMode } from './inputMode';
import type { GamepadBrowseAction, GamepadHintItem } from './types';

export type BrowsePageKind = 'login' | 'home' | 'library' | 'search' | 'detail';

interface GamepadControllerProps {
  page: BrowsePageKind;
  playerOpen: boolean;
  hasGlobalModal: boolean;
  onGoHome: () => void;
  onOpenSettings: () => void;
  onOpenProbe: () => void;
  onFocusSearch: () => void;
}

export function emitGamepadBrowseAction(action: GamepadBrowseAction): void {
  window.dispatchEvent(new CustomEvent<GamepadBrowseAction>('vc-gamepad-action', { detail: action }));
}

export function useGamepadBrowseAction(
  handler: (action: GamepadBrowseAction) => void,
  enabled = true
): void {
  useEffect(() => {
    if (!enabled) return;
    const listener = (e: Event) => {
      const action = (e as CustomEvent<GamepadBrowseAction>).detail;
      if (action) handler(action);
    };
    window.addEventListener('vc-gamepad-action', listener);
    return () => window.removeEventListener('vc-gamepad-action', listener);
  }, [handler, enabled]);
}

export function GamepadController({
  page,
  playerOpen,
  hasGlobalModal,
  onGoHome,
  onOpenSettings,
  onOpenProbe,
  onFocusSearch,
}: GamepadControllerProps) {
  useEffect(() => {
    const cleanupInput = initInputModeListeners();
    const cleanupPoll = startGamepadPolling();
    const unsubMode = subscribeInputMode((mode) => {
      if (mode === 'gamepad') {
        const active = document.activeElement as HTMLElement | null;
        if (!active || active === document.body || active === document.documentElement) {
          focusFirstInScope();
        }
      }
    });
    return () => {
      cleanupInput();
      cleanupPoll();
      unsubMode();
    };
  }, []);

  // Close any open virtual keyboard & re-focus primary target when switching pages/modals
  useEffect(() => {
    void closeSteamKeyboardIfOpen();
    if (playerOpen) return;
    if (document.documentElement.dataset.inputMode !== 'gamepad') return;
    const t = window.setTimeout(() => {
      focusFirstInScope();
    }, 80);
    return () => window.clearTimeout(t);
  }, [page, hasGlobalModal, playerOpen]);

  // Keyboard arrow-key navigation fallback (for Steam Input templates sending Arrow keys)
  useEffect(() => {
    if (playerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const isTextInput = tag === 'input' || tag === 'textarea';

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setInputMode('gamepad');
        moveFocusSpatial('up');
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setInputMode('gamepad');
        moveFocusSpatial('down');
      } else if (e.key === 'ArrowLeft' && !isTextInput) {
        e.preventDefault();
        setInputMode('gamepad');
        if (!adjustFocusedRange(-1)) moveFocusSpatial('left');
      } else if (e.key === 'ArrowRight' && !isTextInput) {
        e.preventDefault();
        setInputMode('gamepad');
        if (!adjustFocusedRange(1)) moveFocusSpatial('right');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [playerOpen]);

  // Smooth Right Stick vertical scrolling in browse / modal mode
  useEffect(() => {
    if (playerOpen) return;
    let raf = 0;
    const findScrollTarget = (): HTMLElement | Window => {
      const trap = Array.from(
        document.querySelectorAll<HTMLElement>('[data-focus-trap="true"]')
      ).pop();
      if (!trap) return window;

      // Prefer designated scrollable areas (e.g. log viewer <pre>, modal body) deepest first
      const designated = Array.from(
        trap.querySelectorAll<HTMLElement>('[data-gamepad-scroll="true"]')
      ).reverse();
      for (const el of designated) {
        if (el.scrollHeight > el.clientHeight + 4) {
          return el;
        }
      }
      if (trap.scrollHeight > trap.clientHeight + 4) {
        return trap;
      }
      // Fallback: find any overflow-y scrollable descendant inside the modal
      const children = Array.from(trap.querySelectorAll<HTMLElement>('div, pre, ul, section'));
      for (const el of children) {
        if (el.scrollHeight <= el.clientHeight + 4) continue;
        const oy = window.getComputedStyle(el).overflowY;
        if (oy === 'auto' || oy === 'scroll') {
          return el;
        }
      }
      return trap;
    };
    const step = () => {
      const axes = getAxesState();
      if (axes.connected && Math.abs(axes.ry) > 0.15) {
        const scrollTarget = findScrollTarget();
        const delta = axes.ry * 18;
        if (scrollTarget === window) {
          window.scrollBy({ top: delta, behavior: 'instant' as ScrollBehavior });
        } else {
          (scrollTarget as HTMLElement).scrollTop += delta;
        }
      }
      raf = window.requestAnimationFrame(step);
    };
    raf = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(raf);
  }, [playerOpen]);

  useGamepadHandler(
    (e) => {
      const { button, phase, wasLong } = e;

      if (phase === 'press' || phase === 'repeat') {
        if (button === 'UP') {
          moveFocusSpatial('up');
          return true;
        }
        if (button === 'DOWN') {
          moveFocusSpatial('down');
          return true;
        }
        if (button === 'LEFT') {
          if (!adjustFocusedRange(-1)) {
            moveFocusSpatial('left');
          }
          return true;
        }
        if (button === 'RIGHT') {
          if (!adjustFocusedRange(1)) {
            moveFocusSpatial('right');
          }
          return true;
        }
        if (button === 'LB') {
          emitGamepadBrowseAction('lb');
          return true;
        }
        if (button === 'RB') {
          emitGamepadBrowseAction('rb');
          return true;
        }
      }

      if (phase === 'release' && !wasLong) {
        if (button === 'A') {
          activateFocusedElement();
          return true;
        }
        if (button === 'B') {
          const active = document.activeElement as HTMLElement | null;
          const tag = active?.tagName?.toLowerCase();
          if (tag === 'input' || tag === 'textarea') {
            void closeSteamKeyboard();
            if (hasGlobalModal || page !== 'home') {
              active?.blur();
            }
            return true;
          }
          // Never exit app on home page with no modal open
          if (hasGlobalModal || page !== 'home') {
            triggerTopBack();
          }
          return true;
        }
        if (button === 'LT') {
          if (!jumpInHorizontalRow(-1, 4)) {
            window.scrollBy({ top: -window.innerHeight * 0.75, behavior: 'smooth' });
          }
          return true;
        }
        if (button === 'RT') {
          if (!jumpInHorizontalRow(1, 4)) {
            window.scrollBy({ top: window.innerHeight * 0.75, behavior: 'smooth' });
          }
          return true;
        }
        if (button === 'X') {
          emitGamepadBrowseAction('x');
          return true;
        }
        if (button === 'Y') {
          if (!hasGlobalModal && page !== 'login') {
            onFocusSearch();
          }
          return true;
        }
        if (button === 'MENU') {
          if (!hasGlobalModal && page !== 'login') {
            onOpenSettings();
          }
          return true;
        }
        if (button === 'VIEW') {
          if (!hasGlobalModal && page !== 'login') {
            if (page === 'home') {
              onOpenProbe();
            } else {
              onGoHome();
            }
          }
          return true;
        }
        if (button === 'L3') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
          return true;
        }
        if (button === 'R3') {
          emitGamepadBrowseAction('r3');
          return true;
        }
      }

      return false;
    },
    !playerOpen
  );

  const hints = useMemo<GamepadHintItem[]>(() => {
    if (playerOpen) return [];
    if (hasGlobalModal) {
      return [
        { key: 'A', label: '确认' },
        { key: 'B', label: '关闭' },
        { key: 'LB/RB', label: '切标签' },
        { key: 'RS', label: '滚动' },
      ];
    }
    if (page === 'login') {
      return [
        { key: 'A', label: '确认' },
        { key: 'D-Pad', label: '移动' },
      ];
    }
    if (page === 'home') {
      return [
        { key: 'A', label: '进入' },
        { key: 'LB/RB', label: '切轮播' },
        { key: 'X', label: '刷新' },
        { key: 'Y', label: '搜索' },
        { key: '⧉', label: '自检' },
        { key: '☰', label: '设置' },
      ];
    }
    if (page === 'library') {
      return [
        { key: 'A', label: '进入' },
        { key: 'B', label: '返回' },
        { key: 'LB/RB', label: '翻页' },
        { key: 'X', label: '排序' },
        { key: 'Y', label: '搜索' },
      ];
    }
    if (page === 'detail') {
      return [
        { key: 'A', label: '播放' },
        { key: 'B', label: '返回' },
        { key: 'LB/RB', label: '切季' },
        { key: 'X', label: '收藏' },
        { key: 'Y', label: '搜索' },
      ];
    }
    return [
      { key: 'A', label: '进入' },
      { key: 'B', label: '返回' },
      { key: 'Y', label: '搜索' },
    ];
  }, [page, playerOpen, hasGlobalModal]);

  return <GamepadHintBar hints={hints} />;
}
