import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  FilePenLine,
  Film,
  Heart,
  Image as ImageIcon,
  Layers,
  MoreHorizontal,
  Play,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react';
import { CompatDialog } from '../components/CompatDialog';
import { DeleteItemModal } from '../components/DeleteItemModal';
import { HorizontalRow } from '../components/HorizontalRow';
import { IdentifyModal } from '../components/IdentifyModal';
import { ImageManagerModal } from '../components/ImageManagerModal';
import { MetadataEditorModal } from '../components/MetadataEditorModal';
import { NetworkErrorView } from '../components/NetworkErrorView';
import { SmartImage } from '../components/SmartImage';
import { useGamepadBrowseAction } from '../handheld';
import { useBackLayer } from '../lib/backNav';
import { api, formatFriendlyError, formatTicks, getEmbyImageUrl } from '../lib/api';
import { isTauriRuntime } from '../lib/playerBackend';
import {
  formatMediaSourceMeta,
  pickDefaultMediaSource,
  setPreferredSourceType,
} from '../lib/mediaSource';
import { evaluateMediaCompatibility } from '../lib/probe';
import type {
  AuthUser,
  ClientProbeResult,
  CompatibilityAssessment,
  EmbyItem,
  MediaSource,
  PlayerMode,
  UserPreferences,
} from '../types';

interface DetailPageProps {
  itemId: string;
  user: AuthUser;
  probe: ClientProbeResult | null;
  preferences: UserPreferences;
  onPlay: (params: {
    item: EmbyItem;
    mode: PlayerMode;
    mediaSourceId?: string;
    startTicks?: number;
    episodes?: EmbyItem[];
  }) => void;
  onDeleted: () => void;
}

export function DetailPage({
  itemId,
  user,
  probe,
  preferences,
  onPlay,
  onDeleted,
}: DetailPageProps) {
  const [item, setItem] = useState<EmbyItem | null>(null);
  const [seasons, setSeasons] = useState<EmbyItem[]>([]);
  const [selectedSeasonId, setSelectedSeasonId] = useState<string>('');
  const [episodes, setEpisodes] = useState<EmbyItem[]>([]);
  const [activeEpisode, setActiveEpisode] = useState<EmbyItem | null>(null);
  const [mediaSources, setMediaSources] = useState<MediaSource[]>([]);
  const [selectedSourceId, setSelectedSourceId] = useState<string>('');
  const [logoFailed, setLogoFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadSeq, setReloadSeq] = useState(0);
  const [imageBust, setImageBust] = useState(0);

  // Management modals & menu
  const [manageMenuOpen, setManageMenuOpen] = useState(false);
  const manageMenuRef = useRef<HTMLDivElement>(null);
  const [editTarget, setEditTarget] = useState<EmbyItem | null>(null);
  const [identifyTarget, setIdentifyTarget] = useState<EmbyItem | null>(null);
  const [imageTarget, setImageTarget] = useState<EmbyItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<EmbyItem | null>(null);
  const [actionToast, setActionToast] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [pendingPlay, setPendingPlay] = useState<{
    target: EmbyItem;
    mediaSourceId?: string;
    startTicks: number;
    assessment: CompatibilityAssessment;
  } | null>(null);

  const canManage = Boolean(user.isAdmin || user.canDelete);

  useBackLayer(manageMenuOpen, () => setManageMenuOpen(false));
  useBackLayer(Boolean(editTarget), () => setEditTarget(null));
  useBackLayer(Boolean(identifyTarget), () => setIdentifyTarget(null));
  useBackLayer(Boolean(imageTarget), () => setImageTarget(null));
  useBackLayer(Boolean(deleteTarget), () => setDeleteTarget(null));
  useBackLayer(Boolean(pendingPlay), () => setPendingPlay(null));

  const showToast = useCallback((msg: string) => {
    setActionToast(msg);
    window.setTimeout(() => {
      setActionToast((prev) => (prev === msg ? null : prev));
    }, 2600);
  }, []);

  useEffect(() => {
    if (!manageMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (manageMenuRef.current && !manageMenuRef.current.contains(e.target as Node)) {
        setManageMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [manageMenuOpen]);

  const reloadDetail = useCallback(async () => {
    const detail = await api.getItem(itemId);
    setItem(detail);
    setLogoFailed(false);
    setImageBust(Date.now());
    if (detail.Type === 'Series') {
      const sList = await api.getSeasons(detail.Id);
      setSeasons(sList);
      if (selectedSeasonId) {
        const eps = await api.getEpisodes(detail.Id, selectedSeasonId);
        setEpisodes(eps);
      }
    }
  }, [itemId, selectedSeasonId]);

  useGamepadBrowseAction(
    useCallback(
      async (action) => {
        if (!item) return;
        if (action === 'lb' && seasons.length > 1) {
          const idx = seasons.findIndex((s) => s.Id === selectedSeasonId);
          if (idx > 0) setSelectedSeasonId(seasons[idx - 1].Id);
        } else if (action === 'rb' && seasons.length > 1) {
          const idx = seasons.findIndex((s) => s.Id === selectedSeasonId);
          if (idx !== -1 && idx + 1 < seasons.length) {
            setSelectedSeasonId(seasons[idx + 1].Id);
          }
        } else if (action === 'x' && !busyAction) {
          const nextFav = !item.UserData?.IsFavorite;
          setBusyAction('favorite');
          try {
            await api.setItemFavorite(item.Id, nextFav);
            setItem((prev) =>
              prev
                ? { ...prev, UserData: { ...(prev.UserData || {}), IsFavorite: nextFav } }
                : prev
            );
            showToast(nextFav ? '已加入收藏' : '已取消收藏');
          } catch (err) {
            showToast(err instanceof Error ? err.message : '操作失败');
          } finally {
            setBusyAction(null);
          }
        } else if (action === 'r3') {
          reloadDetail().catch(() => {});
        }
      },
      [item, seasons, selectedSeasonId, busyAction, reloadDetail, showToast]
    ),
    !manageMenuOpen && !editTarget && !identifyTarget && !imageTarget && !deleteTarget && !pendingPlay
  );

  const mediaSource = useMemo(
    () => pickDefaultMediaSource(mediaSources, selectedSourceId, preferences.preferredSourceType),
    [mediaSources, selectedSourceId, preferences.preferredSourceType]
  );

  useEffect(() => {
    if (mediaSources.length === 0) return;
    const def = pickDefaultMediaSource(mediaSources, undefined, preferences.preferredSourceType);
    if (def) setSelectedSourceId(def.id);
  }, [preferences.preferredSourceType]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    setSeasons([]);
    setEpisodes([]);
    setActiveEpisode(null);
    setMediaSources([]);
    setSelectedSourceId('');
    setLogoFailed(false);

    api
      .getItem(itemId)
      .then(async (detail) => {
        if (!active) return;
        setItem(detail);

        if (detail.Type === 'Series') {
          const sList = await api.getSeasons(detail.Id);
          if (!active) return;
          setSeasons(sList);
          if (sList.length > 0) {
            setSelectedSeasonId(sList[0].Id);
          }
        } else {
          const pb = await api.getPlaybackInfo(detail.Id);
          if (!active) return;
          setMediaSources(pb.mediaSources);
          const def = pickDefaultMediaSource(
            pb.mediaSources,
            undefined,
            preferences.preferredSourceType
          );
          setSelectedSourceId(def?.id || '');
        }
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(formatFriendlyError(err, '加载影片详情失败'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [itemId, reloadSeq]);

  // Auto-focus primary Play / Resume button once Detail item (and active episode for Series) finishes loading
  const activeEpisodeId = activeEpisode?.Id ?? null;
  useEffect(() => {
    if (loading || !item) return;
    if (item.Type === 'Series' && !activeEpisodeId) return;
    if (!isTauriRuntime() && document.documentElement.dataset.inputMode !== 'gamepad') return;
    const t = window.setTimeout(() => {
      if (isTauriRuntime()) {
        document.documentElement.dataset.inputMode = 'gamepad';
      }
      const btn = document.querySelector<HTMLElement>('main [data-autofocus="true"]');
      btn?.focus({ preventScroll: true });
    }, 80);
    return () => window.clearTimeout(t);
  }, [loading, item, activeEpisodeId]);

  useEffect(() => {
    if (!item || item.Type !== 'Series' || !selectedSeasonId) return;
    let active = true;
    api.getEpisodes(item.Id, selectedSeasonId).then((eps) => {
      if (!active) return;
      setEpisodes(eps);
      const firstUnplayed =
        eps.find((e) => (e.UserData?.PlaybackPositionTicks || 0) > 0) ||
        eps.find((e) => !e.UserData?.Played) ||
        eps[0];
      setActiveEpisode(firstUnplayed || null);
    });
    return () => {
      active = false;
    };
  }, [item, selectedSeasonId]);

  useEffect(() => {
    if (!activeEpisode) return;
    let active = true;
    api
      .getPlaybackInfo(activeEpisode.Id)
      .then((pb) => {
        if (!active) return;
        setMediaSources(pb.mediaSources);
        const def = pickDefaultMediaSource(
          pb.mediaSources,
          undefined,
          preferences.preferredSourceType
        );
        setSelectedSourceId(def?.id || '');
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [activeEpisode]);

  const assessment = useMemo(
    () => evaluateMediaCompatibility(mediaSource, probe),
    [mediaSource, probe]
  );

  const handleStartPlay = async (
    target: EmbyItem,
    resumeTicks = 0,
    forcedMode?: PlayerMode,
    forcedSourceId?: string
  ) => {
    if (forcedMode) {
      onPlay({
        item: target,
        mode: forcedMode,
        mediaSourceId: forcedSourceId || mediaSource?.id,
        startTicks: resumeTicks,
        episodes: episodes.length > 0 ? episodes : undefined,
      });
      return;
    }

    let src = mediaSource;
    if (!src || (activeEpisode && target.Id !== activeEpisode.Id && item?.Type === 'Series')) {
      try {
        const pb = await api.getPlaybackInfo(target.Id);
        src = pickDefaultMediaSource(
          pb.mediaSources,
          forcedSourceId,
          preferences.preferredSourceType
        );
      } catch {
        // ignore and proceed
      }
    }

    const evalRes = evaluateMediaCompatibility(src, probe);
    if (!evalRes.compatible) {
      setPendingPlay({
        target,
        mediaSourceId: src?.id,
        startTicks: resumeTicks,
        assessment: evalRes,
      });
      return;
    }

    onPlay({
      item: target,
      mode: 'direct',
      mediaSourceId: src?.id,
      startTicks: resumeTicks,
      episodes: episodes.length > 0 ? episodes : undefined,
    });
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl p-6">
        <div className="h-80 animate-pulse rounded-3xl bg-white/5" />
      </div>
    );
  }

  if (loadError || !item) {
    return (
      <NetworkErrorView
        message={loadError || '无法加载影片详情'}
        onRetry={() => setReloadSeq((n) => n + 1)}
        retrying={loading}
      />
    );
  }

  const playTarget = item.Type === 'Series' ? activeEpisode : item;
  const resumeTicks = playTarget?.UserData?.PlaybackPositionTicks || 0;
  const backdropId = item.BackdropImageTags?.length
    ? item.Id
    : item.ParentBackdropItemId || item.SeriesId || item.Id;
  const backdropTag = item.BackdropImageTags?.[0] || item.ParentBackdropImageTags?.[0];
  const hasLogo = Boolean(item.ImageTags?.Logo && !logoFailed);
  const castList = (item.People || []).slice(0, 14);

  return (
    <div className="pb-14">
      {/* Full-bleed Cinema Hero */}
      <div className="relative border-b border-white/10">
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <SmartImage
            srcs={[
              item.BackdropImageTags?.length
                ? getEmbyImageUrl(item.Id, 'Backdrop', 1440, item.BackdropImageTags[0], imageBust || undefined)
                : null,
              item.ParentBackdropItemId
                ? getEmbyImageUrl(
                    item.ParentBackdropItemId,
                    'Backdrop',
                    1440,
                    item.ParentBackdropImageTags?.[0],
                    imageBust || undefined
                  )
                : null,
              item.ImageTags?.Thumb
                ? getEmbyImageUrl(item.Id, 'Thumb', 1440, item.ImageTags.Thumb, imageBust || undefined)
                : null,
              item.ImageTags?.Primary
                ? getEmbyImageUrl(item.Id, 'Primary', 1200, item.ImageTags.Primary, imageBust || undefined)
                : null,
            ]}
            alt={item.Name}
            className="absolute inset-0 h-full w-full object-cover opacity-45"
            fallback={null}
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#090d16] via-[#090d16]/80 to-[#090d16]/45" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#090d16] via-[#090d16]/35 to-black/30" />
        </div>

        <div className="relative z-20 mx-auto flex max-w-[1600px] flex-col gap-5 px-4 py-5 md:flex-row md:gap-7 md:px-8 md:py-10">
          {/* Desktop poster */}
          <div className="hidden shrink-0 md:block">
            <div className="w-56 overflow-hidden rounded-2xl border border-white/15 bg-slate-900 shadow-2xl">
              <SmartImage
                srcs={[
                  item.ImageTags?.Primary
                    ? getEmbyImageUrl(item.Id, 'Primary', 480, item.ImageTags.Primary, imageBust || undefined)
                    : null,
                  item.SeriesId && item.SeriesPrimaryImageTag
                    ? getEmbyImageUrl(item.SeriesId, 'Primary', 480, item.SeriesPrimaryImageTag, imageBust || undefined)
                    : null,
                  item.BackdropImageTags?.length
                    ? getEmbyImageUrl(item.Id, 'Backdrop', 640, item.BackdropImageTags[0], imageBust || undefined)
                    : null,
                ]}
                alt={item.Name}
                className="aspect-[2/3] w-full object-cover"
                fallback={
                  <div className="flex aspect-[2/3] w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-slate-800/80 to-slate-950 p-4 text-center text-slate-500">
                    <Film className="h-12 w-12 opacity-60" />
                    <span className="line-clamp-2 text-xs font-medium text-slate-400">
                      {item.Name}
                    </span>
                  </div>
                }
              />
            </div>
          </div>

          <div className="flex flex-1 flex-col justify-end space-y-4">
            {/* Mobile side-by-side poster + title/meta; desktop renders title/meta directly */}
            <div className="flex items-end gap-4 md:block">
              <div className="w-28 shrink-0 overflow-hidden rounded-xl border border-white/15 bg-slate-900 shadow-2xl sm:w-32 md:hidden">
                <SmartImage
                  srcs={[
                    item.ImageTags?.Primary
                      ? getEmbyImageUrl(item.Id, 'Primary', 360, item.ImageTags.Primary, imageBust || undefined)
                      : null,
                    item.SeriesId && item.SeriesPrimaryImageTag
                      ? getEmbyImageUrl(item.SeriesId, 'Primary', 360, item.SeriesPrimaryImageTag, imageBust || undefined)
                      : null,
                    item.BackdropImageTags?.length
                      ? getEmbyImageUrl(item.Id, 'Backdrop', 480, item.BackdropImageTags[0], imageBust || undefined)
                      : null,
                  ]}
                  alt={item.Name}
                  className="aspect-[2/3] w-full object-cover"
                  fallback={
                    <div className="flex aspect-[2/3] w-full flex-col items-center justify-center gap-1.5 bg-gradient-to-br from-slate-800/80 to-slate-950 p-2 text-center text-slate-500">
                      <Film className="h-7 w-7 opacity-60" />
                    </div>
                  }
                />
              </div>

              <div className="min-w-0 flex-1">
                {hasLogo ? (
                  <img
                    src={getEmbyImageUrl(item.Id, 'Logo', 640, item.ImageTags?.Logo, imageBust || undefined)}
                    alt={item.Name}
                    onError={() => setLogoFailed(true)}
                    className="mb-2 max-h-14 w-auto max-w-[220px] object-contain drop-shadow-[0_4px_16px_rgba(0,0,0,0.8)] sm:max-h-20 sm:max-w-[320px] md:max-h-24 md:max-w-[420px]"
                  />
                ) : (
                  <h1 className="text-xl font-extrabold leading-tight tracking-tight text-white drop-shadow sm:text-2xl md:text-4xl">
                    {item.Name}
                  </h1>
                )}

                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-200 sm:gap-2 sm:text-xs md:mt-2.5">
                  {item.ProductionYear && (
                    <span className="rounded-lg bg-white/10 px-2 py-0.5 backdrop-blur-md sm:px-2.5 sm:py-1">
                      {item.ProductionYear}
                    </span>
                  )}
                  {item.CommunityRating && (
                    <span className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 px-2 py-0.5 font-semibold text-amber-300 backdrop-blur-md sm:px-2.5 sm:py-1">
                      <Star className="h-3 w-3 fill-current sm:h-3.5 sm:w-3.5" />
                      {item.CommunityRating.toFixed(1)}
                    </span>
                  )}
                  {item.RunTimeTicks && (
                    <span className="rounded-lg bg-white/10 px-2 py-0.5 backdrop-blur-md sm:px-2.5 sm:py-1">
                      {formatTicks(item.RunTimeTicks)}
                    </span>
                  )}
                  {item.OfficialRating && (
                    <span className="rounded-lg border border-white/15 bg-black/35 px-2 py-0.5 text-[11px] text-slate-300 sm:py-1">
                      {item.OfficialRating}
                    </span>
                  )}
                  {item.Genres?.slice(0, 4).map((g) => (
                    <span
                      key={g}
                      className="rounded-lg bg-white/10 px-2 py-0.5 text-slate-200 sm:px-2.5 sm:py-1"
                    >
                      {g}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {item.Overview && (
              <p className="max-w-3xl text-sm leading-relaxed text-slate-200/90 line-clamp-4">
                {item.Overview}
              </p>
            )}

            {/* Multi-version Switcher (Local vs STRM) */}
            {mediaSources.length > 1 && (
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                  <Layers className="h-3.5 w-3.5 text-sky-400" />
                  <span>版本切换 ({mediaSources.length} 个片源)</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {mediaSources.map((src) => {
                    const meta = formatMediaSourceMeta(src);
                    const isSelected = mediaSource?.id === src.id;
                    return (
                      <button
                        key={src.id}
                        type="button"
                        title={src.name}
                        onClick={() => {
                          setSelectedSourceId(src.id);
                          setPreferredSourceType(src.isStrm ? 'strm' : 'local');
                        }}
                        className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs transition ${
                          isSelected
                            ? 'border-sky-400 bg-sky-500/20 text-white shadow-sm shadow-sky-500/20'
                            : 'border-white/10 bg-black/45 text-slate-300 hover:border-white/25 hover:bg-white/10'
                        }`}
                      >
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${
                            src.isStrm
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-indigo-500/20 text-indigo-300'
                          }`}
                        >
                          {meta.sourceTypeLabel}
                        </span>
                        <span className="font-medium">
                          {meta.summaryLine || src.name}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* MediaInfo & Compatibility Badge */}
            {mediaSource && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 font-semibold backdrop-blur-md ${
                    assessment.compatible
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                      : 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                  }`}
                >
                  {assessment.compatible ? (
                    <>
                      <CheckCircle2 className="h-4 w-4" />
                      可直链播放
                    </>
                  ) : assessment.level === 'audio_remux' ? (
                    <>
                      <AlertTriangle className="h-4 w-4" />
                      原画可播 · 仅需转音频（{assessment.reasons[0] || '音轨不兼容'}）
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="h-4 w-4" />
                      建议兼容播放（{assessment.reasons[0] || '编码不兼容'}）
                    </>
                  )}
                </span>

                <span className="rounded-xl border border-white/10 bg-black/45 px-3 py-1.5 text-slate-200 backdrop-blur-md">
                  {mediaSource.isStrm ? 'STRM 直链' : 'NAS 本地文件'}
                </span>

                {mediaSource.videoStream && (
                  <span className="rounded-xl border border-white/10 bg-black/45 px-3 py-1.5 text-slate-200 backdrop-blur-md">
                    {mediaSource.videoStream.width}×{mediaSource.videoStream.height} ·{' '}
                    {mediaSource.videoStream.codec.toUpperCase()}
                    {mediaSource.videoStream.bitDepth ? ` ${mediaSource.videoStream.bitDepth}bit` : ''}
                  </span>
                )}

                {mediaSource.audioStreams[0] && (
                  <span className="rounded-xl border border-white/10 bg-black/45 px-3 py-1.5 text-slate-200 backdrop-blur-md">
                    音频 {mediaSource.audioStreams[0].codec.toUpperCase()}{' '}
                    {mediaSource.audioStreams[0].channels || 2}ch
                  </span>
                )}

                <span className="rounded-xl border border-white/10 bg-black/45 px-3 py-1.5 text-slate-200 backdrop-blur-md">
                  字幕 {mediaSource.subtitleStreams.length} 条
                </span>
              </div>
            )}

            {/* Primary Play & Action Buttons */}
            <div className="flex flex-wrap items-center gap-2 pt-1 sm:gap-3">
              {playTarget && (
                resumeTicks > 0 ? (
                  <>
                    <button
                      type="button"
                      data-autofocus="true"
                      onClick={() => handleStartPlay(playTarget, resumeTicks)}
                      className="vc-btn-primary inline-flex h-11 items-center gap-2 rounded-2xl bg-white px-4 text-sm font-bold text-slate-950 shadow-xl sm:h-12 sm:px-6"
                    >
                      <Play className="h-4 w-4 fill-current" />
                      <span>继续 ({formatTicks(resumeTicks)})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStartPlay(playTarget, 0)}
                      title="从头播放"
                      className="vc-btn-glass inline-flex h-11 w-11 items-center justify-center gap-2 rounded-2xl border border-white/20 bg-white/10 text-sm font-semibold text-white backdrop-blur-md sm:h-12 sm:w-auto sm:px-5"
                    >
                      <RotateCcw className="h-4 w-4" />
                      <span className="hidden sm:inline">从头播放</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    data-autofocus="true"
                    onClick={() => handleStartPlay(playTarget, 0)}
                    className="vc-btn-primary inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-2xl bg-white px-5 text-sm font-bold text-slate-950 shadow-xl sm:h-12 sm:flex-none sm:px-7"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    {item.Type === 'Series'
                      ? `播放第 ${playTarget.IndexNumber ?? 1} 集`
                      : '立即播放'}
                  </button>
                )
              )}

              {/* Played Toggle */}
              <button
                type="button"
                disabled={busyAction === 'played'}
                onClick={async () => {
                  const nextPlayed = !item.UserData?.Played;
                  setBusyAction('played');
                  try {
                    await api.setItemPlayed(item.Id, nextPlayed);
                    setItem((prev) =>
                      prev
                        ? { ...prev, UserData: { ...(prev.UserData || {}), Played: nextPlayed } }
                        : prev
                    );
                    showToast(nextPlayed ? '已标记为看过' : '已标记为未看');
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : '操作失败');
                  } finally {
                    setBusyAction(null);
                  }
                }}
                title={item.UserData?.Played ? '标记为未看' : '标记为已看'}
                className={`vc-btn-glass inline-flex h-11 w-11 shrink-0 items-center justify-center gap-1.5 rounded-2xl border text-xs font-semibold backdrop-blur-md sm:h-12 sm:w-auto sm:px-4 ${
                  item.UserData?.Played
                    ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                    : 'border-white/15 bg-white/8 text-slate-200'
                }`}
              >
                <Check className="h-4 w-4" />
                <span className="hidden sm:inline">{item.UserData?.Played ? '已看' : '标记已看'}</span>
              </button>

              {/* Favorite Toggle */}
              <button
                type="button"
                disabled={busyAction === 'favorite'}
                onClick={async () => {
                  const nextFav = !item.UserData?.IsFavorite;
                  setBusyAction('favorite');
                  try {
                    await api.setItemFavorite(item.Id, nextFav);
                    setItem((prev) =>
                      prev
                        ? { ...prev, UserData: { ...(prev.UserData || {}), IsFavorite: nextFav } }
                        : prev
                    );
                    showToast(nextFav ? '已加入收藏' : '已取消收藏');
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : '操作失败');
                  } finally {
                    setBusyAction(null);
                  }
                }}
                title={item.UserData?.IsFavorite ? '取消收藏' : '收藏'}
                className={`vc-btn-icon inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border backdrop-blur-md sm:h-12 sm:w-12 ${
                  item.UserData?.IsFavorite
                    ? 'border-rose-400/50 bg-rose-500/20 text-rose-300'
                    : 'border-white/15 bg-white/8 text-slate-200'
                }`}
              >
                <Heart className={`h-4 w-4 ${item.UserData?.IsFavorite ? 'fill-current' : ''}`} />
              </button>

              {/* Admin / Delete Management Menu */}
              {canManage && (
                <div ref={manageMenuRef} className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => setManageMenuOpen((v) => !v)}
                    title="管理媒体"
                    className={`vc-btn-glass inline-flex h-11 w-11 items-center justify-center gap-1.5 rounded-2xl border text-xs font-semibold text-white backdrop-blur-md sm:h-12 sm:w-auto sm:px-4 ${
                      manageMenuOpen
                        ? 'border-sky-400/60 bg-sky-500/20'
                        : 'border-white/15 bg-white/8'
                    }`}
                  >
                    <MoreHorizontal className="h-4 w-4" />
                    <span className="hidden sm:inline">管理</span>
                  </button>

                  {manageMenuOpen && (
                    <div className="absolute right-0 top-[calc(100%+0.5rem)] z-50 w-52 overflow-hidden rounded-2xl border border-white/15 bg-[#0f172a] p-1.5 shadow-[0_20px_50px_rgba(0,0,0,0.7)] ring-1 ring-white/10">
                      {user.isAdmin && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setManageMenuOpen(false);
                              setEditTarget(item);
                            }}
                            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-medium text-slate-200 hover:bg-white/10"
                          >
                            <FilePenLine className="h-4 w-4 text-sky-400" />
                            <span>编辑元数据</span>
                          </button>

                          {(item.Type === 'Movie' || item.Type === 'Series') && (
                            <button
                              type="button"
                              onClick={() => {
                                setManageMenuOpen(false);
                                setIdentifyTarget(item);
                              }}
                              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-medium text-slate-200 hover:bg-white/10"
                            >
                              <Sparkles className="h-4 w-4 text-emerald-400" />
                              <span>匹配 / 识别信息</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => {
                              setManageMenuOpen(false);
                              setImageTarget(item);
                            }}
                            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-medium text-slate-200 hover:bg-white/10"
                          >
                            <ImageIcon className="h-4 w-4 text-indigo-300" />
                            <span>更换图片</span>
                          </button>

                          <button
                            type="button"
                            onClick={async () => {
                              setManageMenuOpen(false);
                              try {
                                await api.refreshItem(item.Id, { mode: 'Default' });
                                showToast('已触发刷新元数据，稍后可刷新页面');
                              } catch (err) {
                                showToast(err instanceof Error ? err.message : '刷新失败');
                              }
                            }}
                            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-medium text-slate-200 hover:bg-white/10"
                          >
                            <RefreshCw className="h-4 w-4 text-amber-300" />
                            <span>刷新元数据</span>
                          </button>
                        </>
                      )}

                      {user.canDelete && (
                        <>
                          {user.isAdmin && <div className="my-1 border-t border-white/10" />}
                          <button
                            type="button"
                            onClick={() => {
                              setManageMenuOpen(false);
                              setDeleteTarget(item);
                            }}
                            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-medium text-rose-300 hover:bg-rose-500/20"
                          >
                            <Trash2 className="h-4 w-4" />
                            <span>删除媒体</span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {actionToast && (
              <div className="inline-flex rounded-xl border border-sky-400/35 bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-200">
                {actionToast}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Main Content Container */}
      <div className="mx-auto max-w-[1600px] space-y-10 px-4 pt-8 md:px-8">
        {/* Seasons & Episodes for Series */}
        {item.Type === 'Series' && seasons.length > 0 && (
          <section className="space-y-5">
            <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1">
              {seasons.map((s) => (
                <button
                  key={s.Id}
                  type="button"
                  onClick={() => setSelectedSeasonId(s.Id)}
                  className={`h-10 shrink-0 rounded-xl px-4 text-sm font-semibold transition sm:h-11 ${
                    selectedSeasonId === s.Id
                      ? 'bg-sky-500 text-slate-950 shadow-lg shadow-sky-500/20'
                      : 'border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  {s.Name}
                </button>
              ))}
            </div>

            <div className="grid gap-3 sm:grid-cols-2 sm:gap-3.5 lg:grid-cols-3">
              {episodes.map((ep) => {
                const epPct = ep.UserData?.PlayedPercentage || 0;
                const epNumStr = String(ep.IndexNumber ?? '?').padStart(2, '0');
                const epImgSrcs = [
                  ep.ImageTags?.Primary
                    ? getEmbyImageUrl(ep.Id, 'Primary', 360, ep.ImageTags.Primary)
                    : null,
                  ep.ImageTags?.Thumb
                    ? getEmbyImageUrl(ep.Id, 'Thumb', 360, ep.ImageTags.Thumb)
                    : null,
                  ep.ParentThumbItemId
                    ? getEmbyImageUrl(ep.ParentThumbItemId, 'Thumb', 360, ep.ParentThumbImageTag)
                    : null,
                  item.BackdropImageTags?.length || item.ParentBackdropItemId
                    ? getEmbyImageUrl(backdropId, 'Backdrop', 360, backdropTag)
                    : null,
                  item.ImageTags?.Thumb
                    ? getEmbyImageUrl(item.Id, 'Thumb', 360, item.ImageTags.Thumb)
                    : null,
                  item.ImageTags?.Primary
                    ? getEmbyImageUrl(item.Id, 'Primary', 360, item.ImageTags.Primary)
                    : null,
                ];

                return (
                  <button
                    key={ep.Id}
                    type="button"
                    onClick={() => {
                      setActiveEpisode(ep);
                      handleStartPlay(ep, ep.UserData?.PlaybackPositionTicks || 0);
                    }}
                    className={`group flex items-center gap-3 rounded-2xl border p-2.5 text-left transition sm:gap-3.5 sm:p-3 ${
                      activeEpisode?.Id === ep.Id
                        ? 'border-sky-400/60 bg-sky-500/10'
                        : 'border-white/10 bg-white/[0.03] hover:border-white/25 hover:bg-white/[0.07]'
                    }`}
                  >
                    <div className="relative h-[72px] w-32 shrink-0 overflow-hidden rounded-xl bg-slate-900 sm:h-20 sm:w-36">
                      <SmartImage
                        srcs={epImgSrcs}
                        alt={ep.Name}
                        loading="lazy"
                        className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                        fallback={
                          <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-gradient-to-br from-slate-800/90 via-slate-900 to-slate-950 text-slate-400">
                            <Film className="h-5 w-5 text-slate-500/70" />
                            <span className="text-[11px] font-semibold tracking-wider text-slate-400">
                              EP {epNumStr}
                            </span>
                          </div>
                        }
                      />
                      <div className="absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition group-hover:bg-black/35 group-hover:opacity-100">
                        <Play className="h-6 w-6 fill-white text-white" />
                      </div>
                      {epPct > 0 && epPct < 98 && (
                        <div className="absolute bottom-0 left-0 right-0 h-1 bg-black/70">
                          <div className="h-full bg-sky-400" style={{ width: `${epPct}%` }} />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-sky-400">
                          第 {ep.IndexNumber ?? '?'} 集
                        </span>
                        {ep.RunTimeTicks && (
                          <span className="text-[11px] text-slate-400">
                            {formatTicks(ep.RunTimeTicks)}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <div className="line-clamp-1 text-sm font-semibold text-white">
                          {ep.Name}
                        </div>
                        {canManage && (
                          <span className="flex shrink-0 items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100">
                            {user.isAdmin && (
                              <span
                                role="button"
                                tabIndex={0}
                                title="编辑本集元数据"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setEditTarget(ep);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.stopPropagation();
                                    setEditTarget(ep);
                                  }
                                }}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 text-slate-300 hover:bg-sky-500/30 hover:text-white"
                              >
                                <FilePenLine className="h-3.5 w-3.5" />
                              </span>
                            )}
                            {user.canDelete && (
                              <span
                                role="button"
                                tabIndex={0}
                                title="删除本集"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDeleteTarget(ep);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.stopPropagation();
                                    setDeleteTarget(ep);
                                  }
                                }}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 text-slate-300 hover:bg-rose-500/30 hover:text-rose-200"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </span>
                            )}
                          </span>
                        )}
                      </div>
                      {ep.Overview && (
                        <div className="mt-1 line-clamp-1 text-xs text-slate-400">
                          {ep.Overview}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Cast Row */}
        {castList.length > 0 && (
          <HorizontalRow title="演职员">
            {castList.map((person, idx) => (
              <div
                key={`${person.Id}-${idx}`}
                className="flex w-28 shrink-0 snap-start flex-col items-center text-center"
              >
                <div className="h-24 w-24 overflow-hidden rounded-full border border-white/15 bg-slate-800 shadow-lg">
                  <SmartImage
                    srcs={[
                      person.PrimaryImageTag
                        ? getEmbyImageUrl(person.Id, 'Primary', 180, person.PrimaryImageTag)
                        : null,
                    ]}
                    alt={person.Name}
                    loading="lazy"
                    className="h-full w-full object-cover"
                    fallback={
                      <div className="flex h-full w-full items-center justify-center text-lg font-bold text-slate-400">
                        {person.Name.slice(0, 1)}
                      </div>
                    }
                  />
                </div>
                <div className="mt-2 line-clamp-1 text-xs font-semibold text-slate-200">
                  {person.Name}
                </div>
                {person.Role && (
                  <div className="mt-0.5 line-clamp-1 text-[11px] text-slate-400">
                    {person.Role}
                  </div>
                )}
              </div>
            ))}
          </HorizontalRow>
        )}
      </div>

      {/* Compatibility Warning Dialog */}
      {pendingPlay && (
        <CompatDialog
          open
          title={pendingPlay.target.Name}
          assessment={pendingPlay.assessment}
          onCancel={() => setPendingPlay(null)}
          onSwitchMode={(chosenMode) => {
            const target = pendingPlay.target;
            const sourceId = pendingPlay.mediaSourceId;
            const ticks = pendingPlay.startTicks;
            setPendingPlay(null);
            handleStartPlay(target, ticks, chosenMode, sourceId);
          }}
          onForceDirect={() => {
            const target = pendingPlay.target;
            const sourceId = pendingPlay.mediaSourceId;
            const ticks = pendingPlay.startTicks;
            setPendingPlay(null);
            handleStartPlay(target, ticks, 'direct', sourceId);
          }}
        />
      )}

      {/* Management Modals */}
      <MetadataEditorModal
        open={Boolean(editTarget)}
        item={editTarget}
        onSaved={() => {
          reloadDetail().catch(() => {});
          showToast('元数据已更新');
        }}
        onClose={() => setEditTarget(null)}
      />

      <IdentifyModal
        open={Boolean(identifyTarget)}
        item={identifyTarget}
        onApplied={() => {
          reloadDetail().catch(() => {});
          showToast('已应用匹配结果，稍后图片与简介将自动刷新');
        }}
        onClose={() => setIdentifyTarget(null)}
      />

      <ImageManagerModal
        open={Boolean(imageTarget)}
        item={imageTarget}
        onChanged={() => {
          reloadDetail().catch(() => {});
        }}
        onClose={() => setImageTarget(null)}
      />

      <DeleteItemModal
        open={Boolean(deleteTarget)}
        item={deleteTarget}
        onDeleted={(deleted) => {
          setDeleteTarget(null);
          if (deleted.Id === item.Id) {
            onDeleted();
          } else {
            setEpisodes((prev) => prev.filter((ep) => ep.Id !== deleted.Id));
            showToast(`已删除「${deleted.Name}」`);
          }
        }}
        onClose={() => setDeleteTarget(null)}
      />
    </div>
  );
}
