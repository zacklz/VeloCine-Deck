import { useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Copy,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api';
import { exportFullDiagnosticBundle } from '../lib/logger';
import { isTauriRuntime } from '../lib/playerBackend';
import { runClientCapabilityProbe } from '../lib/probe';
import type { ClientProbeResult, CodecSupportStatus, ServerDiagProbeResult } from '../types';

interface ProbeModalProps {
  open: boolean;
  probe: ClientProbeResult | null;
  sampleItemId?: string;
  onProbeUpdated: (next: ClientProbeResult) => void;
  onClose: () => void;
}

function StatusPill({ status }: { status: CodecSupportStatus }) {
  if (!status.supported) {
    return (
      <span className="inline-flex items-center gap-1 rounded-lg bg-rose-500/15 px-2.5 py-1 text-xs font-medium text-rose-300">
        <XCircle className="h-3.5 w-3.5" />
        不支持
      </span>
    );
  }
  if (status.hardwareHint === 'hardware') {
    return (
      <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-xs font-medium text-emerald-300">
        <CheckCircle2 className="h-3.5 w-3.5" />
        支持 / 流畅
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-lg bg-amber-500/15 px-2.5 py-1 text-xs font-medium text-amber-300">
      <CheckCircle2 className="h-3.5 w-3.5" />
      可用 (可能软解)
    </span>
  );
}

export function ProbeModal({
  open,
  probe,
  sampleItemId,
  onProbeUpdated,
  onClose,
}: ProbeModalProps) {
  const [probingClient, setProbingClient] = useState(false);
  const [probingLink, setProbingLink] = useState(false);
  const [linkDiag, setLinkDiag] = useState<ServerDiagProbeResult | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [diagSavedPath, setDiagSavedPath] = useState<string | null>(null);
  const [diagLogPreview, setDiagLogPreview] = useState<string | null>(null);

  useEffect(() => {
    if (open && !probe) {
      setProbingClient(true);
      runClientCapabilityProbe()
        .then(onProbeUpdated)
        .finally(() => setProbingClient(false));
    }
  }, [open, probe, onProbeUpdated]);

  if (!open) return null;

  const handleRerunClient = async () => {
    if (probingClient) return;
    setProbingClient(true);
    try {
      const next = await runClientCapabilityProbe();
      onProbeUpdated(next);
    } finally {
      setProbingClient(false);
    }
  };

  const handleRunLinkDiag = async () => {
    if (probingLink) return;
    setProbingLink(true);
    setLinkError(null);
    try {
      const res = await api.diagProbe(sampleItemId);
      setLinkDiag(res);
    } catch (err) {
      setLinkError(err instanceof Error ? err.message : '链路实测失败');
    } finally {
      setProbingLink(false);
    }
  };

  const handleCopyReport = async () => {
    const payload = {
      clientProbe: probe,
      linkDiag,
    };
    try {
      const bundle = await exportFullDiagnosticBundle(payload);
      if (bundle.savedPath) {
        setDiagSavedPath(bundle.savedPath);
      }
      setDiagLogPreview(bundle.text.slice(-1800));
      await navigator.clipboard.writeText(bundle.text).catch(() => {});
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch {
      // ignore clipboard errors on restricted webviews
    }
  };

  const allCodecs = probe ? Object.values(probe.codecs) : [];
  const videoCodecs = allCodecs.filter((c) => c.category === 'video');
  const audioCodecs = allCodecs.filter((c) => c.category === 'audio');
  const containerCodecs = allCodecs.filter((c) => c.category === 'container');

  return (
    <div
      data-focus-trap="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm md:p-6"
    >
      <div className="flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-white/15 bg-[#0f1624] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/20 text-sky-400">
              <Activity className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white">解码与链路自检</h2>
              <p className="text-xs text-slate-400">
                检测当前客户端的解码能力与直链连通性，帮助你获得更流畅的播放体验
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/5 text-slate-300 transition hover:bg-white/15 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="safe-bottom flex-1 space-y-5 overflow-y-auto p-4 sm:p-5">
          {isTauriRuntime() && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <div>
                <div className="font-semibold text-emerald-300">原生 libmpv 解码引擎已启用</div>
                <div className="mt-0.5 text-emerald-200/80">
                  实际播放由内置 libmpv + VA-API 硬解引擎驱动；播放中按 R3 可查看实时解码状态。
                </div>
              </div>
            </div>
          )}
          {/* Action bar */}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              data-autofocus="true"
              aria-busy={probingClient}
              onClick={handleRerunClient}
              className={`inline-flex h-11 items-center gap-2 rounded-xl bg-sky-500 px-4 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 ${
                probingClient ? 'opacity-60 cursor-wait' : ''
              }`}
            >
              <RefreshCw className={`h-4 w-4 ${probingClient ? 'animate-spin' : ''}`} />
              {probingClient ? '检测中...' : '重新检测设备'}
            </button>

            <button
              type="button"
              aria-busy={probingLink}
              onClick={handleRunLinkDiag}
              className={`inline-flex h-11 items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 text-sm font-semibold text-emerald-200 transition hover:bg-emerald-500/25 ${
                probingLink ? 'opacity-60 cursor-wait' : ''
              }`}
            >
              <Wifi className={`h-4 w-4 ${probingLink ? 'animate-pulse' : ''}`} />
              {probingLink ? '正在实测 Emby / STRM 直链...' : '开始实测直链链路'}
            </button>

            <button
              type="button"
              onClick={handleCopyReport}
              className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 text-sm font-medium text-slate-200 transition hover:bg-white/10"
            >
              <Copy className="h-4 w-4" />
              {copied ? '已导出并复制诊断日志' : '导出并复制诊断日志'}
            </button>
          </div>

          {(diagSavedPath || diagLogPreview) && (
            <div className="rounded-2xl border border-sky-500/25 bg-sky-950/20 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-sky-200">
                <span className="font-semibold">已收集本机诊断日志（自动脱敏）</span>
                {diagSavedPath && (
                  <span className="font-mono text-[11px] text-sky-300/90">{diagSavedPath}</span>
                )}
              </div>
              {diagLogPreview && (
                <pre className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap break-all rounded-xl bg-black/45 p-3 font-mono text-[11px] leading-relaxed text-slate-300">
                  {diagLogPreview}
                </pre>
              )}
            </div>
          )}

          {/* Browser info summary */}
          {probe && (
            <div className="grid gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <div className="text-xs text-slate-400">渲染内核</div>
                <div className="mt-1 text-sm font-semibold text-white">
                  {probe.browserName} {probe.chromiumVersion ? `v${probe.chromiumVersion}` : ''}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">屏幕 / DPR / 核心数</div>
                <div className="mt-1 text-sm font-semibold text-white">
                  {probe.screenWidth}×{probe.screenHeight} · {probe.devicePixelRatio}x ·{' '}
                  {probe.hardwareConcurrency || '?'}核
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">安全上下文 (HTTPS)</div>
                <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold">
                  {probe.isSecureContext ? (
                    <>
                      <ShieldCheck className="h-4 w-4 text-emerald-400" />
                      <span className="text-emerald-300">是 (可用高级 API)</span>
                    </>
                  ) : (
                    <>
                      <ShieldAlert className="h-4 w-4 text-amber-400" />
                      <span className="text-amber-300">否 (HTTP 直连模式)</span>
                    </>
                  )}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">关键接口</div>
                <div className="mt-1 text-xs text-slate-200">
                  MSE: {probe.apis.mediaSource ? '✓' : '✗'} · WebCodecs:{' '}
                  {probe.apis.webCodecs ? '✓' : '✗'} · WakeLock: {probe.apis.wakeLock ? '✓' : '✗'}
                </div>
              </div>
              <div className="sm:col-span-2 lg:col-span-4 border-t border-white/10 pt-2.5">
                <div className="text-[11px] text-slate-400">User-Agent</div>
                <div className="mt-0.5 break-all font-mono text-xs text-slate-300">
                  {probe.userAgent}
                </div>
              </div>
            </div>
          )}

          {/* Live Link Diagnostics */}
          {(linkDiag || linkError) && (
            <div className="rounded-2xl border border-emerald-500/25 bg-emerald-950/20 p-4">
              <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-emerald-300">
                <Server className="h-4 w-4" />
                链路实测结果
              </div>
              {linkError ? (
                <div className="text-sm text-rose-300">{linkError}</div>
              ) : linkDiag ? (
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-xl bg-black/30 p-3">
                    <div className="text-xs text-slate-400">Emby 服务</div>
                    <div className="mt-1 text-sm font-semibold text-white">
                      {linkDiag.emby.ok
                        ? `正常 (${linkDiag.emby.latencyMs} ms)`
                        : `异常: ${linkDiag.emby.error}`}
                    </div>
                    {linkDiag.emby.serverName && (
                      <div className="mt-0.5 text-xs text-slate-400">
                        {linkDiag.emby.serverName} v{linkDiag.emby.version}
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl bg-black/30 p-3">
                    <div className="text-xs text-slate-400">STRM 直链服务</div>
                    <div className="mt-1 text-sm font-semibold text-white">
                      {!linkDiag.strmService || linkDiag.strmService.skipped
                        ? linkDiag.strmService?.reason || '掌机直连模式（无需独立 STRM 服务）'
                        : linkDiag.strmService.ok
                          ? `可达 (${linkDiag.strmService.latencyMs} ms)`
                          : `不可达: ${linkDiag.strmService.error}`}
                    </div>
                  </div>

                  <div className="rounded-xl bg-black/30 p-3">
                    <div className="text-xs text-slate-400">直链连通与分段加载</div>
                    {linkDiag.directStream === null ? (
                      <div className="mt-1 text-xs text-slate-400">登录后可实测 STRM 直链</div>
                    ) : linkDiag.directStream.skipped ? (
                      <div className="mt-1 text-xs text-slate-400">{linkDiag.directStream.reason}</div>
                    ) : linkDiag.directStream.ok ? (
                      <>
                        <div className="mt-1 text-sm font-semibold text-emerald-300">
                          通畅 (302 {linkDiag.directStream.resolve302Ms}ms / CDN{' '}
                          {linkDiag.directStream.rangeLatencyMs}ms)
                        </div>
                        <div className="mt-0.5 truncate text-xs text-slate-400">
                          {linkDiag.directStream.cdnHost} · HTTP {linkDiag.directStream.cdnStatus}
                        </div>
                      </>
                    ) : (
                      <div className="mt-1 text-xs text-rose-300">
                        失败: {linkDiag.directStream.error || `HTTP ${linkDiag.directStream.cdnStatus}`}
                      </div>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          )}

          {/* Codec matrices */}
          {probe && (
            <div className="grid gap-4 md:grid-cols-3">
              <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                <h3 className="mb-3 text-sm font-semibold text-slate-200">视频解码能力</h3>
                <div className="space-y-2.5">
                  {videoCodecs.map((c) => (
                    <div key={c.id} className="flex items-center justify-between gap-2">
                      <span className="text-xs text-slate-300">{c.label}</span>
                      <StatusPill status={c} />
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                <h3 className="mb-3 text-sm font-semibold text-slate-200">音频解码能力</h3>
                <div className="space-y-2.5">
                  {audioCodecs.map((c) => (
                    <div key={c.id} className="flex items-center justify-between gap-2">
                      <span className="text-xs text-slate-300">{c.label}</span>
                      <StatusPill status={c} />
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                <h3 className="mb-3 text-sm font-semibold text-slate-200">容器与流媒体</h3>
                <div className="space-y-2.5">
                  {containerCodecs.map((c) => (
                    <div key={c.id} className="flex items-center justify-between gap-2">
                      <span className="text-xs text-slate-300">{c.label}</span>
                      <StatusPill status={c} />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
