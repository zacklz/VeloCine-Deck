import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Info, Play, Star } from 'lucide-react';
import { HorizontalRow } from '../components/HorizontalRow';
import { MediaCard } from '../components/MediaCard';
import { NetworkErrorView } from '../components/NetworkErrorView';
import { SmartImage } from '../components/SmartImage';
import { useGamepadBrowseAction } from '../handheld';
import { api, formatFriendlyError, formatTicks, getEmbyImageUrl } from '../lib/api';
import { isTauriRuntime } from '../lib/playerBackend';
import type { EmbyItem, LibraryLatestSection } from '../types';

interface HomePageProps {
  onSelectLibrary: (lib: EmbyItem) => void;
  onSelectItem: (item: EmbyItem) => void;
  onSwitchServer?: () => void;
}

export function HomePage({ onSelectLibrary, onSelectItem, onSwitchServer }: HomePageProps) {
  const [views, setViews] = useState<EmbyItem[]>([]);
  const [resume, setResume] = useState<EmbyItem[]>([]);
  const [nextUp, setNextUp] = useState<EmbyItem[]>([]);
  const [latest, setLatest] = useState<EmbyItem[]>([]);
  const [latestByLibrary, setLatestByLibrary] = useState<LibraryLatestSection[]>([]);
  const [heroIdx, setHeroIdx] = useState(0);
  const [heroPaused, setHeroPaused] = useState(false);
  const heroTouchStartXRef = useRef<number | null>(null);
  const [logoFailedIds, setLogoFailedIds] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasLoadedRef = useRef(false);

  const loadHome = useCallback(() => {
    const isInitial = !hasLoadedRef.current;
    if (isInitial) {
      setLoading(true);
    } else {
      setRefreshing(true);
    }
    setError(null);
    api
      .getHome()
      .then((res) => {
        hasLoadedRef.current = true;
        setViews(res.views || []);
        setResume(res.resume || []);
        setNextUp(res.nextUp || []);
        setLatest(res.latest || []);
        setLatestByLibrary(res.latestByLibrary || []);
      })
      .catch((err) => {
        setError(formatFriendlyError(err, '加载首页失败'));
      })
      .finally(() => {
        setLoading(false);
        setRefreshing(false);
      });
  }, []);

  useEffect(() => {
    loadHome();
  }, [loadHome]);

  // Auto-focus primary Hero Watch button (or Retry button on network error) once Home finishes loading
  useEffect(() => {
    if (loading) return;
    if (!isTauriRuntime() && document.documentElement.dataset.inputMode !== 'gamepad') return;
    const t = window.setTimeout(() => {
      document.documentElement.dataset.inputMode = 'gamepad';
      const btn = document.querySelector<HTMLElement>('[data-autofocus="true"]');
      if (btn) {
        btn.focus({ preventScroll: true });
      }
    }, 80);
    return () => window.clearTimeout(t);
  }, [loading, error]);

  const heroItems = useMemo(() => {
    const withBackdrop = latest.filter(
      (i) => (i.BackdropImageTags && i.BackdropImageTags.length > 0) || i.ParentBackdropItemId
    );
    const pool = withBackdrop.length > 0 ? withBackdrop : latest;
    return pool.slice(0, 6);
  }, [latest]);

  useGamepadBrowseAction(
    useCallback(
      (action) => {
        if (action === 'lb' && heroItems.length > 1) {
          setHeroIdx((idx) => (idx - 1 + heroItems.length) % heroItems.length);
        } else if (action === 'rb' && heroItems.length > 1) {
          setHeroIdx((idx) => (idx + 1) % heroItems.length);
        } else if (action === 'x' || action === 'r3') {
          loadHome();
        }
      },
      [heroItems.length, loadHome]
    )
  );

  useEffect(() => {
    if (heroItems.length <= 1 || heroPaused) return;
    const id = window.setInterval(() => {
      setHeroIdx((idx) => (idx + 1) % heroItems.length);
    }, 8000);
    return () => window.clearInterval(id);
  }, [heroItems.length, heroPaused]);

  if (loading) {
    return (
      <div className="space-y-8 pb-12">
        <div className="h-[340px] w-full animate-pulse bg-white/5 md:h-[460px]" />
        <div className="mx-auto max-w-[1600px] space-y-6 px-4 md:px-8">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="aspect-video animate-pulse rounded-2xl bg-white/5" />
            ))}
          </div>
          <div className="grid grid-cols-3 gap-4 sm:grid-cols-5 lg:grid-cols-7">
            {Array.from({ length: 7 }).map((_, i) => (
              <div key={i} className="aspect-[2/3] animate-pulse rounded-2xl bg-white/5" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <NetworkErrorView
        message={error}
        onRetry={loadHome}
        onSwitchServer={onSwitchServer}
        retrying={loading}
      />
    );
  }

  const activeHero = heroItems[heroIdx % Math.max(1, heroItems.length)];
  const heroHasLogo = Boolean(activeHero?.ImageTags?.Logo && !logoFailedIds[activeHero.Id]);

  return (
    <div className="space-y-7 pb-14">
      {refreshing && (
        <div className="pointer-events-none fixed right-6 top-20 z-40 rounded-full border border-sky-400/35 bg-[#0f172a]/90 px-3 py-1 text-xs font-medium text-sky-200 shadow-lg backdrop-blur-md">
          正在刷新片库...
        </div>
      )}
      {/* Cinematic Hero Carousel */}
      {activeHero && (
        <section
          onMouseEnter={() => setHeroPaused(true)}
          onMouseLeave={() => setHeroPaused(false)}
          onTouchStart={(e) => {
            heroTouchStartXRef.current = e.touches[0]?.clientX ?? null;
          }}
          onTouchEnd={(e) => {
            const startX = heroTouchStartXRef.current;
            heroTouchStartXRef.current = null;
            if (startX === null || heroItems.length <= 1) return;
            const endX = e.changedTouches[0]?.clientX;
            if (endX === undefined) return;
            const delta = endX - startX;
            if (Math.abs(delta) >= 48) {
              if (delta < 0) {
                setHeroIdx((idx) => (idx + 1) % heroItems.length);
              } else {
                setHeroIdx((idx) => (idx - 1 + heroItems.length) % heroItems.length);
              }
            }
          }}
          data-scroll-top="true"
          className="relative h-[340px] w-full scroll-mt-24 overflow-hidden bg-slate-950 sm:h-[420px] md:h-[clamp(480px,54vh,620px)]"
        >
          <SmartImage
            key={activeHero.Id}
            srcs={[
              activeHero.BackdropImageTags?.length
                ? getEmbyImageUrl(activeHero.Id, 'Backdrop', 1440, activeHero.BackdropImageTags[0])
                : null,
              activeHero.ParentBackdropItemId
                ? getEmbyImageUrl(
                    activeHero.ParentBackdropItemId,
                    'Backdrop',
                    1440,
                    activeHero.ParentBackdropImageTags?.[0]
                  )
                : null,
              activeHero.ImageTags?.Thumb
                ? getEmbyImageUrl(activeHero.Id, 'Thumb', 1440, activeHero.ImageTags.Thumb)
                : null,
              activeHero.SeriesId
                ? getEmbyImageUrl(activeHero.SeriesId, 'Backdrop', 1440)
                : null,
              activeHero.ImageTags?.Primary
                ? getEmbyImageUrl(activeHero.Id, 'Primary', 1200, activeHero.ImageTags.Primary)
                : null,
            ]}
            alt={activeHero.Name}
            className="absolute inset-0 h-full w-full object-cover object-[50%_22%] transition duration-700"
            fallback={
              <div className="absolute inset-0 bg-gradient-to-br from-sky-950/40 via-slate-950 to-slate-950" />
            }
          />

          {/* Cinema Vignettes */}
          <div className="absolute inset-0 bg-gradient-to-r from-[#090d16] via-[#090d16]/70 to-transparent" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#090d16] via-[#090d16]/25 to-black/30" />

          {/* Hero Content */}
          <div className="relative z-10 mx-auto flex h-full max-w-[1800px] flex-col justify-end px-4 pt-20 pb-6 md:px-8 md:pt-24 md:pb-10">
            <div className="max-w-2xl space-y-2.5 sm:space-y-3">
              {heroHasLogo ? (
                <img
                  src={getEmbyImageUrl(activeHero.Id, 'Logo', 640, activeHero.ImageTags?.Logo)}
                  alt={activeHero.Name}
                  draggable={false}
                  onError={() =>
                    setLogoFailedIds((prev) => ({ ...prev, [activeHero.Id]: true }))
                  }
                  className="max-h-14 w-auto max-w-[220px] object-contain object-left drop-shadow-[0_4px_18px_rgba(0,0,0,0.85)] sm:max-h-18 sm:max-w-[260px] md:max-h-24 md:max-w-[340px]"
                />
              ) : (
                <h1 className="text-2xl font-extrabold tracking-tight text-white drop-shadow-lg sm:text-3xl md:text-5xl">
                  {activeHero.Name}
                </h1>
              )}

              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-200">
                {activeHero.ProductionYear && (
                  <span className="rounded-lg bg-white/10 px-2.5 py-1 backdrop-blur-md">
                    {activeHero.ProductionYear}
                  </span>
                )}
                {activeHero.CommunityRating && (
                  <span className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 px-2.5 py-1 text-amber-300 backdrop-blur-md">
                    <Star className="h-3.5 w-3.5 fill-current" />
                    {activeHero.CommunityRating.toFixed(1)}
                  </span>
                )}
                {activeHero.RunTimeTicks && (
                  <span className="rounded-lg bg-white/10 px-2.5 py-1 backdrop-blur-md">
                    {formatTicks(activeHero.RunTimeTicks)}
                  </span>
                )}
                {activeHero.Genres?.slice(0, 3).map((g) => (
                  <span
                    key={g}
                    className="rounded-lg border border-white/10 bg-black/35 px-2.5 py-1 text-slate-300"
                  >
                    {g}
                  </span>
                ))}
              </div>

              {activeHero.Overview && (
                <p className="line-clamp-2 max-w-xl text-sm leading-relaxed text-slate-300 md:text-[15px]">
                  {activeHero.Overview}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  data-autofocus="true"
                  data-scroll-top="true"
                  onClick={() => onSelectItem(activeHero)}
                  className="vc-btn-primary inline-flex h-12 scroll-mt-28 items-center gap-2 rounded-2xl bg-white px-6 text-sm font-bold text-slate-950 shadow-xl"
                >
                  <Play className="h-4 w-4 fill-current" />
                  立即观看
                </button>
                <button
                  type="button"
                  data-scroll-top="true"
                  onClick={() => onSelectItem(activeHero)}
                  className="vc-btn-glass inline-flex h-12 items-center gap-2 rounded-2xl border border-white/20 bg-white/10 px-5 text-sm font-semibold text-white backdrop-blur-md"
                >
                  <Info className="h-4 w-4" />
                  详情
                </button>
              </div>
            </div>

            {/* Carousel Controls */}
            {heroItems.length > 1 && (
              <div className="mt-5 flex items-center justify-between md:mt-0 md:justify-end md:gap-4">
                <div className="flex items-center gap-1.5">
                  {heroItems.map((h, i) => (
                    <button
                      key={h.Id}
                      type="button"
                      aria-label={`切换到第 ${i + 1} 项`}
                      onClick={() => setHeroIdx(i)}
                      className={`h-2 rounded-full transition-all ${
                        i === heroIdx ? 'w-7 bg-white' : 'w-2 bg-white/35 hover:bg-white/60'
                      }`}
                    />
                  ))}
                </div>
                <div className="hidden md:flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setHeroIdx((idx) => (idx - 1 + heroItems.length) % heroItems.length)
                    }
                    className="vc-btn-icon flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-black/40 text-white backdrop-blur-md hover:bg-black/65"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setHeroIdx((idx) => (idx + 1) % heroItems.length)}
                    className="vc-btn-icon flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-black/40 text-white backdrop-blur-md hover:bg-black/65"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Shelves Container */}
      <div className="mx-auto w-full max-w-[1800px] space-y-10 px-4 md:px-8">
        {/* Emby Libraries with Real Cover Artwork */}
        {views.length > 0 && (
          <HorizontalRow title="我的媒体库" subtitle={`${views.length} 个分区`}>
            {views.map((lib) => (
              <MediaCard
                key={lib.Id}
                item={lib}
                variant="library"
                onSelect={onSelectLibrary}
                className="w-[180px] shrink-0 snap-start sm:w-[240px] md:w-[270px]"
              />
            ))}
          </HorizontalRow>
        )}

        {/* Continue Watching */}
        {resume.length > 0 && (
          <HorizontalRow title="继续观看">
            {resume.map((item) => (
              <MediaCard
                key={item.Id}
                item={item}
                variant="landscape"
                onSelect={onSelectItem}
                className="w-[220px] shrink-0 snap-start sm:w-[280px] md:w-[310px]"
              />
            ))}
          </HorizontalRow>
        )}

        {/* Next Up */}
        {nextUp.length > 0 && (
          <HorizontalRow title="接下来">
            {nextUp.map((item) => (
              <MediaCard
                key={item.Id}
                item={item}
                variant="landscape"
                onSelect={onSelectItem}
                className="w-[220px] shrink-0 snap-start sm:w-[280px] md:w-[310px]"
              />
            ))}
          </HorizontalRow>
        )}

        {/* Per-Library Latest Shelves */}
        {latestByLibrary.length > 0
          ? latestByLibrary.map((section) => (
              <HorizontalRow
                key={section.libraryId}
                title={`最新 · ${section.libraryName}`}
                onSeeAll={() => {
                  const lib = views.find((v) => v.Id === section.libraryId);
                  if (lib) onSelectLibrary(lib);
                }}
              >
                {section.items.map((item) => (
                  <MediaCard
                    key={item.Id}
                    item={item}
                    variant="poster"
                    onSelect={onSelectItem}
                    className="w-[116px] shrink-0 snap-start sm:w-[162px] md:w-[182px]"
                  />
                ))}
              </HorizontalRow>
            ))
          : latest.length > 0 && (
              <HorizontalRow title="最近入库">
                {latest.map((item) => (
                  <MediaCard
                    key={item.Id}
                    item={item}
                    variant="poster"
                    onSelect={onSelectItem}
                    className="w-[116px] shrink-0 snap-start sm:w-[162px] md:w-[182px]"
                  />
                ))}
              </HorizontalRow>
            )}
      </div>
    </div>
  );
}
