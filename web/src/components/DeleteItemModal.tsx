import { useState } from 'react';
import { AlertTriangle, Loader2, Trash2, X } from 'lucide-react';
import { api } from '../lib/api';
import type { EmbyItem } from '../types';

interface DeleteItemModalProps {
  open: boolean;
  item: EmbyItem | null;
  onDeleted: (item: EmbyItem) => void;
  onClose: () => void;
}

const TYPE_LABEL: Record<string, string> = {
  Movie: '电影',
  Series: '剧集（含全部季与分集）',
  Season: '整季（含该季全部分集）',
  Episode: '单集',
  Video: '视频',
};

export function DeleteItemModal({ open, item, onDeleted, onClose }: DeleteItemModalProps) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open || !item) return null;

  const paths: string[] = [];
  if (item.Path) paths.push(item.Path);
  if (Array.isArray(item.MediaSources)) {
    for (const s of item.MediaSources) {
      if (s?.Path && !paths.includes(s.Path)) paths.push(String(s.Path));
    }
  }

  const handleConfirm = async () => {
    setDeleting(true);
    setError(null);
    try {
      await api.deleteItem(item.Id);
      onDeleted(item);
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      data-focus-trap="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-md overflow-hidden rounded-3xl border border-rose-500/35 bg-[#111522] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 bg-rose-500/10 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-500/20 text-rose-400">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">确认删除媒体</h3>
              <p className="text-xs text-rose-200/80">{TYPE_LABEL[item.Type] || item.Type}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/5 text-slate-300 hover:bg-white/15"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div className="space-y-2 rounded-2xl border border-white/10 bg-black/30 p-3.5 text-sm">
            <div className="font-semibold text-white">
              {item.SeriesName ? `${item.SeriesName} · ` : ''}
              {item.Name}
            </div>
            {paths.length > 0 && (
              <div className="space-y-1 pt-1">
                {paths.slice(0, 3).map((p) => (
                  <div
                    key={p}
                    className="break-all rounded-lg bg-white/5 px-2.5 py-1.5 font-mono text-[11px] text-slate-400"
                  >
                    {p}
                  </div>
                ))}
              </div>
            )}
          </div>

          <p className="text-xs leading-relaxed text-amber-200/90">
            此操作会调用 Emby 原生删除接口，可能同时从磁盘/挂载目录永久移除对应文件且无法撤销。
          </p>

          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              disabled={deleting}
              onClick={onClose}
              className="h-11 rounded-xl border border-white/15 bg-white/5 text-sm font-medium text-slate-200 hover:bg-white/10 disabled:opacity-50"
            >
              取消
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={handleConfirm}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-rose-600 text-sm font-bold text-white hover:bg-rose-500 disabled:opacity-50"
            >
              {deleting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="h-4 w-4" />
              )}
              <span>{deleting ? '删除中...' : '确认删除'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
