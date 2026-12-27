import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { GamepadSelect } from '../components/GamepadSelect';
import { MediaCard } from '../components/MediaCard';
import { NetworkErrorView } from '../components/NetworkErrorView';
import { useGamepadBrowseAction } from '../handheld';
import { api, formatFriendlyError } from '../lib/api';
import type { EmbyItem } from '../types';

interface LibraryPageProps {
  libraryId: string;
  title: string;
  searchQuery?: string;
  onSelectItem: (item: EmbyItem) => void;
}

const PAGE_SIZE = 36;

export function LibraryPage({
  libraryId,
  title,
  searchQuery,
  onSelectItem,
}: LibraryPageProps) {
  const [items, setItems] = useState<EmbyItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [sortBy, setSortBy] = useState('DateCreated,SortName');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadSeq, setReloadSeq] = useState(0);

  useEffect(() => {
    setPage(0);
  }, [libraryId, searchQuery, sortBy]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    const req = searchQuery
      ? api.search(searchQuery)
      : api.getLibraryItems(libraryId, {
          sortBy,
          sortOrder: sortBy.startsWith('SortName') ? 'Ascending' : 'Descending',
          startIndex: page * PAGE_SIZE,
          limit: PAGE_SIZE,
        });

    req
      .then((res) => {
        if (!active) return;
        setItems(res.Items || []);
        setTotal(res.TotalRecordCount || 0);
      })
      .catch((err) => {
        if (!active) return;
        setError(formatFriendlyError(err, '加载片库内容失败'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [libraryId, searchQuery, sortBy, page, reloadSeq]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const SORT_ORDER = [
    'DateCreated,SortName',
    'PremiereDate,SortName',
    'CommunityRating,SortName',
    'SortName',
  ];

  useGamepadBrowseAction(
    useCallback(
      (action) => {
        if (searchQuery) return;
        if (action === 'lb') {
          setPage((p) => Math.max(0, p - 1));
        } else if (action === 'rb') {
          setPage((p) => (p + 1 < totalPages ? p + 1 : p));
        } else if (action === 'x') {
          setSortBy((prev) => {
            const idx = SORT_ORDER.indexOf(prev);
            return SORT_ORDER[(idx + 1) % SORT_ORDER.length];
          });
        }
      },
      [searchQuery, totalPages]
    )
  );

  return (
    <div className="mx-auto max-w-[1600px] space-y-5 px-4 py-6 md:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-white">{title}</h1>
          <p className="mt-0.5 text-xs text-slate-400">共 {total} 项</p>
        </div>

        {!searchQuery && (
          <GamepadSelect
            value={sortBy}
            onChange={setSortBy}
            prefix="排序："
            align="right"
            options={[
              { value: 'DateCreated,SortName', label: '最近添加' },
              { value: 'PremiereDate,SortName', label: '上映日期' },
              { value: 'CommunityRating,SortName', label: '评分排序' },
              { value: 'SortName', label: '名称排序' },
            ]}
          />
        )}
      </div>

      {loading && items.length === 0 ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {Array.from({ length: 18 }).map((_, i) => (
            <div key={i} className="aspect-[2/3] animate-pulse rounded-2xl bg-white/5" />
          ))}
        </div>
      ) : error ? (
        <NetworkErrorView
          message={error}
          onRetry={() => setReloadSeq((n) => n + 1)}
          retrying={loading}
        />
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-12 text-center text-sm text-slate-400">
          没有找到相关影视内容
        </div>
      ) : (
        <div className="-mx-2 grid grid-cols-2 gap-4 px-2 py-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {items.map((item) => (
            <MediaCard key={item.Id} item={item} onSelect={onSelectItem} />
          ))}
        </div>
      )}

      {!searchQuery && totalPages > 1 && (
        <div className="flex items-center justify-center gap-3 pt-2">
          <button
            type="button"
            disabled={page === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className="inline-flex h-11 items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-4 text-sm text-white disabled:opacity-40"
          >
            <ChevronLeft className="h-4 w-4" />
            上一页
          </button>
          <span className="text-xs text-slate-300">
            第 {page + 1} / {totalPages} 页
          </span>
          <button
            type="button"
            disabled={page + 1 >= totalPages}
            onClick={() => setPage((p) => p + 1)}
            className="inline-flex h-11 items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-4 text-sm text-white disabled:opacity-40"
          >
            下一页
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}
