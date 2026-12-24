import { useEffect, useState, type FormEvent } from 'react';
import { Check, Film, Loader2, Search, Sparkles, X } from 'lucide-react';
import { api, getRemoteImageProxyUrl } from '../lib/api';
import { SmartImage } from './SmartImage';
import type { EmbyItem, RemoteSearchResult } from '../types';

interface IdentifyModalProps {
  open: boolean;
  item: EmbyItem | null;
  onApplied: () => void;
  onClose: () => void;
}

export function IdentifyModal({ open, item, onApplied, onClose }: IdentifyModalProps) {
  const [name, setName] = useState('');
  const [year, setYear] = useState('');
  const [tmdbId, setTmdbId] = useState('');
  const [tvdbId, setTvdbId] = useState('');
  const [imdbId, setImdbId] = useState('');
  const [replaceImages, setReplaceImages] = useState(true);

  const [searching, setSearching] = useState(false);
  const [applyingIdx, setApplyingIdx] = useState<number | null>(null);
  const [results, setResults] = useState<RemoteSearchResult[]>([]);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !item) return;
    setName(item.Name || '');
    setYear(item.ProductionYear ? String(item.ProductionYear) : '');
    setTmdbId(item.ProviderIds?.Tmdb || item.ProviderIds?.tmdb || '');
    setTvdbId(item.ProviderIds?.Tvdb || item.ProviderIds?.tvdb || '');
    setImdbId(item.ProviderIds?.Imdb || item.ProviderIds?.imdb || '');
    setResults([]);
    setSearched(false);
    setError(null);
    setApplyingIdx(null);
  }, [open, item]);

  if (!open || !item) return null;

  const handleSearch = async (e?: FormEvent) => {
    e?.preventDefault();
    setSearching(true);
    setError(null);
    setSearched(true);
    try {
      const res = await api.identifySearch(item.Id, {
        itemType: item.Type,
        name: name.trim() || undefined,
        year: year.trim() ? Number(year.trim()) : undefined,
        tmdbId: tmdbId.trim() || undefined,
        tvdbId: tvdbId.trim() || undefined,
        imdbId: imdbId.trim() || undefined,
      });
      setResults(res.results || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : '搜索失败');
    } finally {
      setSearching(false);
    }
  };

  const handleApply = async (idx: number, candidate: RemoteSearchResult) => {
    setApplyingIdx(idx);
    setError(null);
    try {
      await api.identifyApply(item.Id, candidate, replaceImages);
      onApplied();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '应用匹配结果失败');
    } finally {
      setApplyingIdx(null);
    }
  };

  return (
    <div
      data-focus-trap="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm md:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-white/15 bg-[#0f1624] shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-400">
              <Sparkles className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-base font-bold text-white sm:text-lg">匹配 / 识别元数据</h2>
              <p className="truncate text-xs text-slate-400">
                搜索 TMDB / TVDB 等来源，修复刮削错位：{item.Name}
              </p>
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

        <div className="safe-bottom flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          <form onSubmit={handleSearch} className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs text-slate-400">片名 / 剧名</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="输入准确名称"
                  className="h-10 w-full rounded-xl border border-white/15 bg-black/35 px-3 text-sm text-white outline-none focus:border-sky-400"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">年份</label>
                <input
                  type="number"
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                  placeholder="如 2024"
                  className="h-10 w-full rounded-xl border border-white/15 bg-black/35 px-3 text-sm text-white outline-none focus:border-sky-400"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">TMDB ID</label>
                <input
                  value={tmdbId}
                  onChange={(e) => setTmdbId(e.target.value)}
                  placeholder="可选"
                  className="h-10 w-full rounded-xl border border-white/15 bg-black/35 px-3 font-mono text-xs text-white outline-none focus:border-sky-400"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs text-slate-400">TVDB ID</label>
                <input
                  value={tvdbId}
                  onChange={(e) => setTvdbId(e.target.value)}
                  placeholder="可选"
                  className="h-9 w-full rounded-xl border border-white/15 bg-black/35 px-3 font-mono text-xs text-white outline-none focus:border-sky-400"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">IMDb ID</label>
                <input
                  value={imdbId}
                  onChange={(e) => setImdbId(e.target.value)}
                  placeholder="如 tt1234567"
                  className="h-9 w-full rounded-xl border border-white/15 bg-black/35 px-3 font-mono text-xs text-white outline-none focus:border-sky-400"
                />
              </div>
              <div className="flex items-end sm:col-span-2 sm:justify-between gap-3">
                <label className="flex h-9 cursor-pointer items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={replaceImages}
                    onChange={(e) => setReplaceImages(e.target.checked)}
                    className="h-4 w-4 rounded accent-sky-400"
                  />
                  <span>覆盖现有图片</span>
                </label>
                <button
                  type="submit"
                  disabled={searching}
                  className="inline-flex h-10 items-center gap-2 rounded-xl bg-sky-500 px-5 text-sm font-bold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
                >
                  {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                  <span>{searching ? '搜索中...' : '搜索匹配'}</span>
                </button>
              </div>
            </div>
          </form>

          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/15 px-3.5 py-2.5 text-xs text-rose-200">
              {error}
            </div>
          )}

          {searching ? (
            <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-400">
              <Loader2 className="h-5 w-5 animate-spin text-sky-400" />
              正在向 Emby 刮削源查询候选...
            </div>
          ) : searched && results.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-white/[0.02] py-12 text-center text-sm text-slate-400">
              未找到匹配结果，可尝试简化名称或直接填写 TMDB / IMDb ID
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {results.map((cand, idx) => (
                <div
                  key={`${cand.SearchProviderName || 'p'}-${cand.ProviderIds?.Tmdb || cand.Name || idx}-${idx}`}
                  className="flex gap-3.5 rounded-2xl border border-white/10 bg-white/[0.03] p-3"
                >
                  <div className="h-28 w-20 shrink-0 overflow-hidden rounded-xl bg-slate-900">
                    <SmartImage
                      srcs={[cand.ImageUrl ? getRemoteImageProxyUrl(cand.ImageUrl) : null]}
                      alt={cand.Name || 'candidate'}
                      className="h-full w-full object-cover"
                      fallback={
                        <div className="flex h-full w-full items-center justify-center text-slate-600">
                          <Film className="h-6 w-6" />
                        </div>
                      }
                    />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col justify-between">
                    <div>
                      <div className="line-clamp-1 text-sm font-bold text-white">
                        {cand.Name || '未命名'}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                        {cand.ProductionYear && (
                          <span className="rounded bg-white/10 px-1.5 py-0.5 text-slate-200">
                            {cand.ProductionYear}
                          </span>
                        )}
                        {cand.SearchProviderName && (
                          <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-sky-300">
                            {cand.SearchProviderName}
                          </span>
                        )}
                        {cand.ProviderIds?.Tmdb && (
                          <span className="font-mono text-[10px]">TMDB:{cand.ProviderIds.Tmdb}</span>
                        )}
                      </div>
                      {cand.Overview && (
                        <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-slate-400">
                          {cand.Overview}
                        </p>
                      )}
                    </div>
                    <div className="mt-2 flex justify-end">
                      <button
                        type="button"
                        disabled={applyingIdx !== null}
                        onClick={() => handleApply(idx, cand)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-500 px-3 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                      >
                        {applyingIdx === idx ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Check className="h-3.5 w-3.5" />
                        )}
                        <span>{applyingIdx === idx ? '应用中...' : '应用匹配'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
