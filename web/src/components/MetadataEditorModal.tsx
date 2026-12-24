import { useEffect, useState } from 'react';
import { FilePenLine, Loader2, Lock, RefreshCw, Save, X } from 'lucide-react';
import { api } from '../lib/api';
import type { EmbyItem } from '../types';

interface MetadataEditorModalProps {
  open: boolean;
  item: EmbyItem | null;
  onSaved: () => void;
  onClose: () => void;
}

function splitList(raw: string): string[] {
  return raw
    .split(/[,，、\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function MetadataEditorModal({ open, item, onSaved, onClose }: MetadataEditorModalProps) {
  const [name, setName] = useState('');
  const [originalTitle, setOriginalTitle] = useState('');
  const [sortName, setSortName] = useState('');
  const [year, setYear] = useState('');
  const [premiereDate, setPremiereDate] = useState('');
  const [rating, setRating] = useState('');
  const [officialRating, setOfficialRating] = useState('');
  const [genres, setGenres] = useState('');
  const [tags, setTags] = useState('');
  const [taglines, setTaglines] = useState('');
  const [overview, setOverview] = useState('');
  const [tmdbId, setTmdbId] = useState('');
  const [tvdbId, setTvdbId] = useState('');
  const [imdbId, setImdbId] = useState('');
  const [lockData, setLockData] = useState(false);

  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !item) return;
    setName(item.Name || '');
    setOriginalTitle(item.OriginalTitle || '');
    setSortName(item.SortName || '');
    setYear(item.ProductionYear ? String(item.ProductionYear) : '');
    setPremiereDate(item.PremiereDate ? item.PremiereDate.slice(0, 10) : '');
    setRating(
      item.CommunityRating !== undefined && item.CommunityRating !== null
        ? String(item.CommunityRating)
        : ''
    );
    setOfficialRating(item.OfficialRating || '');
    setGenres((item.Genres || []).join(', '));
    setTags((item.Tags || []).join(', '));
    setTaglines((item.Taglines || []).join('\n'));
    setOverview(item.Overview || '');
    setTmdbId(item.ProviderIds?.Tmdb || item.ProviderIds?.tmdb || '');
    setTvdbId(item.ProviderIds?.Tvdb || item.ProviderIds?.tvdb || '');
    setImdbId(item.ProviderIds?.Imdb || item.ProviderIds?.imdb || '');
    setLockData(Boolean(item.LockData));
    setMessage(null);
    setError(null);
  }, [open, item]);

  if (!open || !item) return null;

  const handleSave = async () => {
    if (!name.trim()) {
      setError('标题不能为空');
      return;
    }
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const nextProviderIds: Record<string, string> = { ...(item.ProviderIds || {}) };
      if (tmdbId.trim()) nextProviderIds.Tmdb = tmdbId.trim();
      else delete nextProviderIds.Tmdb;
      if (tvdbId.trim()) nextProviderIds.Tvdb = tvdbId.trim();
      else delete nextProviderIds.Tvdb;
      if (imdbId.trim()) nextProviderIds.Imdb = imdbId.trim();
      else delete nextProviderIds.Imdb;

      await api.updateItemMetadata(item.Id, {
        Name: name.trim(),
        OriginalTitle: originalTitle.trim(),
        SortName: sortName.trim(),
        ProductionYear: year.trim() ? Number(year.trim()) : null,
        PremiereDate: premiereDate.trim() ? `${premiereDate.trim()}T00:00:00.0000000Z` : null,
        CommunityRating: rating.trim() ? Number(rating.trim()) : null,
        OfficialRating: officialRating.trim(),
        Overview: overview,
        Genres: splitList(genres),
        Tags: splitList(tags),
        Taglines: taglines
          .split(/\n/)
          .map((s) => s.trim())
          .filter(Boolean),
        ProviderIds: nextProviderIds,
        LockData: lockData,
      });
      setMessage('元数据已保存');
      onSaved();
      setTimeout(() => onClose(), 350);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存元数据失败');
    } finally {
      setSaving(false);
    }
  };

  const handleRefresh = async (replaceAll: boolean) => {
    setRefreshing(true);
    setError(null);
    setMessage(null);
    try {
      await api.refreshItem(item.Id, {
        mode: replaceAll ? 'FullRefresh' : 'Default',
        replaceMetadata: replaceAll,
        replaceImages: false,
      });
      setMessage(replaceAll ? '已触发全量元数据重刷，稍后刷新即可看到结果' : '已触发缺失元数据补全');
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : '刷新失败');
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div
      data-focus-trap="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm md:p-6"
    >
      <div className="flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-white/15 bg-[#0f1624] shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/20 text-sky-400">
              <FilePenLine className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-base font-bold text-white sm:text-lg">编辑元数据</h2>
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

        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-slate-400">标题 *</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="h-10 w-full rounded-xl border border-white/15 bg-black/35 px-3 text-sm text-white outline-none focus:border-sky-400"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">原名（Original Title）</label>
              <input
                value={originalTitle}
                onChange={(e) => setOriginalTitle(e.target.value)}
                className="h-10 w-full rounded-xl border border-white/15 bg-black/35 px-3 text-sm text-white outline-none focus:border-sky-400"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">排序名（Sort Title）</label>
              <input
                value={sortName}
                onChange={(e) => setSortName(e.target.value)}
                className="h-10 w-full rounded-xl border border-white/15 bg-black/35 px-3 text-sm text-white outline-none focus:border-sky-400"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-xs text-slate-400">年份</label>
                <input
                  type="number"
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                  className="h-10 w-full rounded-xl border border-white/15 bg-black/35 px-3 text-sm text-white outline-none focus:border-sky-400"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">评分</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="10"
                  value={rating}
                  onChange={(e) => setRating(e.target.value)}
                  className="h-10 w-full rounded-xl border border-white/15 bg-black/35 px-3 text-sm text-white outline-none focus:border-sky-400"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">首播 / 上映日期</label>
              <input
                type="date"
                value={premiereDate}
                onChange={(e) => setPremiereDate(e.target.value)}
                className="h-10 w-full rounded-xl border border-white/15 bg-black/35 px-3 text-sm text-white outline-none focus:border-sky-400"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">分级（如 PG-13 / TV-MA）</label>
              <input
                value={officialRating}
                onChange={(e) => setOfficialRating(e.target.value)}
                className="h-10 w-full rounded-xl border border-white/15 bg-black/35 px-3 text-sm text-white outline-none focus:border-sky-400"
              />
            </div>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-slate-400">类型（Genres，逗号分隔）</label>
              <input
                value={genres}
                onChange={(e) => setGenres(e.target.value)}
                placeholder="动作, 科幻, 剧情"
                className="h-10 w-full rounded-xl border border-white/15 bg-black/35 px-3 text-sm text-white outline-none focus:border-sky-400"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">标签（Tags，逗号分隔）</label>
              <input
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                className="h-10 w-full rounded-xl border border-white/15 bg-black/35 px-3 text-sm text-white outline-none focus:border-sky-400"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-400">简介（Overview）</label>
            <textarea
              rows={4}
              value={overview}
              onChange={(e) => setOverview(e.target.value)}
              className="w-full rounded-xl border border-white/15 bg-black/35 p-3 text-sm leading-relaxed text-white outline-none focus:border-sky-400"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-400">宣传语（Taglines，每行一条）</label>
            <textarea
              rows={2}
              value={taglines}
              onChange={(e) => setTaglines(e.target.value)}
              className="w-full rounded-xl border border-white/15 bg-black/35 p-3 text-sm text-white outline-none focus:border-sky-400"
            />
          </div>

          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
            <div className="mb-2 text-xs font-semibold text-slate-300">外部刮削 ID</div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">TMDB ID</label>
                <input
                  value={tmdbId}
                  onChange={(e) => setTmdbId(e.target.value)}
                  className="h-9 w-full rounded-lg border border-white/15 bg-black/35 px-2.5 font-mono text-xs text-white outline-none focus:border-sky-400"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">TVDB ID</label>
                <input
                  value={tvdbId}
                  onChange={(e) => setTvdbId(e.target.value)}
                  className="h-9 w-full rounded-lg border border-white/15 bg-black/35 px-2.5 font-mono text-xs text-white outline-none focus:border-sky-400"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">IMDb ID</label>
                <input
                  value={imdbId}
                  onChange={(e) => setImdbId(e.target.value)}
                  className="h-9 w-full rounded-lg border border-white/15 bg-black/35 px-2.5 font-mono text-xs text-white outline-none focus:border-sky-400"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={lockData}
                onChange={(e) => setLockData(e.target.checked)}
                className="h-4 w-4 rounded accent-sky-400"
              />
              <Lock className="h-3.5 w-3.5 text-amber-400" />
              <span>锁定此条目，防止后续刷新覆盖手动修改</span>
            </label>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={refreshing}
                onClick={() => handleRefresh(false)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                补全元数据
              </button>
              <button
                type="button"
                disabled={refreshing}
                onClick={() => handleRefresh(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/15 px-3 text-xs text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
              >
                全量重刷
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 bg-black/25 px-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pt-3.5 sm:px-5 sm:py-4">
          <div className="text-xs">
            {error && <span className="text-rose-300">{error}</span>}
            {message && <span className="text-emerald-300">{message}</span>}
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="h-10 rounded-xl border border-white/15 bg-white/5 px-4 text-sm text-slate-300 hover:bg-white/10"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-sky-500 px-5 text-sm font-bold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              <span>{saving ? '保存中...' : '保存'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
