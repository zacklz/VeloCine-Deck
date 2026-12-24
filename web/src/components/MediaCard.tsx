import { Film, FolderOpen, Play } from 'lucide-react';
import { getEmbyImageUrl } from '../lib/api';
import type { EmbyItem } from '../types';
import { SmartImage } from './SmartImage';

export type MediaCardVariant = 'poster' | 'landscape' | 'library';

interface MediaCardProps {
  item: EmbyItem;
  variant?: MediaCardVariant;
  landscape?: boolean;
  className?: string;
  onSelect: (item: EmbyItem) => void;
}

function resolveCardImages(item: EmbyItem, variant: MediaCardVariant): string[] {
  const urls: string[] = [];

  if (variant === 'library') {
    if (item.ImageTags?.Primary) {
      urls.push(getEmbyImageUrl(item.Id, 'Primary', 640, item.ImageTags.Primary));
    }
    if (item.BackdropImageTags?.length) {
      urls.push(getEmbyImageUrl(item.Id, 'Backdrop', 640, item.BackdropImageTags[0]));
    }
    if (item.ImageTags?.Thumb) {
      urls.push(getEmbyImageUrl(item.Id, 'Thumb', 640, item.ImageTags.Thumb));
    }
    return urls;
  }

  if (variant === 'landscape') {
    if (item.ImageTags?.Thumb) {
      urls.push(getEmbyImageUrl(item.Id, 'Thumb', 560, item.ImageTags.Thumb));
    }
    if (item.BackdropImageTags?.length) {
      urls.push(getEmbyImageUrl(item.Id, 'Backdrop', 560, item.BackdropImageTags[0]));
    }
    if (item.Type === 'Episode' && item.ImageTags?.Primary) {
      urls.push(getEmbyImageUrl(item.Id, 'Primary', 560, item.ImageTags.Primary));
    }
    if (item.ParentThumbItemId) {
      urls.push(getEmbyImageUrl(item.ParentThumbItemId, 'Thumb', 560, item.ParentThumbImageTag));
    }
    if (item.ParentBackdropItemId) {
      urls.push(
        getEmbyImageUrl(
          item.ParentBackdropItemId,
          'Backdrop',
          560,
          item.ParentBackdropImageTags?.[0]
        )
      );
    }
    if (item.SeriesId) {
      urls.push(getEmbyImageUrl(item.SeriesId, 'Backdrop', 560));
      if (item.SeriesPrimaryImageTag) {
        urls.push(getEmbyImageUrl(item.SeriesId, 'Primary', 560, item.SeriesPrimaryImageTag));
      }
    }
    if (item.ImageTags?.Primary) {
      urls.push(getEmbyImageUrl(item.Id, 'Primary', 560, item.ImageTags.Primary));
    }
    return urls;
  }

  // poster
  if (item.ImageTags?.Primary) {
    urls.push(getEmbyImageUrl(item.Id, 'Primary', 420, item.ImageTags.Primary));
  }
  if (item.SeriesId) {
    urls.push(getEmbyImageUrl(item.SeriesId, 'Primary', 420, item.SeriesPrimaryImageTag));
  }
  if (item.BackdropImageTags?.length) {
    urls.push(getEmbyImageUrl(item.Id, 'Backdrop', 480, item.BackdropImageTags[0]));
  }
  if (item.ImageTags?.Thumb) {
    urls.push(getEmbyImageUrl(item.Id, 'Thumb', 480, item.ImageTags.Thumb));
  }
  return urls;
}

export function MediaCard({
  item,
  variant,
  landscape = false,
  className = '',
  onSelect,
}: MediaCardProps) {
  const effectiveVariant: MediaCardVariant = variant || (landscape ? 'landscape' : 'poster');
  const imgSrcs = resolveCardImages(item, effectiveVariant);
  const progress = item.UserData?.PlayedPercentage ?? 0;

  if (effectiveVariant === 'library') {
    const libraryFallback = (
      <>
        <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-slate-800 to-slate-950 text-slate-600">
          <FolderOpen className="h-10 w-10" />
        </div>
        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 flex items-end justify-between p-3.5">
          <div>
            <div className="text-sm font-bold tracking-tight text-white drop-shadow md:text-base">
              {item.Name}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-300/80">
              {item.CollectionType === 'movies'
                ? '电影库'
                : item.CollectionType === 'tvshows'
                  ? '剧集库'
                  : '媒体库'}
            </div>
          </div>
        </div>
      </>
    );

    return (
      <button
        type="button"
        onClick={() => onSelect(item)}
        className={`group relative aspect-video overflow-hidden rounded-2xl border border-white/10 bg-slate-900 text-left shadow-lg transition duration-300 hover:-translate-y-1 hover:border-sky-400/70 hover:shadow-[0_14px_28px_-8px_rgba(56,189,248,0.28)] active:scale-[0.96] ${className}`}
      >
        <SmartImage
          srcs={imgSrcs}
          alt={item.Name}
          loading="lazy"
          className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
          fallback={libraryFallback}
        />
      </button>
    );
  }

  const subtitle =
    item.Type === 'Episode'
      ? `${item.SeriesName || ''} · S${item.ParentIndexNumber ?? 1}E${item.IndexNumber ?? 1}`
      : [item.ProductionYear, item.Genres?.[0]].filter(Boolean).join(' · ');

  return (
    <button
      type="button"
      onClick={() => onSelect(item)}
      className={`group relative flex flex-col text-left transition duration-300 hover:-translate-y-1 active:scale-[0.96] ${className}`}
    >
      <div
        className={`relative w-full overflow-hidden rounded-2xl border border-white/10 bg-slate-900 shadow-lg transition group-hover:border-sky-400/65 group-hover:shadow-[0_14px_28px_-8px_rgba(56,189,248,0.28)] ${
          effectiveVariant === 'landscape' ? 'aspect-video' : 'aspect-[2/3]'
        }`}
      >
        <SmartImage
          srcs={imgSrcs}
          alt={item.Name}
          loading="lazy"
          className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
          fallback={
            <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-slate-800/80 to-slate-950 p-3 text-center text-slate-500">
              <Film className="h-8 w-8 opacity-60" />
              <span className="line-clamp-2 text-xs font-medium text-slate-400">{item.Name}</span>
            </div>
          }
        />

        <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent opacity-80 transition group-hover:opacity-100" />

        {item.CommunityRating && effectiveVariant === 'poster' && (
          <div className="absolute right-2 top-2 rounded-lg bg-black/70 px-2 py-0.5 text-[11px] font-semibold text-amber-300 backdrop-blur-md">
            ★ {item.CommunityRating.toFixed(1)}
          </div>
        )}

        <div className="absolute inset-0 flex items-center justify-center opacity-0 transition duration-200 group-hover:opacity-100">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white/95 text-slate-950 shadow-xl">
            <Play className="ml-0.5 h-5 w-5 fill-current" />
          </div>
        </div>

        {progress > 0 && progress < 98 && (
          <div className="absolute bottom-0 left-0 right-0 h-1.5 bg-black/60">
            <div
              className="h-full rounded-r-full bg-gradient-to-r from-sky-400 to-cyan-300"
              style={{ width: `${Math.min(100, Math.max(4, progress))}%` }}
            />
          </div>
        )}
      </div>

      <div className="mt-2.5 px-0.5">
        <div className="line-clamp-1 text-sm font-semibold text-slate-100 transition group-hover:text-white">
          {item.Name}
        </div>
        {subtitle && (
          <div className="mt-0.5 line-clamp-1 text-xs text-slate-400">{subtitle}</div>
        )}
      </div>
    </button>
  );
}
