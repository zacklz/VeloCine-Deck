import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import {
  Check,
  Image as ImageIcon,
  Loader2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api, getEmbyImageUrl, getRemoteImageProxyUrl } from '../lib/api';
import { SmartImage } from './SmartImage';
import type { EmbyImageInfo, EmbyItem, EmbyRemoteImageInfo } from '../types';

interface ImageManagerModalProps {
  open: boolean;
  item: EmbyItem | null;
  onChanged: () => void;
  onClose: () => void;
}

type ManagedImageType = 'Primary' | 'Backdrop' | 'Logo' | 'Thumb';

const IMAGE_TABS: Array<{ type: ManagedImageType; label: string; aspect: string }> = [
  { type: 'Primary', label: '封面海报', aspect: 'aspect-[2/3]' },
  { type: 'Backdrop', label: '背景大图', aspect: 'aspect-video' },
  { type: 'Logo', label: 'Logo 标题图', aspect: 'aspect-[16/6]' },
  { type: 'Thumb', label: '横版缩略图', aspect: 'aspect-video' },
];

export function ImageManagerModal({ open, item, onChanged, onClose }: ImageManagerModalProps) {
  const [activeType, setActiveType] = useState<ManagedImageType>('Primary');
  const [currentImages, setCurrentImages] = useState<EmbyImageInfo[]>([]);
  const [remoteImages, setRemoteImages] = useState<EmbyRemoteImageInfo[]>([]);
  const [loadingCurrent, setLoadingCurrent] = useState(false);
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [bust, setBust] = useState(() => Date.now());
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadCurrent = useCallback(async () => {
    if (!item) return;
    setLoadingCurrent(true);
    try {
      const res = await api.getItemImages(item.Id);
      setCurrentImages(res.images || []);
    } catch {
      setCurrentImages([]);
    } finally {
      setLoadingCurrent(false);
    }
  }, [item]);

  const loadRemote = useCallback(
    async (type: ManagedImageType) => {
      if (!item) return;
      setLoadingRemote(true);
      setError(null);
      try {
        const res = await api.getRemoteImages(item.Id, type, 0, 24);
        setRemoteImages(res.Images || []);
      } catch (err) {
        setRemoteImages([]);
        setError(err instanceof Error ? err.message : '拉取在线候选图片失败');
      } finally {
        setLoadingRemote(false);
      }
    },
    [item]
  );

  useEffect(() => {
    if (!open || !item) return;
    setMessage(null);
    setError(null);
    setBust(Date.now());
    loadCurrent();
    loadRemote(activeType);
  }, [open, item, activeType, loadCurrent, loadRemote]);

  if (!open || !item) return null;

  const currentTabMeta = IMAGE_TABS.find((t) => t.type === activeType) || IMAGE_TABS[0];
  const filteredCurrent = currentImages.filter((img) => img.ImageType === activeType);

  const handleUseRemote = async (img: EmbyRemoteImageInfo, idx: number) => {
    if (!img.Url) return;
    setBusyKey(`remote-${idx}`);
    setError(null);
    setMessage(null);
    try {
      await api.downloadRemoteImage(item.Id, activeType, img.Url, img.ProviderName);
      setBust(Date.now());
      setMessage(`已更新「${currentTabMeta.label}」`);
      await loadCurrent();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : '应用图片失败');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDelete = async (img: EmbyImageInfo) => {
    setBusyKey(`del-${img.ImageType}-${img.ImageIndex ?? 0}`);
    setError(null);
    setMessage(null);
    try {
      await api.deleteItemImage(
        item.Id,
        activeType,
        activeType === 'Backdrop' ? img.ImageIndex : undefined
      );
      setBust(Date.now());
      setMessage(`已删除「${currentTabMeta.label}」`);
      await loadCurrent();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除图片失败');
    } finally {
      setBusyKey(null);
    }
  };

  const handleUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/^image\/(jpeg|jpg|png|webp)$/i.test(file.type)) {
      setError('仅支持 JPG / PNG / WebP 格式');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setError('图片大小不能超过 8 MB');
      return;
    }

    setBusyKey('upload');
    setError(null);
    setMessage(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('读取图片失败'));
        reader.readAsDataURL(file);
      });
      await api.uploadItemImage(item.Id, activeType, file.type, dataUrl);
      setBust(Date.now());
      setMessage(`已上传并应用「${currentTabMeta.label}」`);
      await loadCurrent();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : '上传图片失败');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div
      data-focus-trap="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm md:p-6"
    >
      <div className="flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-white/15 bg-[#0f1624] shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-300">
              <ImageIcon className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-base font-bold text-white sm:text-lg">管理与更换图片</h2>
              <p className="truncate text-xs text-slate-400">{item.Name}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/5 text-slate-300 hover:bg-white/15 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Image Type Tabs */}
        <div className="no-scrollbar flex items-center gap-2 overflow-x-auto border-b border-white/10 px-4 py-2.5 sm:px-5">
          {IMAGE_TABS.map((t) => (
            <button
              key={t.type}
              type="button"
              onClick={() => setActiveType(t.type)}
              className={`h-9 shrink-0 rounded-xl px-3.5 text-xs font-semibold transition ${
                activeType === t.type
                  ? 'bg-sky-500 text-slate-950'
                  : 'bg-white/5 text-slate-300 hover:bg-white/10'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="safe-bottom flex-1 space-y-5 overflow-y-auto p-4 sm:p-5">
          {(message || error) && (
            <div
              className={`rounded-xl border px-3.5 py-2 text-xs ${
                error
                  ? 'border-rose-500/30 bg-rose-500/15 text-rose-200'
                  : 'border-emerald-500/30 bg-emerald-500/15 text-emerald-200'
              }`}
            >
              {error || message}
            </div>
          )}

          {/* Current Image + Upload */}
          <section className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold text-white">当前{currentTabMeta.label}</div>
              <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-sky-500 px-3.5 text-xs font-bold text-slate-950 hover:bg-sky-400">
                {busyKey === 'upload' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5" />
                )}
                <span>上传本地图片</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleUpload}
                  className="hidden"
                />
              </label>
            </div>

            {loadingCurrent ? (
              <div className="py-6 text-center text-xs text-slate-400">读取中...</div>
            ) : filteredCurrent.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/15 py-6 text-center text-xs text-slate-400">
                当前暂无{currentTabMeta.label}，可从下方候选或本地上传
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                {filteredCurrent.map((img, i) => (
                  <div
                    key={`${img.ImageType}-${img.ImageIndex ?? i}-${img.ImageTag || ''}`}
                    className="group relative overflow-hidden rounded-xl border border-white/10 bg-slate-950"
                  >
                    <div className={`${currentTabMeta.aspect} w-full bg-slate-900`}>
                      <SmartImage
                        srcs={[
                          activeType === 'Backdrop'
                            ? `/api/emby/image/${encodeURIComponent(item.Id)}/Backdrop?maxWidth=480&quality=85&v=${bust}${img.ImageTag ? `&tag=${encodeURIComponent(img.ImageTag)}` : ''}`
                            : getEmbyImageUrl(item.Id, activeType, 480, img.ImageTag, bust),
                        ]}
                        alt={currentTabMeta.label}
                        className="h-full w-full object-contain"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 px-2.5 py-2 text-[11px] text-slate-400">
                      <span>
                        {img.Width && img.Height ? `${img.Width}×${img.Height}` : `#${i + 1}`}
                      </span>
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => handleDelete(img)}
                        className="inline-flex h-7 items-center gap-1 rounded-lg bg-rose-500/15 px-2 text-[11px] text-rose-300 hover:bg-rose-500/30 disabled:opacity-50"
                      >
                        <Trash2 className="h-3 w-3" />
                        删除
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Remote Candidates */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold text-white">在线候选图片</div>
              <span className="text-xs text-slate-400">点击即可设为当前{currentTabMeta.label}</span>
            </div>

            {loadingRemote ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                正在从 Emby 刮削源获取候选图片...
              </div>
            ) : remoteImages.length === 0 ? (
              <div className="rounded-2xl border border-white/10 bg-white/[0.02] py-10 text-center text-xs text-slate-400">
                暂无可用的在线候选图片
              </div>
            ) : (
              <div
                className={`grid gap-3 ${
                  activeType === 'Primary'
                    ? 'grid-cols-2 sm:grid-cols-4'
                    : 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3'
                }`}
              >
                {remoteImages.map((img, idx) => {
                  const previewUrl = img.ThumbnailUrl || img.Url || '';
                  const isBusy = busyKey === `remote-${idx}`;
                  return (
                    <div
                      key={`${img.Url || idx}-${idx}`}
                      className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.03]"
                    >
                      <div className={`${currentTabMeta.aspect} w-full bg-slate-950`}>
                        <SmartImage
                          srcs={[previewUrl ? getRemoteImageProxyUrl(previewUrl) : null]}
                          alt={`${currentTabMeta.label} ${idx + 1}`}
                          loading="lazy"
                          className={`h-full w-full ${activeType === 'Logo' ? 'object-contain p-2' : 'object-cover'}`}
                          fallback={
                            <div className="flex h-full w-full items-center justify-center text-[11px] text-slate-500">
                              预览不可用
                            </div>
                          }
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2 p-2.5 text-[11px]">
                        <div className="min-w-0 truncate text-slate-400">
                          {[
                            img.Width && img.Height ? `${img.Width}×${img.Height}` : null,
                            img.Language || null,
                            img.ProviderName || null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                        <button
                          type="button"
                          disabled={busyKey !== null || !img.Url}
                          onClick={() => handleUseRemote(img, idx)}
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-sky-500 px-2.5 text-[11px] font-bold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Check className="h-3 w-3" />
                          )}
                          <span>使用</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
