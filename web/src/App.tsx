import { useEffect, useRef, useState } from 'react';
import { AdminConsoleModal } from './components/AdminConsoleModal';
import { PlayerOverlay } from './components/PlayerOverlay';
import { ProbeModal } from './components/ProbeModal';
import { SettingsModal } from './components/SettingsModal';
import { TopNav } from './components/TopNav';
import { GamepadController } from './handheld';
import { installGlobalErrorLogger } from './lib/logger';
import { isTauriRuntime } from './lib/playerBackend';
import { api } from './lib/api';
import {
  clearAllBackLayers,
  pushBackLayer,
  triggerTopBack,
  unwindBackLayers,
  useBackLayer,
} from './lib/backNav';
import {
  DEFAULT_USER_PREFERENCES,
  loadDanmuDisplaySettings,
  savePlaybackRate,
  setPreferredSourceType,
} from './lib/mediaSource';
import { loadSavedProbeResult, runClientCapabilityProbe } from './lib/probe';
import { DetailPage } from './pages/DetailPage';
import { HomePage } from './pages/HomePage';
import { LibraryPage } from './pages/LibraryPage';
import { LoginPage } from './pages/LoginPage';
import type {
  AuthUser,
  ClientProbeResult,
  DanmuDisplaySettings,
  EmbyItem,
  PlayerMode,
  ServerDefaults,
  UserPreferences,
} from './types';

type ViewState =
  | { page: 'home' }
  | { page: 'library'; libraryId: string; title: string }
  | { page: 'search'; query: string }
  | { page: 'detail'; itemId: string };

export function App() {
  const [authChecking, setAuthChecking] = useState(true);
  const [splashDone, setSplashDone] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [view, setView] = useState<ViewState>({ page: 'home' });
  const [, setHistory] = useState<ViewState[]>([]);
  const pageLayerIdsRef = useRef<number[]>([]);
  const [probe, setProbe] = useState<ClientProbeResult | null>(() => loadSavedProbeResult());
  const [probeOpen, setProbeOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [preferences, setPreferences] = useState<UserPreferences>(DEFAULT_USER_PREFERENCES);
  const [serverDefaults, setServerDefaults] = useState<ServerDefaults>({ danmuConfigured: false });
  const [danmuDisplay, setDanmuDisplay] = useState<DanmuDisplaySettings>(() =>
    loadDanmuDisplaySettings()
  );

  const [playerState, setPlayerState] = useState<{
    item: EmbyItem;
    mode: PlayerMode;
    mediaSourceId?: string;
    startTicks?: number;
    episodes?: EmbyItem[];
  } | null>(null);

  useEffect(() => {
    installGlobalErrorLogger();
    if (isTauriRuntime()) {
      document.documentElement.classList.add('vc-deck-scale');
    }
    api
      .getMe()
      .then((res) => {
        if (res.authenticated) setUser(res.user);
      })
      .catch(() => {})
      .finally(() => setAuthChecking(false));

    // Silently initialize capability probe if never probed before
    if (!loadSavedProbeResult()) {
      runClientCapabilityProbe()
        .then(setProbe)
        .catch(() => {});
    }
    const splashTimer = window.setTimeout(() => setSplashDone(true), 850);
    return () => window.clearTimeout(splashTimer);
  }, []);

  useEffect(() => {
    if (!user) return;
    let active = true;
    api
      .getPreferences()
      .then((res) => {
        if (!active) return;
        setPreferences(res.preferences);
        setServerDefaults(res.serverDefaults);
        setPreferredSourceType(res.preferences.preferredSourceType);
        savePlaybackRate(res.preferences.defaultPlaybackRate);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user]);

  useBackLayer(Boolean(playerState), () => setPlayerState(null));
  useBackLayer(probeOpen, () => setProbeOpen(false));
  useBackLayer(settingsOpen, () => setSettingsOpen(false));
  useBackLayer(consoleOpen, () => setConsoleOpen(false));

  const popViewFromStack = () => {
    pageLayerIdsRef.current.pop();
    setHistory((h) => {
      if (h.length === 0) {
        setView({ page: 'home' });
        return h;
      }
      const prev = h[h.length - 1];
      setView(prev);
      return h.slice(0, -1);
    });
  };

  const navigate = (next: ViewState) => {
    setHistory((h) => [...h, view]);
    setView(next);
    const layerId = pushBackLayer(popViewFromStack);
    pageLayerIdsRef.current.push(layerId);
  };

  const goBack = () => {
    if (!triggerTopBack()) {
      popViewFromStack();
    }
  };

  const goHome = () => {
    if (pageLayerIdsRef.current.length > 0) {
      unwindBackLayers(pageLayerIdsRef.current);
      pageLayerIdsRef.current = [];
    }
    setHistory([]);
    setView({ page: 'home' });
  };

  const handleLogout = async () => {
    await api.logout().catch(() => {});
    clearAllBackLayers();
    pageLayerIdsRef.current = [];
    setUser(null);
    setPlayerState(null);
    setSettingsOpen(false);
    setProbeOpen(false);
    setConsoleOpen(false);
    setHistory([]);
    setView({ page: 'home' });
  };

  const handleSelectItem = (item: EmbyItem) => {
    if (item.Type === 'Episode' && item.SeriesId) {
      navigate({ page: 'detail', itemId: item.SeriesId });
      return;
    }
    navigate({ page: 'detail', itemId: item.Id });
  };

  if (authChecking || !splashDone) {
    return (
      <div className="relative flex min-h-dvh w-full flex-col items-center justify-center overflow-hidden bg-[#090d16]">
        <div className="pointer-events-none absolute h-[360px] w-[680px] rounded-full bg-gradient-to-r from-amber-500/15 via-sky-500/20 to-cyan-400/15 blur-3xl" />
        <img
          src="/brand-wordmark.png"
          alt="VeloCine Deck"
          className="relative h-14 w-auto animate-pulse drop-shadow-[0_0_24px_rgba(56,189,248,0.35)] md:h-18"
        />
        <div className="relative mt-5 flex items-center gap-2 text-xs tracking-[0.2em] text-slate-400">
          <span className="h-1.5 w-1.5 animate-ping rounded-full bg-sky-400" />
          <span>DECK</span>
        </div>
      </div>
    );
  }

  const hidePageUnderMpv = Boolean(playerState && isTauriRuntime());

  return (
    <div className={`min-h-dvh text-slate-100 ${hidePageUnderMpv ? 'bg-transparent' : 'bg-[#090d16]'}`}>
      {!user ? (
        <LoginPage
          onSuccess={(u) => {
            setUser(u);
            setView({ page: 'home' });
          }}
        />
      ) : (
        <>
          <div className={hidePageUnderMpv ? 'hidden' : 'contents'}>
          <TopNav
            user={user}
            probe={probe}
            canGoBack={view.page !== 'home'}
            showProbe={view.page === 'home'}
            showConsole={view.page === 'home' && Boolean(user.isAdmin)}
            onBack={goBack}
            onGoHome={goHome}
            onSearch={(query) => navigate({ page: 'search', query })}
            onOpenProbe={() => setProbeOpen(true)}
            onOpenConsole={() => setConsoleOpen(true)}
            onOpenSettings={() => setSettingsOpen(true)}
            onLogout={handleLogout}
          />

          <main className="pb-[env(safe-area-inset-bottom,0px)]">
            {view.page === 'home' && (
              <HomePage
                onSelectLibrary={(lib) =>
                  navigate({ page: 'library', libraryId: lib.Id, title: lib.Name })
                }
                onSelectItem={handleSelectItem}
                onSwitchServer={handleLogout}
              />
            )}

            {view.page === 'library' && (
              <LibraryPage
                libraryId={view.libraryId}
                title={view.title}
                onSelectItem={handleSelectItem}
              />
            )}

            {view.page === 'search' && (
              <LibraryPage
                libraryId="all"
                title={`搜索：${view.query}`}
                searchQuery={view.query}
                onSelectItem={handleSelectItem}
              />
            )}

            {view.page === 'detail' && (
              <DetailPage
                itemId={view.itemId}
                user={user}
                probe={probe}
                preferences={preferences}
                onPlay={(params) => setPlayerState(params)}
                onDeleted={() => goBack()}
              />
            )}
          </main>
          </div>

          {playerState && (
            <PlayerOverlay
              item={playerState.item}
              initialMode={playerState.mode}
              initialMediaSourceId={playerState.mediaSourceId}
              startTicks={playerState.startTicks}
              episodes={playerState.episodes}
              preferences={preferences}
              serverDefaults={serverDefaults}
              danmuDisplay={danmuDisplay}
              onDanmuDisplayChange={setDanmuDisplay}
              onPreferencesUpdated={setPreferences}
              onSelectEpisode={(ep) =>
                setPlayerState((prev) =>
                  prev
                    ? {
                        ...prev,
                        item: ep,
                        mediaSourceId: undefined,
                        startTicks: ep.UserData?.PlaybackPositionTicks || 0,
                      }
                    : null
                )
              }
              onOpenSettings={() => setSettingsOpen(true)}
              onClose={() => setPlayerState(null)}
            />
          )}
        </>
      )}

      {user && (
        <>
          <ProbeModal
            open={probeOpen}
            probe={probe}
            sampleItemId={playerState?.item.Id || (view.page === 'detail' ? view.itemId : undefined)}
            onProbeUpdated={setProbe}
            onClose={() => setProbeOpen(false)}
          />
          <SettingsModal
            open={settingsOpen}
            username={user.name}
            serverName={user.serverName}
            serverUrl={user.serverUrl}
            isCustomServer={user.isCustomServer}
            preferences={preferences}
            serverDefaults={serverDefaults}
            danmuDisplay={danmuDisplay}
            onSaved={(nextPrefs, nextServerDefaults, nextDisplay) => {
              setPreferences(nextPrefs);
              setServerDefaults(nextServerDefaults);
              setDanmuDisplay(nextDisplay);
            }}
            onLogout={handleLogout}
            onClose={() => setSettingsOpen(false)}
          />
          {user.isAdmin && (
            <AdminConsoleModal
              open={consoleOpen}
              onClose={() => setConsoleOpen(false)}
            />
          )}
        </>
      )}

      <GamepadController
        page={!user ? 'login' : view.page}
        playerOpen={Boolean(playerState)}
        hasGlobalModal={probeOpen || settingsOpen || consoleOpen}
        onGoHome={goHome}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenProbe={() => setProbeOpen(true)}
        onFocusSearch={() => {
          const input = document.querySelector<HTMLInputElement>('header input[type="search"]');
          if (input && input.offsetParent !== null) {
            input.focus();
            input.select();
          } else {
            const btn = document.querySelector<HTMLButtonElement>('header button[aria-label="搜索"]');
            btn?.click();
          }
        }}
      />
    </div>
  );
}

export default App;
