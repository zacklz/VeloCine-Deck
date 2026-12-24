import { useEffect, useState, type FormEvent } from 'react';
import { Loader2, Lock, Server, User, X } from 'lucide-react';
import { api } from '../lib/api';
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

  const probeServer = async (targetUrl: string) => {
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
      setRecentServers(saveRecentServer(res.user.serverUrl || serverUrl.trim()));
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败，请检查地址与账号密码');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="safe-top safe-bottom relative flex min-h-dvh w-full items-center justify-center overflow-hidden bg-[#090d16] px-6 py-8">
      {/* Subtle full-bleed ambient background */}
      <div className="pointer-events-none absolute -top-48 left-1/2 h-[480px] w-[960px] -translate-x-1/2 rounded-full bg-gradient-to-r from-amber-500/12 via-sky-500/14 to-cyan-500/10 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-40 right-1/4 h-80 w-[600px] rounded-full bg-sky-600/10 blur-3xl" />

      <div className="relative grid w-full max-w-4xl grid-cols-1 items-center gap-8 rounded-3xl border border-white/10 bg-[#0f172a]/82 p-7 shadow-2xl backdrop-blur-2xl md:grid-cols-12 md:gap-10 md:p-10">
        {/* Left brand panel */}
        <div className="flex flex-col items-center text-center md:col-span-5 md:items-start md:text-left">
          <h1 className="sr-only">VeloCine Deck</h1>
          <img
            src="/brand-wordmark.png"
            alt="VeloCine"
            className="h-14 w-auto md:h-16"
          />
          <p className="mt-3 text-sm font-medium tracking-[0.06em] text-slate-300">
            掌机与大屏直连 Emby 影院
          </p>
          <p className="mt-2 text-xs leading-relaxed text-slate-500">
            支持手柄全程盲操、弹幕、字幕微调与原生硬解播放，连接你的 Emby 服务器即可开看。
          </p>

          <div className="mt-6 hidden flex-wrap gap-2 md:flex">
            <span className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-400">
              D-Pad 移动
            </span>
            <span className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-400">
              A 确认
            </span>
            <span className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-400">
              Steam + X 呼出键盘
            </span>
          </div>
        </div>

        {/* Right login form */}
        <form onSubmit={handleSubmit} className="space-y-4 md:col-span-7">
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Server className="h-3.5 w-3.5 text-sky-400" />
                <span>{serverOk === true ? serverName : 'Emby 服务器地址'}</span>
              </label>
              {serverOk !== null || probingServer ? (
                <span
                  className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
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

            <div className="flex gap-2">
              <input
                type="text"
                inputMode="url"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                data-autofocus="true"
                value={serverUrl}
                onChange={(e) => {
                  setServerUrl(e.target.value);
                  setServerOk(null);
                  setProbeError(null);
                }}
                placeholder="https://emby.example.com:8920"
                className="h-12 min-w-0 flex-1 rounded-xl border border-white/12 bg-white/5 px-3.5 text-sm text-white placeholder-slate-500 outline-none transition focus:border-sky-400 focus:bg-white/10 focus:ring-2 focus:ring-sky-400/40"
              />
              <button
                type="button"
                disabled={probingServer || !serverUrl.trim()}
                onClick={() => void probeServer(serverUrl)}
                className="inline-flex h-12 shrink-0 items-center justify-center rounded-xl border border-sky-500/35 bg-sky-500/15 px-4 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-45"
              >
                {probingServer ? <Loader2 className="h-4 w-4 animate-spin" /> : '检测'}
              </button>
            </div>

            {probeError && (
              <p className="mt-1.5 text-[11px] text-rose-300">{probeError}</p>
            )}

            {recentServers.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-500">最近：</span>
                {recentServers.map((url) => (
                  <span
                    key={url}
                    className="inline-flex max-w-full items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-slate-300"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setServerUrl(url);
                        void probeServer(url);
                      }}
                      className="max-w-[200px] truncate hover:text-white"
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

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">Emby 账号</label>
              <div className="relative">
                <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="输入用户名"
                  className="h-12 w-full rounded-xl border border-white/12 bg-white/5 pl-10 pr-3.5 text-sm text-white placeholder-slate-500 outline-none transition focus:border-sky-500 focus:bg-white/10"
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
                  className="h-12 w-full rounded-xl border border-white/12 bg-white/5 pl-10 pr-3.5 text-sm text-white placeholder-slate-500 outline-none transition focus:border-sky-500 focus:bg-white/10"
                />
              </div>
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
