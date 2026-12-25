import { useEffect, useState, type FormEvent } from 'react';
import { Loader2, Lock, Server, User, X } from 'lucide-react';
import { api } from '../lib/api';
import { openSteamKeyboard } from '../lib/playerBackend';
import type { AuthUser } from '../types';

interface LoginPageProps {
  onSuccess: (user: AuthUser) => void;
}

const RECENT_SERVERS_KEY = 'velocine_recent_emby_servers';

function loadRecentServers(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_SERVERS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((s) => typeof s === 'string').slice(0, 5) : [];
  } catch {
    return [];
  }
}

function saveRecentServer(url: string): string[] {
  const cleaned = url.trim().replace(/\/+$/, '');
  if (!cleaned) return loadRecentServers();
  const next = [cleaned, ...loadRecentServers().filter((u) => u.toLowerCase() !== cleaned.toLowerCase())].slice(0, 5);
  try {
    localStorage.setItem(RECENT_SERVERS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

function removeRecentServer(url: string): string[] {
  const next = loadRecentServers().filter((u) => u !== url);
  try {
    localStorage.setItem(RECENT_SERVERS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function LoginPage({ onSuccess }: LoginPageProps) {
  const [recentServers, setRecentServers] = useState<string[]>(() => loadRecentServers());
  const [serverUrl, setServerUrl] = useState<string>(() => loadRecentServers()[0] || '');
  const [serverName, setServerName] = useState('Emby 服务器');
  const [serverOk, setServerOk] = useState<boolean | null>(null);
  const [probingServer, setProbingServer] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  const probeServer = async (targetUrl: string) => {
    if (probingServer) return;
    const cleanTarget = targetUrl.trim();
    if (!cleanTarget) return;
    setProbingServer(true);
    setProbeError(null);
    setServerOk(null);
    try {
      const info = await api.getServerInfo(cleanTarget);
      setServerName(info.serverName || 'Emby 服务器');
      setServerOk(Boolean(info.ok));
      if (info.serverUrl) {
        setServerUrl(info.serverUrl);
        setRecentServers(saveRecentServer(info.serverUrl));
      }
    } catch (err) {
      setServerOk(false);
      setServerName('Emby 服务器');
      setProbeError(err instanceof Error ? err.message : '无法连接该服务器');
    } finally {
      setProbingServer(false);
    }
  };

  useEffect(() => {
    if (serverUrl.trim()) {
      void probeServer(serverUrl);
    }
    const t = window.setTimeout(() => {
      const el = document.querySelector<HTMLInputElement>('input[data-autofocus="true"]');
      el?.focus({ preventScroll: true });
    }, 120);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (loading) return;
    if (!serverUrl.trim()) {
      setError('请输入 Emby 服务器地址');
      return;
    }
    if (!username.trim()) {
      setError('请输入 Emby 用户名');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.login(username.trim(), password, serverUrl.trim());
      if (res.user.serverUrl || serverUrl.trim()) {
      setRecentServers(saveRecentServer(res.user.serverUrl || serverUrl.trim()));
    }
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败，请检查地址与账号密码');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className={`safe-top safe-bottom relative flex min-h-dvh w-full justify-center overflow-hidden bg-[#090d16] px-8 transition-all duration-200 md:px-14 ${
        keyboardOpen ? 'items-start pt-6 pb-[46vh] md:pt-8' : 'items-center py-10'
      }`}
    >
      {/* Lightweight ambient gradient background (no heavy blur-3xl for instant WebKitGTK typing) */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 65% 45% at 50% 0%, rgba(56,189,248,0.16), rgba(245,158,11,0.08) 45%, transparent 75%), radial-gradient(ellipse 50% 40% at 80% 100%, rgba(14,165,233,0.12), transparent 70%)',
        }}
      />

      <div className="relative grid w-full max-w-6xl grid-cols-1 items-center gap-8 rounded-[2rem] border border-white/12 bg-[#0f172a]/96 p-7 shadow-2xl md:grid-cols-12 md:gap-12 md:p-11">
        {/* Left brand panel */}
        <div className="flex flex-col items-center text-center md:col-span-5 md:items-start md:text-left">
          <h1 className="sr-only">VeloCine Deck</h1>
          <img
            src="/brand-wordmark.png"
            alt="VeloCine"
            className="h-16 w-auto md:h-24"
          />
          <p className="mt-5 text-lg font-semibold tracking-[0.04em] text-slate-100 md:text-xl">
            掌机与大屏直连 Emby 影院
          </p>
          <p className="mt-3 text-sm leading-relaxed text-slate-400 md:text-base">
            支持手柄全程盲操、弹幕、字幕微调与原生硬解播放，连接你的 Emby 服务器即可开看。
          </p>

          <div className="mt-8 flex flex-wrap justify-center gap-2.5 md:justify-start">
            <span className="rounded-xl border border-white/12 bg-white/6 px-3 py-1.5 text-xs font-medium text-slate-300 md:text-sm">
              摇杆 / D-Pad 切换
            </span>
            <span className="rounded-xl border border-white/12 bg-white/6 px-3 py-1.5 text-xs font-medium text-slate-300 md:text-sm">
              A 呼出键盘 / 确认
            </span>
            <span className="rounded-xl border border-white/12 bg-white/6 px-3 py-1.5 text-xs font-medium text-slate-300 md:text-sm">
              B 收起键盘
            </span>
          </div>
        </div>

        {/* Right login form */}
        <form onSubmit={handleSubmit} className="space-y-6 md:col-span-7">
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-200 md:text-base">
                <Server className="h-4 w-4 text-sky-400 md:h-5 md:w-5" />
                <span>{serverOk === true ? serverName : 'Emby 服务器地址'}</span>
              </label>
              {serverOk !== null || probingServer ? (
                <span
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium ${
                    probingServer
                      ? 'bg-white/10 text-slate-400'
                      : serverOk
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-rose-500/20 text-rose-300'
                  }`}
                >
                  {probingServer ? '检测中...' : serverOk ? '连接正常' : '无法连接'}
                </span>
              ) : null}
            </div>

            <div className="flex gap-3">
              <input
                type="text"
                inputMode="url"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                data-autofocus="true"
                value={serverUrl}
                onFocus={() => setKeyboardOpen(true)}
                onBlur={() => setKeyboardOpen(false)}
                onClick={() => {
                  setKeyboardOpen(true);
                  void openSteamKeyboard();
                }}
                onChange={(e) => {
                  setServerUrl(e.target.value);
                  setServerOk(null);
                  setProbeError(null);
                }}
                placeholder="https://emby.example.com:8920"
                className="h-14 min-w-0 flex-1 rounded-2xl border border-white/15 bg-white/6 px-4 text-base text-white placeholder-slate-500 outline-none transition focus:border-sky-400 focus:bg-white/12 focus:ring-2 focus:ring-sky-400/40 md:h-16 md:text-lg"
              />
              <button
                type="button"
                aria-busy={probingServer}
                onClick={() => void probeServer(serverUrl)}
                className={`inline-flex h-14 shrink-0 items-center justify-center rounded-2xl border border-sky-400/40 bg-sky-500/18 px-6 text-sm font-semibold text-sky-200 transition hover:bg-sky-500/28 md:h-16 md:text-base ${
                  probingServer || !serverUrl.trim() ? 'opacity-50' : ''
                }`}
              >
                {probingServer ? <Loader2 className="h-5 w-5 animate-spin" /> : '检测'}
              </button>
            </div>

            {probeError && (
              <p className="mt-2 text-xs text-rose-300 md:text-sm">{probeError}</p>
            )}

            {recentServers.length > 0 && (
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <span className="text-xs text-slate-500">最近：</span>
                {recentServers.map((url) => (
                  <span
                    key={url}
                    className="inline-flex max-w-full items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-slate-300"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setServerUrl(url);
                        void probeServer(url);
                      }}
                      className="max-w-[260px] truncate hover:text-white"
                      title={url}
                    >
                      {url.replace(/^https?:\/\//i, '')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setRecentServers(removeRecentServer(url))}
                      className="text-slate-500 hover:text-rose-300"
                      aria-label="移除历史记录"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-2 block text-sm font-medium text-slate-200 md:text-base">
                Emby 账号
              </label>
              <div className="relative">
                <User className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  autoComplete="off"
                  autoCapitalize="none"
                  value={username}
                  onFocus={() => setKeyboardOpen(true)}
                  onBlur={() => setKeyboardOpen(false)}
                  onClick={() => {
                    setKeyboardOpen(true);
                    void openSteamKeyboard();
                  }}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="输入用户名"
                  className="h-14 w-full rounded-2xl border border-white/15 bg-white/6 pl-12 pr-4 text-base text-white placeholder-slate-500 outline-none transition focus:border-sky-400 focus:bg-white/12 focus:ring-2 focus:ring-sky-400/40 md:h-16 md:text-lg"
                />
              </div>
            </div>

            <div>
              <label className="mb-2 block text-sm font-medium text-slate-200 md:text-base">
                密码
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
                <input
                  type="password"
                  autoComplete="off"
                  value={password}
                  onFocus={() => setKeyboardOpen(true)}
                  onBlur={() => setKeyboardOpen(false)}
                  onClick={() => {
                    setKeyboardOpen(true);
                    void openSteamKeyboard();
                  }}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="无密码可留空"
                  className="h-14 w-full rounded-2xl border border-white/15 bg-white/6 pl-12 pr-4 text-base text-white placeholder-slate-500 outline-none transition focus:border-sky-400 focus:bg-white/12 focus:ring-2 focus:ring-sky-400/40 md:h-16 md:text-lg"
                />
              </div>
            </div>
          </div>

          {error && (
            <div className="rounded-2xl border border-rose-500/35 bg-rose-500/15 px-4 py-3 text-sm text-rose-200">
              {error}
            </div>
          )}

          <button
            type="submit"
            aria-busy={loading}
            className={`flex h-14 w-full items-center justify-center rounded-2xl bg-gradient-to-r from-sky-500 to-cyan-400 text-base font-bold text-slate-950 shadow-xl shadow-sky-500/25 transition hover:brightness-110 md:h-16 md:text-lg ${
              loading ? 'opacity-60 cursor-wait' : ''
            }`}
          >
            {loading ? '正在登录 Emby...' : '登录进入影院'}
          </button>
        </form>
      </div>
    </div>
  );
}
