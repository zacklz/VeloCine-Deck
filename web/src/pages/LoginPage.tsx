import { useEffect, useState, type FormEvent } from 'react';
import { Globe, Loader2, Lock, Server, User, X } from 'lucide-react';
import { api } from '../lib/api';
import type { AuthUser } from '../types';

interface LoginPageProps {
  onSuccess: (user: AuthUser) => void;
}

const RECENT_SERVERS_KEY = 'velocine_recent_emby_servers';
const SERVER_MODE_KEY = 'velocine_login_server_mode';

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
  const [useCustomServer, setUseCustomServer] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SERVER_MODE_KEY) === 'custom' && loadRecentServers().length > 0;
    } catch {
      return false;
    }
  });
  const [customServerUrl, setCustomServerUrl] = useState<string>(() => loadRecentServers()[0] || '');

  const [hasDefaultServer, setHasDefaultServer] = useState<boolean>(true);
  const [serverName, setServerName] = useState('Emby 影库');
  const [serverOk, setServerOk] = useState<boolean | null>(null);
  const [probingServer, setProbingServer] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const probeServer = async (targetUrl?: string) => {
    const cleanTarget = targetUrl?.trim();
    setProbingServer(true);
    setProbeError(null);
    setServerOk(null);
    try {
      const info = await api.getServerInfo(cleanTarget || undefined);
      if (typeof info.configured === 'boolean') {
        setHasDefaultServer(info.configured);
      }
      if (!cleanTarget && info.configured === false) {
        setUseCustomServer(true);
        setServerName('请填写 Emby 服务器');
        setServerOk(null);
        return;
      }
      setServerName(info.serverName || 'Emby 影库');
      setServerOk(Boolean(info.ok));
      if (cleanTarget && info.serverUrl) {
        setCustomServerUrl(info.serverUrl);
        setRecentServers(saveRecentServer(info.serverUrl));
      }
    } catch (err) {
      setServerOk(false);
      setServerName(cleanTarget ? '第三方 Emby' : 'Emby 影库');
      setProbeError(err instanceof Error ? err.message : '无法连接该服务器');
    } finally {
      setProbingServer(false);
    }
  };

  useEffect(() => {
    try {
      localStorage.setItem(SERVER_MODE_KEY, useCustomServer ? 'custom' : 'default');
    } catch {
      // ignore
    }
    setError(null);
    setProbeError(null);
    if (useCustomServer) {
      if (customServerUrl.trim()) {
        void probeServer(customServerUrl);
      } else {
        setServerName('第三方 Emby');
        setServerOk(null);
      }
    } else {
      void probeServer(undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useCustomServer]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (useCustomServer && !customServerUrl.trim()) {
      setError('请输入第三方 Emby 服务器地址');
      return;
    }
    if (!username.trim()) {
      setError('请输入 Emby 用户名');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const targetUrl = useCustomServer ? customServerUrl.trim() : undefined;
      const res = await api.login(username.trim(), password, targetUrl);
      if (useCustomServer && targetUrl) {
        setRecentServers(saveRecentServer(res.user.serverUrl || targetUrl));
      }
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="safe-top safe-bottom relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-[#090d16] p-4">
      <div className="pointer-events-none absolute -top-40 left-1/2 h-96 w-[640px] -translate-x-1/2 rounded-full bg-gradient-to-r from-amber-500/15 via-sky-500/15 to-cyan-500/10 blur-3xl" />

      <div className="relative w-full max-w-md rounded-3xl border border-white/10 bg-[#0f172a]/85 p-6 shadow-2xl backdrop-blur-2xl sm:p-8">
        <div className="flex flex-col items-center text-center">
          <h1 className="sr-only">VeloCine</h1>
          <img
            src="/brand-wordmark.png"
            alt="VeloCine"
            className="h-12 w-auto sm:h-14"
          />
          <p className="mt-2 text-xs tracking-[0.08em] text-slate-400">
            免装即看 · 你的随身极速影院
          </p>
        </div>

        {/* Server selector card */}
        <div className="mt-6 space-y-3 rounded-2xl border border-white/10 bg-black/30 p-3.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2 text-slate-300">
              {useCustomServer ? (
                <Globe className="h-4 w-4 shrink-0 text-amber-400" />
              ) : (
                <Server className="h-4 w-4 shrink-0 text-sky-400" />
              )}
              <span className="truncate font-medium">{serverName}</span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span
                className={`rounded-md px-2 py-0.5 font-medium ${
                  probingServer
                    ? 'bg-white/10 text-slate-400'
                    : serverOk === true
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : serverOk === false
                        ? 'bg-rose-500/20 text-rose-300'
                        : 'bg-white/10 text-slate-400'
                }`}
              >
                {probingServer
                  ? '探测中...'
                  : serverOk === true
                    ? '连接正常'
                    : serverOk === false
                      ? '未连接'
                      : '待检测'}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-white/8 pt-2.5">
            <span className="text-[11px] text-slate-500">
              {!hasDefaultServer
                ? '未预设默认服务器，请手动填写地址'
                : useCustomServer
                  ? '当前使用第三方服务器'
                  : '当前使用默认服务器'}
            </span>
            {hasDefaultServer && (
              <button
                type="button"
                onClick={() => setUseCustomServer((v) => !v)}
                className="font-medium text-sky-400 transition hover:text-sky-300"
              >
                {useCustomServer ? '切回默认服务器' : '切换其他 Emby'}
              </button>
            )}
          </div>

          {useCustomServer && (
            <div className="space-y-2 pt-1">
              <div className="flex gap-2">
                <input
                  type="url"
                  inputMode="url"
                  value={customServerUrl}
                  onChange={(e) => {
                    setCustomServerUrl(e.target.value);
                    setServerOk(null);
                    setProbeError(null);
                  }}
                  placeholder="https://emby.example.com:8920"
                  className="h-10 min-w-0 flex-1 rounded-xl border border-white/15 bg-white/5 px-3 text-xs text-white placeholder-slate-500 outline-none transition focus:border-sky-500 focus:bg-white/10"
                />
                <button
                  type="button"
                  disabled={probingServer || !customServerUrl.trim()}
                  onClick={() => void probeServer(customServerUrl)}
                  className="inline-flex h-10 shrink-0 items-center justify-center rounded-xl border border-sky-500/35 bg-sky-500/15 px-3 text-xs font-medium text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-45"
                >
                  {probingServer ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : '检测'}
                </button>
              </div>

              {probeError && (
                <p className="text-[11px] text-rose-300">{probeError}</p>
              )}

              {recentServers.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="text-[11px] text-slate-500">最近：</span>
                  {recentServers.map((url) => (
                    <span
                      key={url}
                      className="inline-flex max-w-full items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-slate-300"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setCustomServerUrl(url);
                          void probeServer(url);
                        }}
                        className="max-w-[180px] truncate hover:text-white"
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
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">Emby 账号</label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="输入你的 Emby 用户名"
                className="h-12 w-full rounded-xl border border-white/10 bg-white/5 pl-10 pr-4 text-sm text-white placeholder-slate-500 outline-none transition focus:border-sky-500 focus:bg-white/10"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">密码</label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="无密码可留空"
                className="h-12 w-full rounded-xl border border-white/10 bg-white/5 pl-10 pr-4 text-sm text-white placeholder-slate-500 outline-none transition focus:border-sky-500 focus:bg-white/10"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/15 px-3.5 py-2.5 text-xs text-rose-200">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex h-12 w-full items-center justify-center rounded-xl bg-gradient-to-r from-sky-500 to-cyan-400 text-sm font-bold text-slate-950 shadow-lg shadow-sky-500/20 transition hover:brightness-110 disabled:opacity-50"
          >
            {loading ? '正在登录 Emby...' : '登录进入影院'}
          </button>
        </form>
      </div>
    </div>
  );
}
