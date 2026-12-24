import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

let deferredPromptEvent: BeforeInstallPromptEvent | null = null;
const promptListeners = new Set<() => void>();
let globalBound = false;

function notifyListeners(): void {
  promptListeners.forEach((fn) => fn());
}

function bindGlobalInstallEvents(): void {
  if (globalBound || typeof window === 'undefined') return;
  globalBound = true;

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPromptEvent = e as BeforeInstallPromptEvent;
    notifyListeners();
  });

  window.addEventListener('appinstalled', () => {
    deferredPromptEvent = null;
    notifyListeners();
  });
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const mq = window.matchMedia?.('(display-mode: standalone)').matches;
  const iosStandalone = Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
  return Boolean(mq || iosStandalone);
}

function detectIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIos =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isSafari = /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|MicroMessenger/i.test(ua);
  return isIos && isSafari;
}

export function registerServiceWorker(): void {
  if (typeof window === 'undefined') return;
  bindGlobalInstallEvents();

  if (!('serviceWorker' in navigator) || !window.isSecureContext) {
    return;
  }

  let refreshed = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshed) return;
    refreshed = true;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        if (reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
        reg.addEventListener('updatefound', () => {
          const worker = reg.installing;
          if (!worker) return;
          worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) {
              worker.postMessage({ type: 'SKIP_WAITING' });
            }
          });
        });
      })
      .catch(() => {
        // Ignore SW registration failure on restricted webviews
      });
  });
}

export function usePwaInstall() {
  const [isStandalone, setIsStandalone] = useState<boolean>(() => detectStandalone());
  const [canInstallPrompt, setCanInstallPrompt] = useState<boolean>(() =>
    Boolean(deferredPromptEvent)
  );
  const [isIosSafari] = useState<boolean>(() => detectIosSafari());

  useEffect(() => {
    bindGlobalInstallEvents();

    const sync = () => {
      setIsStandalone(detectStandalone());
      setCanInstallPrompt(Boolean(deferredPromptEvent));
    };

    sync();
    promptListeners.add(sync);

    const mq = window.matchMedia?.('(display-mode: standalone)');
    mq?.addEventListener?.('change', sync);

    return () => {
      promptListeners.delete(sync);
      mq?.removeEventListener?.('change', sync);
    };
  }, []);

  const triggerInstall = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    if (!deferredPromptEvent) return 'unavailable';
    try {
      await deferredPromptEvent.prompt();
      const choice = await deferredPromptEvent.userChoice;
      deferredPromptEvent = null;
      notifyListeners();
      return choice.outcome;
    } catch {
      return 'unavailable';
    }
  }, []);

  return {
    isStandalone,
    canInstallPrompt,
    isIosSafari,
    triggerInstall,
  };
}
