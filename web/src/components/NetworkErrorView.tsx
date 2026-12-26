import { RefreshCw, Server, WifiOff } from 'lucide-react';

interface NetworkErrorViewProps {
  title?: string;
  message: string;
  onRetry: () => void;
  onSwitchServer?: () => void;
  retrying?: boolean;
}

export function NetworkErrorView({
  title,
  message,
  onRetry,
  onSwitchServer,
  retrying = false,
}: NetworkErrorViewProps) {
  const isOffline =
    typeof navigator !== 'undefined' && navigator.onLine === false;
  const heading = title || (isOffline ? '当前未连接网络' : '无法连接到 Emby 服务器');
  const tip = isOffline
    ? '请按 Steam / 快捷菜单键检查 Wi-Fi 或手机热点连接，连网后点击下方重试。'
    : '请检查当前网络是否畅通、Emby 服务是否正常运行，或确认服务器公网地址可用。';

  return (
    <div className="mx-auto flex min-h-[55vh] max-w-2xl items-center justify-center px-6 py-12">
      <div className="w-full rounded-3xl border border-white/12 bg-[#0f172a]/90 p-7 text-center shadow-2xl backdrop-blur-md md:p-9">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border border-amber-400/30 bg-amber-500/15 text-amber-300">
          <WifiOff className="h-8 w-8" />
        </div>

        <h2 className="mt-5 text-xl font-bold text-white md:text-2xl">{heading}</h2>
        <p className="mt-2.5 text-sm leading-relaxed text-slate-300">{message}</p>
        <p className="mt-2 text-xs leading-relaxed text-slate-400">{tip}</p>

        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            data-autofocus="true"
            aria-busy={retrying}
            onClick={() => {
              if (!retrying) onRetry();
            }}
            className={`vc-btn-primary inline-flex h-12 items-center gap-2 rounded-2xl bg-sky-500 px-6 text-sm font-bold text-slate-950 hover:bg-sky-400 ${
              retrying ? 'opacity-60 cursor-wait' : ''
            }`}
          >
            <RefreshCw className={`h-4 w-4 ${retrying ? 'animate-spin' : ''}`} />
            <span>{retrying ? '正在重试...' : '重新连接'}</span>
          </button>

          {onSwitchServer && (
            <button
              type="button"
              onClick={onSwitchServer}
              className="vc-btn-glass inline-flex h-12 items-center gap-2 rounded-2xl border border-white/15 bg-white/8 px-5 text-sm font-semibold text-slate-200 hover:bg-white/15"
            >
              <Server className="h-4 w-4" />
              <span>切换服务器</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
