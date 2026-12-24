import { AlertTriangle, Cpu, Play, XCircle } from 'lucide-react';
import type { CompatibilityAssessment, PlayerMode } from '../types';

interface CompatDialogProps {
  open: boolean;
  title: string;
  assessment: CompatibilityAssessment;
  onCancel: () => void;
  onSwitchMode: (mode: PlayerMode) => void;
  onForceDirect: () => void;
}

const MODE_LABELS: Record<PlayerMode, string> = {
  direct: '直链原画',
  remux: '原画 · 仅转音频（保留原画质，经服务器转发）',
  '1080p8m': '兼容转码 1080P 8M（外网 / 移动网络更流畅）',
  '1080p4m': '兼容省流 1080P 4M',
  '720p4m': '兼容流畅 720P 3.5M',
};

export function CompatDialog({
  open,
  title,
  assessment,
  onCancel,
  onSwitchMode,
  onForceDirect,
}: CompatDialogProps) {
  if (!open) return null;

  const targetMode = assessment.recommendedMode === 'direct' ? '1080p8m' : assessment.recommendedMode;

  return (
    <div
      data-focus-trap="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-lg overflow-hidden rounded-3xl border border-amber-500/30 bg-[#101827] shadow-2xl">
        <div className="border-b border-white/10 bg-amber-500/10 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-500/20 text-amber-400">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-white">直链兼容性提醒</h3>
              <p className="line-clamp-1 text-xs text-amber-200/80">{title}</p>
            </div>
          </div>
        </div>

        <div className="space-y-4 p-4 sm:p-6">
          <div className="space-y-2 rounded-2xl border border-white/10 bg-black/30 p-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              检测到以下不兼容项
            </div>
            <ul className="space-y-1.5 text-sm text-amber-100">
              {assessment.reasons.map((r, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />
                  <span>{r}</span>
                </li>
              ))}
            </ul>
            {assessment.warnings.length > 0 && (
              <div className="mt-2 border-t border-white/10 pt-2 text-xs text-slate-400">
                {assessment.warnings.join('；')}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2.5">
            <button
              type="button"
              onClick={() => onSwitchMode(targetMode)}
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 py-2.5 text-center text-sm font-bold leading-snug text-slate-950 transition hover:bg-sky-400 active:scale-[0.99]"
            >
              <Cpu className="h-4 w-4" />
              {MODE_LABELS[targetMode]}
            </button>

            {assessment.level === 'audio_remux' && (
              <button
                type="button"
                onClick={() => onSwitchMode('1080p8m')}
                className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-sky-500/35 bg-sky-500/15 px-4 py-2.5 text-center text-sm font-medium leading-snug text-sky-200 transition hover:bg-sky-500/25"
              >
                <Cpu className="h-4 w-4" />
                {MODE_LABELS['1080p8m']}
              </button>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={onCancel}
                className="flex h-11 items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 text-sm font-medium text-slate-200 transition hover:bg-white/10"
              >
                <XCircle className="h-4 w-4" />
                取消播放
              </button>

              <button
                type="button"
                onClick={onForceDirect}
                className="flex h-11 items-center justify-center gap-2 rounded-xl border border-white/10 bg-transparent px-4 text-sm font-medium text-slate-400 transition hover:bg-white/5 hover:text-white"
              >
                <Play className="h-4 w-4" />
                仍尝试直链播放
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
