import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import Hls from 'hls.js';
import {
  AlertCircle,
  ArrowLeft,
  Captions,
  ChevronLeft,
  ChevronRight,
  Cpu,
  FastForward,
  Gauge,
  Layers,
  ListVideo,
  Maximize,
  MessageSquareText,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Search,
  Settings,
  SlidersHorizontal,
  Sun,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { DanmuOverlay } from './DanmuOverlay';
import { GamepadSelect } from './GamepadSelect';
import {
  GamepadHintBar,
  activateFocusedElement,
  adjustFocusedRange,
  focusFirstInScope,
  getAxesState,
  moveFocusSpatial,
  useGamepadHandler,
  useInputMode,
  type GamepadHintItem,
} from '../handheld';
import { api, formatSeconds } from '../lib/api';
import { exportFullDiagnosticBundle, logClientEvent } from '../lib/logger';
import { createMpvBackend, getMpvLastError, type MpvStatsSnapshot } from '../lib/playerBackend';
import {
  PLAYBACK_SPEED_OPTIONS,
  formatMediaSourceMeta,
  getSavedPlaybackRate,
  getSavedPlayerBrightness,
  getSavedPlayerVolume,
  isBrowserCompatibleAudioCodec,
  loadSubtitleStyle,
  pickCompatibleAudioForRemux,
  pickDefaultMediaSource,
  pickPreferredAudio,
  pickPreferredSubtitle,
  processDanmuComments,
  saveDanmuDisplaySettings,
  savePlaybackRate,
  savePlayerBrightness,
  savePlayerVolume,
  saveSubtitleStyle,
  setPreferredSourceType,
} from '../lib/mediaSource';
import { findActiveCues, parseVtt, type VttCue } from '../lib/vtt';
import type {
  DanmuAnime,
  DanmuComment,
  DanmuDisplaySettings,
  EmbyItem,
  MediaMarkers,
  MediaSource,
  PlayerMode,
  ServerDefaults,
  UserPreferences,
} from '../types';

interface PlayerOverlayProps {
  item: EmbyItem;
  initialMode: PlayerMode;
  initialMediaSourceId?: string;
  startTicks?: number;
  episodes?: EmbyItem[];
  preferences: UserPreferences;
  serverDefaults: ServerDefaults;
  danmuDisplay: DanmuDisplaySettings;
  onDanmuDisplayChange: (next: DanmuDisplaySettings) => void;
  onPreferencesUpdated: (nextPrefs: UserPreferences) => void;
  onSelectEpisode?: (ep: EmbyItem) => void;
  onOpenSettings: () => void;
  onClose: () => void;
}

const BOOST_SPEED_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4] as const;

const MODE_META: Record<PlayerMode, { label: string; short: string; color: string }> = {
  direct: {
    label: '直链原画',
    short: '直链原画',
    color: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  },
  remux: {
    label: '原画 · 仅转音频',
    short: '仅转音频',
    color: 'bg-violet-500/20 text-violet-300 border-violet-500/40',
  },
  '1080p8m': {
    label: '兼容转码 · 1080P 8M',
    short: '兼容 1080P',
    color: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
  },
  '1080p4m': {
    label: '兼容省流 · 1080P 4M',
    short: '兼容 4M',
    color: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
  },
  '720p4m': {
    label: '兼容流畅 · 720P 3.5M',
    short: '兼容 720P',
    color: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  },
};

type DrawerKind = 'none' | 'mode' | 'version' | 'danmu' | 'subtitles' | 'audio' | 'speed' | 'episodes';

type GestureMode = 'pending' | 'seek' | 'volume' | 'brightness' | 'speed_boost';

interface GestureState {
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  startTime: number;
  mode: GestureMode;
  initialVideoTime: number;
  pendingSeekTime: number;
  initialVolume: number;
  initialBrightness: number;
  boostStartX?: number;
  boostBaseRate?: number;
}

interface GestureOsdState {
  kind: 'seek' | 'volume' | 'brightness' | 'tap' | 'speed_boost';
  label: string;
  subLabel?: string;
  percent?: number;
  icon?: 'seek_back' | 'seek_fwd' | 'play' | 'pause' | 'volume' | 'mute' | 'brightness' | 'speed';
}

function describeMediaError(err: MediaError | null): string {
  if (!err) return '未知媒体错误';
  const codeMap: Record<number, string> = {
    1: 'MEDIA_ERR_ABORTED (加载被中止)',
    2: 'MEDIA_ERR_NETWORK (网络/流读取中断)',
    3: 'MEDIA_ERR_DECODE (解码或封装解析失败)',
    4: 'MEDIA_ERR_SRC_NOT_SUPPORTED (格式/编码不支持或流无响应)',
  };
  const label = codeMap[err.code] || `CODE_${err.code}`;
  return err.message ? `${label}: ${err.message}` : label;
}

export function PlayerOverlay({
  item,
  initialMode,
  initialMediaSourceId,
  startTicks = 0,
  episodes = [],
  preferences,
  serverDefaults,
  danmuDisplay,
  onDanmuDisplayChange,
  onPreferencesUpdated,
  onSelectEpisode,
  onOpenSettings,
  onClose,
}: PlayerOverlayProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const seekOnReadyRef = useRef<number>(startTicks > 0 ? startTicks / 10_000_000 : 0);
  const gestureRef = useRef<GestureState | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const lastTouchAtRef = useRef(0);
  const tapTimerRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const osdTimerRef = useRef<number | null>(null);
  const isSpeedBoostingRef = useRef(false);
  const currentBoostRateRef = useRef<number | null>(null);
  const exitConfirmUntilRef = useRef<number>(0);
  const mutedPrevVolRef = useRef<number>(1);
  const stickShuttleRef = useRef<{ active: boolean; targetSec: number } | null>(null);
  const inputMode = useInputMode();
  const mpvBackend = useMemo(() => createMpvBackend(), []);
  const mpvLoadAtRef = useRef<number>(0);
  const mpvOpenedRef = useRef<boolean>(false);
  const [mpvStats, setMpvStats] = useState<MpvStatsSnapshot | null>(null);
  const [mpvMediaReadySeq, setMpvMediaReadySeq] = useState(0);
  const currentTimeRef = useRef(0);
  const playingRef = useRef(false);
  const eofTriggeredRef = useRef(false);
  const [danmuSeekSeq, setDanmuSeekSeq] = useState(0);

  const [loadingInfo, setLoadingInfo] = useState(true);
  const [mediaSources, setMediaSources] = useState<MediaSource[]>([]);
  const [source, setSource] = useState<MediaSource | null>(null);
  const [playSessionId, setPlaySessionId] = useState('');
  const [mode, setMode] = useState<PlayerMode>(initialMode);
  const [selectedAudioIdx, setSelectedAudioIdx] = useState<number | undefined>(undefined);
  const [selectedSubIdx, setSelectedSubIdx] = useState<number | null>(null);
  const [burnSubIdx, setBurnSubIdx] = useState<number | null>(null);

  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  currentTimeRef.current = currentTime;
  playingRef.current = playing;
  const [duration, setDuration] = useState(0);
  const [bufferedSec, setBufferedSec] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<number>(() => {
    const fromPref = Number(preferences.defaultPlaybackRate);
    if ((PLAYBACK_SPEED_OPTIONS as readonly number[]).includes(fromPref)) {
      return fromPref;
    }
    return getSavedPlaybackRate();
  });
  const playbackRateRef = useRef(playbackRate);
  playbackRateRef.current = playbackRate;
  const [volume, setVolume] = useState<number>(() => getSavedPlayerVolume());
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const [brightness, setBrightness] = useState<number>(() => getSavedPlayerBrightness());
  const brightnessRef = useRef(brightness);
  brightnessRef.current = brightness;
  const [speedBoostRate, setSpeedBoostRate] = useState<number | null>(null);
  const [gestureOsd, setGestureOsd] = useState<GestureOsdState | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showHud, setShowHud] = useState(true);
  const [hudActivityTick, setHudActivityTick] = useState(0);
  const [showStats, setShowStats] = useState(false);
  const [drawer, setDrawer] = useState<DrawerKind>('none');
  const [videoError, setVideoError] = useState<string | null>(null);
  const [videoErrorDetail, setVideoErrorDetail] = useState<string | null>(null);
  const [errorLogOpen, setErrorLogOpen] = useState(false);
  const [errorLogText, setErrorLogText] = useState<string | null>(null);
  const [errorLogPath, setErrorLogPath] = useState<string | null>(null);
  const videoErrorRef = useRef<string | null>(null);
  videoErrorRef.current = videoError;
  const durationRef = useRef(duration);
  durationRef.current = duration;

  // Emby intro / credits markers (read-only from StrmAssistantPro / Emby Chapters)
  const [markers, setMarkers] = useState<MediaMarkers | null>(null);
  const [introUndoToast, setIntroUndoToast] = useState<{ fromSec: number; toSec: number } | null>(null);
  const [introPromptDismissed, setIntroPromptDismissed] = useState(false);
  const [creditsPromptVisible, setCreditsPromptVisible] = useState(false);
  const introAutoSkippedRef = useRef(false);
  const creditsTriggeredRef = useRef(false);
  const introUndoTimerRef = useRef<number | null>(null);
  const markersRef = useRef<MediaMarkers | null>(null);
  markersRef.current = markers;

  // Subtitle rendering states (persisted locally)
  const initialSubStyle = useMemo(() => loadSubtitleStyle(), []);
  const [vttCues, setVttCues] = useState<VttCue[]>([]);
  const [subLoading, setSubLoading] = useState(false);
  const [subError, setSubError] = useState<string | null>(null);
  const [subSize, setSubSize] = useState<'sm' | 'md' | 'lg' | 'xl'>(initialSubStyle.size);
  const [subBg, setSubBg] = useState(initialSubStyle.bg);
  const [subBottom, setSubBottom] = useState<'low' | 'mid' | 'high'>(initialSubStyle.bottom);
  const [subOffsetSec, setSubOffsetSec] = useState(0);

  // Live diagnostics stats
  const [diagTick, setDiagTick] = useState(0);
  const [nextCountdown, setNextCountdown] = useState<number | null>(null);

  // Danmu states
  const [danmuEnabled, setDanmuEnabled] = useState<boolean>(preferences.danmuEnabledByDefault);
  const [danmuComments, setDanmuComments] = useState<DanmuComment[]>([]);
  const [danmuLoading, setDanmuLoading] = useState(false);
  const [danmuError, setDanmuError] = useState<string | null>(null);
  const [danmuMatchInfo, setDanmuMatchInfo] = useState<{
    animeTitle: string;
    episodeTitle: string;
    episodeId: number;
  } | null>(null);
  const [danmuAnimes, setDanmuAnimes] = useState<DanmuAnime[]>([]);
  const [selectedDanmuAnimeId, setSelectedDanmuAnimeId] = useState<number>(0);
  const [danmuKeyword, setDanmuKeyword] = useState('');
  const [danmuOffsetSec, setDanmuOffsetSec] = useState(0);
  const [danmuTab, setDanmuTab] = useState<'source' | 'style'>('source');

  const danmuSourceAvailable =
    preferences.danmuSourceMode === 'custom'
      ? Boolean(preferences.customDanmuApiUrl)
      : preferences.danmuSourceMode === 'server'
        ? serverDefaults.danmuConfigured
        : false;

  const hasSubtitles = Boolean(source && source.subtitleStreams.length > 0);
  const activeSubtitleStream = useMemo(
    () =>
      source && selectedSubIdx !== null
        ? source.subtitleStreams.find((s) => s.index === selectedSubIdx) ?? null
        : null,
    [source, selectedSubIdx]
  );
  // In native libmpv direct mode, render ALL embedded subtitles (ASS/SRT/PGS/VobSub) directly inside libmpv
  // to avoid Emby server-side VTT extraction timeouts on STRM/cloud files and preserve full ASS styling.
  const useMpvNativeSub = Boolean(
    mpvBackend && mode === 'direct' && burnSubIdx === null && activeSubtitleStream && !activeSubtitleStream.isExternal
  );

  const processedDanmuComments = useMemo(
    () =>
      processDanmuComments(danmuComments, {
        dedup: preferences.danmuDedup,
        dedupWindowSec: preferences.danmuDedupWindowSec,
        blockKeywords: preferences.danmuBlockKeywords,
      }),
    [
      danmuComments,
      preferences.danmuDedup,
      preferences.danmuDedupWindowSec,
      preferences.danmuBlockKeywords,
    ]
  );

  const nextEpisode = useMemo(() => {
    if (episodes.length === 0) return null;
    const idx = episodes.findIndex((e) => e.Id === item.Id);
    if (idx >= 0 && idx + 1 < episodes.length) return episodes[idx + 1];
    return null;
  }, [episodes, item.Id]);

  const bumpHudActivity = useCallback(() => {
    setHudActivityTick((t) => t + 1);
  }, []);

  const flashOsd = useCallback((osd: GestureOsdState, ms = 1100) => {
    if (osdTimerRef.current) window.clearTimeout(osdTimerRef.current);
    setGestureOsd(osd);
    if (ms > 0) {
      osdTimerRef.current = window.setTimeout(() => {
        setGestureOsd(null);
        osdTimerRef.current = null;
      }, ms);
    }
  }, []);

  const clearOsd = useCallback(() => {
    if (osdTimerRef.current) {
      window.clearTimeout(osdTimerRef.current);
      osdTimerRef.current = null;
    }
    setGestureOsd(null);
  }, []);

  // Declarative HUD auto-hide: stays visible when paused, error shown, or any drawer open
  useEffect(() => {
    if (!showHud || !playing || drawer !== 'none' || videoError) {
      return;
    }
    const timer = window.setTimeout(() => {
      setShowHud(false);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [showHud, playing, drawer, videoError, hudActivityTick]);

  // Sync playback rate when account preference updates externally
  useEffect(() => {
    const next = Number(preferences.defaultPlaybackRate);
    if ((PLAYBACK_SPEED_OPTIONS as readonly number[]).includes(next) && next !== playbackRateRef.current) {
      setPlaybackRate(next);
      playbackRateRef.current = next;
      if (videoRef.current && !isSpeedBoostingRef.current) {
        videoRef.current.playbackRate = next;
      }
    }
  }, [preferences.defaultPlaybackRate]);

  // Apply saved volume on mount
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.volume = volumeRef.current;
    }
  }, []);

  // Persist subtitle style locally
  useEffect(() => {
    saveSubtitleStyle({ size: subSize, bg: subBg, bottom: subBottom });
  }, [subSize, subBg, subBottom]);

  // Cleanup gesture/OSD/intro timers on unmount
  useEffect(() => {
    return () => {
      if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
      if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
      if (osdTimerRef.current) window.clearTimeout(osdTimerRef.current);
      if (introUndoTimerRef.current) window.clearTimeout(introUndoTimerRef.current);
    };
  }, []);

  const altSource = useMemo(() => {
    if (mediaSources.length <= 1 || !source) return null;
    return (
      mediaSources.find((s) => s.id !== source.id && s.isStrm !== source.isStrm) ||
      mediaSources.find((s) => s.id !== source.id) ||
      null
    );
  }, [mediaSources, source]);

  // Load media source info
  useEffect(() => {
    let active = true;
    setLoadingInfo(true);
    setVideoError(null);
    setVideoErrorDetail(null);
    setNextCountdown(null);
    setMarkers(null);
    setIntroUndoToast(null);
    setIntroPromptDismissed(false);
    setCreditsPromptVisible(false);
    introAutoSkippedRef.current = false;
    creditsTriggeredRef.current = false;
    if (introUndoTimerRef.current) {
      window.clearTimeout(introUndoTimerRef.current);
      introUndoTimerRef.current = null;
    }
    seekOnReadyRef.current = startTicks > 0 ? startTicks / 10_000_000 : 0;
    setMode(initialMode);
    setBurnSubIdx(null);

    api
      .getPlaybackInfo(item.Id)
      .then((res) => {
        if (!active) return;
        setMediaSources(res.mediaSources);
        setMarkers(res.markers ?? null);
        const first = pickDefaultMediaSource(
          res.mediaSources,
          initialMediaSourceId,
          preferences.preferredSourceType
        );
        setSource(first);
        setPlaySessionId(res.playSessionId);
        if (first) {
          const prefAudio = pickPreferredAudio(
            first.audioStreams,
            first.defaultAudioStreamIndex,
            preferences.defaultAudioLang
          );
          setSelectedAudioIdx(
            pickCompatibleAudioForRemux(
              first.audioStreams,
              prefAudio,
              preferences.defaultAudioLang
            )
          );
          setSelectedSubIdx(
            pickPreferredSubtitle(
              first.subtitleStreams,
              preferences.defaultSubtitleLang,
              first.defaultSubtitleStreamIndex,
              Boolean(mpvBackend)
            )
          );
          if (first.runTimeTicks) {
            setDuration(first.runTimeTicks / 10_000_000);
          }
        }
      })
      .catch((err) => {
        if (!active) return;
        setVideoError(err instanceof Error ? err.message : '加载影片播放信息失败');
      })
      .finally(() => {
        if (active) setLoadingInfo(false);
      });

    return () => {
      active = false;
    };
  }, [item.Id, initialMode, initialMediaSourceId, startTicks]);

  // Auto-match & load Danmu for current item
  useEffect(() => {
    setDanmuComments([]);
    setDanmuMatchInfo(null);
    setDanmuAnimes([]);
    setSelectedDanmuAnimeId(0);
    setDanmuError(null);
    setDanmuOffsetSec(0);
    setDanmuKeyword(item.SeriesName || item.Name || '');

    if (
      !danmuEnabled ||
      preferences.danmuSourceMode === 'off' ||
      !danmuSourceAvailable
    ) {
      return;
    }

    let active = true;
    setDanmuLoading(true);
    api
      .autoMatchDanmu({
        title: item.Name,
        seriesName: item.SeriesName,
        season: item.ParentIndexNumber,
        episode: item.IndexNumber,
        year: item.ProductionYear,
      })
      .then(async (res) => {
        if (!active) return;
        if (res.configured === false) {
          setDanmuError(res.reason || '弹幕源未配置');
          return;
        }
        setDanmuAnimes(res.animes || []);
        if (res.matched) {
          setSelectedDanmuAnimeId(res.matched.animeId);
          setDanmuMatchInfo({
            animeTitle: res.matched.animeTitle,
            episodeTitle: res.matched.episodeTitle,
            episodeId: res.matched.episodeId,
          });
          const data = await api.getDanmuComments(
            res.matched.episodeId,
            preferences.danmuConvertToSimplified
          );
          if (active) setDanmuComments(data.comments || []);
        } else if (res.animes?.length > 0) {
          setSelectedDanmuAnimeId(res.animes[0].animeId);
        }
      })
      .catch((err) => {
        if (active) setDanmuError(err instanceof Error ? err.message : '弹幕加载失败');
      })
      .finally(() => {
        if (active) setDanmuLoading(false);
      });

    return () => {
      active = false;
    };
  }, [
    item.Id,
    item.Name,
    item.SeriesName,
    item.ParentIndexNumber,
    item.IndexNumber,
    item.ProductionYear,
    preferences.danmuSourceMode,
    preferences.customDanmuApiUrl,
    danmuSourceAvailable,
    danmuEnabled,
  ]);

  // In mpv direct mode, audio tracks switch live via mpvBackend.setTrack without restarting loadfile.
  const hlsAudioReloadKey = mpvBackend && mode === 'direct' ? undefined : selectedAudioIdx;

  // Attach media stream whenever source / mode / audio / burnSub changes
  useEffect(() => {
    const video = videoRef.current;
    if (!source || (!mpvBackend && !video)) return;

    setVideoError(null);
    setVideoErrorDetail(null);
    setBuffering(true);

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const applySeekAndPlay = () => {
      if (!video) return;
      if (seekOnReadyRef.current > 1 && Number.isFinite(seekOnReadyRef.current)) {
        try {
          video.currentTime = seekOnReadyRef.current;
        } catch {
          // ignore
        }
        seekOnReadyRef.current = 0;
      }
      video.volume = volumeRef.current;
      video.playbackRate = isSpeedBoostingRef.current
        ? (currentBoostRateRef.current ?? (playbackRateRef.current >= 2 ? 3 : 2))
        : playbackRateRef.current;
      video.play().catch(() => {});
    };

    if (mode === 'direct' && !mpvBackend && video) {
      video.removeAttribute('crossorigin');
      video.src = source.directStreamUrl;
      video.load();
      const onLoaded = () => applySeekAndPlay();
      video.addEventListener('loadedmetadata', onLoaded, { once: true });
      return () => {
        video.removeEventListener('loadedmetadata', onLoaded);
      };
    }

    // Clear direct src cleanly before attaching MSE / HLS
    if (video) {
      video.pause();
      video.removeAttribute('src');
      video.load();
    }

    const hlsQs = new URLSearchParams({
      AudioCodec: 'aac',
      AudioBitrate: '192000',
      SegmentContainer: 'ts',
      TranscodingMaxAudioChannels: '2',
      VideoCodec: mode === 'remux' ? 'copy' : 'h264',
    });
    if (mode === '1080p8m') {
      hlsQs.set('VideoBitrate', '8000000');
      hlsQs.set('MaxWidth', '1920');
    } else if (mode === '1080p4m') {
      hlsQs.set('VideoBitrate', '4000000');
      hlsQs.set('MaxWidth', '1920');
    } else if (mode === '720p4m') {
      hlsQs.set('VideoBitrate', '3500000');
      hlsQs.set('MaxWidth', '1280');
    }
    if (selectedAudioIdx !== undefined) {
      hlsQs.set('AudioStreamIndex', String(selectedAudioIdx));
    }
    if (burnSubIdx !== null) {
      hlsQs.set('SubtitleStreamIndex', String(burnSubIdx));
      hlsQs.set('SubtitleMethod', 'Encode');
    }
    const hlsSep = source.hlsMasterBaseUrl.includes('?') ? '&' : '?';
    const hlsUrl = `${source.hlsMasterBaseUrl}${hlsSep}${hlsQs}`;

    // Native Tauri + libmpv playback path (SteamOS / Linux VA-API hardware decoding)
    if (mpvBackend) {
      const targetUrl = mode === 'direct' ? source.directStreamUrl : hlsUrl;
      const startSec = seekOnReadyRef.current > 1 ? seekOnReadyRef.current : undefined;
      seekOnReadyRef.current = 0;
      eofTriggeredRef.current = false;
      mpvLoadAtRef.current = Date.now();
      mpvOpenedRef.current = false;
      logClientEvent(
        'info',
        'player',
        `mpv_load mode=${mode} isStrm=${source.isStrm} item=${item.Name} url=${targetUrl}`
      );
      setDanmuSeekSeq((n) => n + 1);
      let cancelled = false;
      mpvBackend
        .load(targetUrl, startSec)
        .then(() => {
          if (cancelled) return;
          setPlaying(true);
          void mpvBackend.setVolume(volumeRef.current);
          void mpvBackend.setBrightness(brightnessRef.current);
          void mpvBackend.setSpeed(playbackRateRef.current);
        })
        .catch((err) => {
          if (cancelled) return;
          setBuffering(false);
          setVideoError('libmpv 播放失败');
          setVideoErrorDetail(err instanceof Error ? err.message : String(err));
        });
      return () => {
        cancelled = true;
        void mpvBackend.stop();
      };
    }

    if (!video) return;

    if (Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        maxBufferLength: 45,
        maxMaxBufferLength: 90,
        backBufferLength: 30,
        maxBufferHole: 0.5,
        highBufferWatchdogPeriod: 3,
        fragLoadingMaxRetry: 6,
      });
      hlsRef.current = hls;
      hls.loadSource(hlsUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        applySeekAndPlay();
      });
      hls.on(Hls.Events.ERROR, (_ev, data) => {
        if (data.fatal) {
          setBuffering(false);
          setVideoError(`兼容流播放异常 (${data.details})，请重试或更换码率`);
          setVideoErrorDetail(`HLS ${data.type}: ${data.details}${data.response?.code ? ` (HTTP ${data.response.code})` : ''}`);
        }
      });
      return () => {
        hls.destroy();
        if (hlsRef.current === hls) hlsRef.current = null;
      };
    }

    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = hlsUrl;
      video.load();
      video.addEventListener('loadedmetadata', applySeekAndPlay, { once: true });
    } else {
      setVideoError('当前环境不支持 MSE / HLS 播放');
    }
  }, [source, mode, hlsAudioReloadKey, burnSubIdx, item.Id]);

  // Load selected text subtitle VTT (only when NOT rendered natively by libmpv)
  useEffect(() => {
    if (!source || selectedSubIdx === null || burnSubIdx !== null || useMpvNativeSub) {
      setVttCues([]);
      setSubError(null);
      setSubLoading(false);
      return;
    }
    const sub = source.subtitleStreams.find((s) => s.index === selectedSubIdx);
    if (!sub || sub.isGraphical || !sub.vttUrl) {
      setVttCues([]);
      return;
    }

    let active = true;
    setSubLoading(true);
    setSubError(null);

    fetch(sub.vttUrl)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      })
      .then((text) => {
        if (!active) return;
        setVttCues(parseVtt(text));
      })
      .catch((err) => {
        if (!active) return;
        setVttCues([]);
        setSubError(err instanceof Error ? err.message : '字幕提取失败');
      })
      .finally(() => {
        if (active) setSubLoading(false);
      });

    return () => {
      active = false;
    };
  }, [source, selectedSubIdx, burnSubIdx, useMpvNativeSub]);

  // Screen WakeLock while playing
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    if (playing && 'wakeLock' in navigator) {
      navigator.wakeLock
        .request('screen')
        .then((s) => {
          lock = s;
        })
        .catch(() => {});
    }
    return () => {
      lock?.release().catch(() => {});
    };
  }, [playing]);

  // Sync Emby playback progress every 15s + stop on unmount
  useEffect(() => {
    if (!source) return;
    const playMethod = mode === 'direct' ? 'DirectPlay' : 'Transcode';

    api
      .reportProgress({
        kind: 'start',
        itemId: item.Id,
        mediaSourceId: source.id,
        positionTicks: Math.floor((mpvBackend ? currentTimeRef.current : (videoRef.current?.currentTime || 0)) * 10_000_000),
        playMethod,
        playSessionId,
      })
      .catch(() => {});

    const timer = window.setInterval(() => {
      if (videoErrorRef.current) return;
      if (mpvBackend) {
        if (currentTimeRef.current <= 0 && !playingRef.current) return;
        api
          .reportProgress({
            kind: 'progress',
            itemId: item.Id,
            mediaSourceId: source.id,
            positionTicks: Math.floor(currentTimeRef.current * 10_000_000),
            isPaused: !playingRef.current,
            playMethod,
            playSessionId,
          })
          .catch(() => {});
        return;
      }
      const v = videoRef.current;
      if (!v || v.error || v.readyState < 2) return;
      api
        .reportProgress({
          kind: 'progress',
          itemId: item.Id,
          mediaSourceId: source.id,
          positionTicks: Math.floor(v.currentTime * 10_000_000),
          isPaused: v.paused,
          playMethod,
          playSessionId,
        })
        .catch(() => {});
    }, 15_000);

    return () => {
      window.clearInterval(timer);
      const posSec = mpvBackend ? currentTimeRef.current : (videoRef.current?.currentTime || 0);
      api
        .reportProgress({
          kind: 'stop',
          itemId: item.Id,
          mediaSourceId: source.id,
          positionTicks: Math.floor(posSec * 10_000_000),
          playMethod,
          playSessionId,
        })
        .catch(() => {});
    };
  }, [item.Id, source, mode, playSessionId, mpvBackend]);

  // Stats tick
  useEffect(() => {
    if (!showStats) return;
    const id = window.setInterval(() => setDiagTick((t) => t + 1), 1000);
    return () => window.clearInterval(id);
  }, [showStats]);

  // Fullscreen listener + mobile landscape orientation unlock
  useEffect(() => {
    const handler = () => {
      const full = Boolean(document.fullscreenElement);
      setIsFullscreen(full);
      if (!full) {
        try {
          (screen.orientation as { unlock?: () => void } | undefined)?.unlock?.();
        } catch {
          // ignore unsupported orientation API
        }
      }
    };
    document.addEventListener('fullscreenchange', handler);
    return () => {
      document.removeEventListener('fullscreenchange', handler);
      try {
        (screen.orientation as { unlock?: () => void } | undefined)?.unlock?.();
      } catch {
        // ignore
      }
    };
  }, []);

  // Next episode auto countdown
  useEffect(() => {
    if (nextCountdown === null) return;
    if (nextCountdown <= 0 && nextEpisode && onSelectEpisode) {
      setNextCountdown(null);
      onSelectEpisode(nextEpisode);
      return;
    }
    const timer = window.setTimeout(() => {
      setNextCountdown((c) => (c !== null ? c - 1 : null));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [nextCountdown, nextEpisode, onSelectEpisode]);

  // Make document root/body transparent while native libmpv renders underneath the WebView
  useEffect(() => {
    if (!mpvBackend) return;
    document.documentElement.classList.add('vc-mpv-active');
    return () => {
      document.documentElement.classList.remove('vc-mpv-active');
    };
  }, [mpvBackend]);

  // Poll libmpv telemetry when running inside Tauri native shell
  useEffect(() => {
    if (!mpvBackend) return;
    let active = true;
    const timer = window.setInterval(async () => {
      try {
        const stats = await mpvBackend.getStats();
        if (!active || !stats) return;
        setMpvStats(stats);
        if (Number.isFinite(stats.position_sec)) setCurrentTime(stats.position_sec);
        const hasMedia = (Number.isFinite(stats.duration_sec) && stats.duration_sec > 0) || stats.width > 0;
        if (hasMedia) {
          if (!mpvOpenedRef.current) {
            mpvOpenedRef.current = true;
            setMpvMediaReadySeq((n) => n + 1);
          }
          if (Number.isFinite(stats.duration_sec) && stats.duration_sec > 0) {
            setDuration(stats.duration_sec);
          }
          setBuffering(false);
        } else if (
          stats.idle_active &&
          !mpvOpenedRef.current &&
          mpvLoadAtRef.current > 0 &&
          Date.now() - mpvLoadAtRef.current > 1500
        ) {
          mpvLoadAtRef.current = 0;
          setBuffering(false);
          setPlaying(false);
          const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
          setVideoError(
            offline
              ? '当前无网络连接，视频无法加载'
              : '视频流打开失败，请检查网络连接或切换其他片源版本'
          );
          if (offline) {
            setVideoErrorDetail('请先连接 Wi-Fi 或手机热点后再试');
          } else {
            void getMpvLastError().then((lastErr) => {
              const detail =
                lastErr || 'libmpv 未能打开当前直链地址（可能超时、鉴权失效或网络不可达）';
              setVideoErrorDetail(detail);
              logClientEvent('error', 'player', `mpv stream open failed: ${detail}`);
            });
          }
          return;
        }
        setPlaying(!stats.paused && !stats.eof_reached && hasMedia);
        if (stats.eof_reached && !eofTriggeredRef.current && stats.duration_sec > 1) {
          eofTriggeredRef.current = true;
          endSpeedBoost();
          if (nextEpisode && onSelectEpisode) {
            setNextCountdown(5);
          }
        } else if (!stats.eof_reached && eofTriggeredRef.current) {
          eofTriggeredRef.current = false;
        }
      } catch {
        // ignore transient IPC polling errors
      }
    }, 250);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [mpvBackend, nextEpisode, onSelectEpisode]);

  // Sync audio & embedded subtitle tracks directly to libmpv without restarting playback
  useEffect(() => {
    if (!mpvBackend || !source || mode !== 'direct') return;
    if (selectedAudioIdx === undefined) return;
    const audioPos = source.audioStreams.findIndex((a) => a.index === selectedAudioIdx);
    if (audioPos >= 0) {
      void mpvBackend.setTrack('audio', audioPos + 1);
    }
  }, [mpvBackend, source, mode, selectedAudioIdx, mpvMediaReadySeq]);

  useEffect(() => {
    if (!mpvBackend || !source || mode !== 'direct') return;
    if (!useMpvNativeSub || !activeSubtitleStream) {
      void mpvBackend.setTrack('sub', null);
      return;
    }
    const embeddedSubs = source.subtitleStreams.filter((s) => !s.isExternal);
    const mpvSid = embeddedSubs.findIndex((s) => s.index === activeSubtitleStream.index) + 1;
    logClientEvent(
      'info',
      'subtitle',
      `mpv native sub select sid=${mpvSid} embyIdx=${activeSubtitleStream.index} codec=${activeSubtitleStream.codec}`
    );
    void mpvBackend.setTrack('sub', mpvSid > 0 ? mpvSid : null);
  }, [mpvBackend, source, mode, useMpvNativeSub, activeSubtitleStream, mpvMediaReadySeq]);

  // Sync subtitle delay & style to libmpv in native mode
  useEffect(() => {
    if (!mpvBackend) return;
    void mpvBackend.setSubDelay(subOffsetSec);
  }, [mpvBackend, subOffsetSec, mpvMediaReadySeq]);

  useEffect(() => {
    if (!mpvBackend) return;
    const scaleMap: Record<'sm' | 'md' | 'lg' | 'xl', number> = {
      sm: 0.75,
      md: 1.0,
      lg: 1.25,
      xl: 1.55,
    };
    const posMap: Record<'low' | 'mid' | 'high', number> = {
      low: 98,
      mid: 90,
      high: 82,
    };
    void mpvBackend.setSubStyle(scaleMap[subSize], posMap[subBottom], subBg);
  }, [mpvBackend, subSize, subBottom, subBg, mpvMediaReadySeq]);

  const togglePlay = useCallback(() => {
    if (mpvBackend) {
      const nextPaused = playing;
      void mpvBackend.setPaused(nextPaused);
      setPlaying(!nextPaused);
      bumpHudActivity();
      return;
    }
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
    bumpHudActivity();
  }, [mpvBackend, playing, bumpHudActivity]);

  // Auto-skip intro & trigger credits next-episode using Emby chapter markers
  useEffect(() => {
    if (item.Type !== 'Episode' || !markers || videoError || loadingInfo || !playing) return;

    const introStart = markers.introStartSec;
    const introEnd = markers.introEndSec;
    if (
      introStart !== undefined &&
      introEnd !== undefined &&
      preferences.skipIntroMode === 'auto' &&
      !introAutoSkippedRef.current
    ) {
      const inIntro = currentTime >= introStart - 0.3 && currentTime < introEnd - 1.5;
      if (inIntro && (mpvBackend || videoRef.current)) {
        introAutoSkippedRef.current = true;
        const fromSec = currentTime;
        if (mpvBackend) {
          void mpvBackend.seek(introEnd, true);
        } else if (videoRef.current) {
          videoRef.current.currentTime = introEnd;
        }
        setCurrentTime(introEnd);
        setDanmuSeekSeq((n) => n + 1);
        setIntroUndoToast({ fromSec, toSec: introEnd });
        if (introUndoTimerRef.current) window.clearTimeout(introUndoTimerRef.current);
        introUndoTimerRef.current = window.setTimeout(() => {
          setIntroUndoToast(null);
          introUndoTimerRef.current = null;
        }, 4500);
        return;
      }
    }

    const creditsStart = markers.creditsStartSec;
    if (
      creditsStart !== undefined &&
      nextEpisode &&
      onSelectEpisode &&
      preferences.skipCreditsMode !== 'off' &&
      !creditsTriggeredRef.current &&
      currentTime >= creditsStart
    ) {
      creditsTriggeredRef.current = true;
      if (preferences.skipCreditsMode === 'auto') {
        setNextCountdown(5);
      } else if (preferences.skipCreditsMode === 'prompt') {
        setCreditsPromptVisible(true);
      }
    }
  }, [
    currentTime,
    playing,
    item.Type,
    markers,
    videoError,
    loadingInfo,
    preferences.skipIntroMode,
    preferences.skipCreditsMode,
    nextEpisode,
    onSelectEpisode,
  ]);

  const markManualSeekInIntro = useCallback((targetSec: number) => {
    const m = markersRef.current;
    if (
      m?.introStartSec !== undefined &&
      m?.introEndSec !== undefined &&
      targetSec >= m.introStartSec - 0.3 &&
      targetSec < m.introEndSec - 1.5
    ) {
      introAutoSkippedRef.current = true;
    }
  }, []);

  const seekAbsolute = useCallback(
    (targetSec: number) => {
      const maxDur = durationRef.current || videoRef.current?.duration || 0;
      const clamped = Math.max(0, maxDur > 0 ? Math.min(maxDur, targetSec) : targetSec);
      markManualSeekInIntro(clamped);
      if (mpvBackend) {
        void mpvBackend.seek(clamped, true);
        setDanmuSeekSeq((n) => n + 1);
      } else if (videoRef.current) {
        videoRef.current.currentTime = clamped;
      }
      currentTimeRef.current = clamped;
      setCurrentTime(clamped);
    },
    [mpvBackend, markManualSeekInIntro]
  );

  const seekBy = useCallback(
    (delta: number) => {
      const baseSec = mpvBackend ? currentTimeRef.current : (videoRef.current?.currentTime || 0);
      const maxDur = durationRef.current || videoRef.current?.duration || 0;
      const target = Math.max(0, maxDur > 0 ? Math.min(maxDur, baseSec + delta) : baseSec + delta);
      markManualSeekInIntro(target);
      if (mpvBackend) {
        void mpvBackend.seek(delta, false);
        setDanmuSeekSeq((n) => n + 1);
      } else if (videoRef.current) {
        videoRef.current.currentTime = target;
      }
      currentTimeRef.current = target;
      setCurrentTime(target);
      bumpHudActivity();
    },
    [mpvBackend, bumpHudActivity, markManualSeekInIntro]
  );

  const applyVolume = useCallback(
    (nextVol: number, persist: boolean) => {
      const clamped = Math.max(0, Math.min(1, nextVol));
      setVolume(clamped);
      volumeRef.current = clamped;
      if (mpvBackend) {
        void mpvBackend.setVolume(clamped);
      }
      const v = videoRef.current;
      if (v) {
        v.volume = clamped;
        if (clamped > 0 && v.muted) v.muted = false;
      }
      if (persist) savePlayerVolume(clamped);
    },
    [mpvBackend]
  );

  const applyBrightness = useCallback(
    (nextBright: number, persist: boolean) => {
      const clamped = Math.max(0.2, Math.min(1, nextBright));
      setBrightness(clamped);
      brightnessRef.current = clamped;
      if (mpvBackend) {
        void mpvBackend.setBrightness(clamped);
      }
      if (persist) savePlayerBrightness(clamped);
    },
    [mpvBackend]
  );

  const endSpeedBoost = useCallback(() => {
    if (!isSpeedBoostingRef.current) return;
    isSpeedBoostingRef.current = false;
    currentBoostRateRef.current = null;
    setSpeedBoostRate(null);
    if (mpvBackend) {
      void mpvBackend.setSpeed(playbackRateRef.current);
    }
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRateRef.current;
    }
    clearOsd();
  }, [mpvBackend, clearOsd]);

  const switchModePreserveTime = (nextMode: PlayerMode, burnSub: number | null = null) => {
    const curSec = mpvBackend ? currentTimeRef.current : (videoRef.current?.currentTime || 0);
    if (Number.isFinite(curSec) && curSec > 1) {
      seekOnReadyRef.current = curSec;
    }
    setBurnSubIdx(burnSub);
    setMode(nextMode);
    setDrawer('none');
  };

  const switchMediaSource = (nextSrc: MediaSource) => {
    const curSec = mpvBackend ? currentTimeRef.current : (videoRef.current?.currentTime || 0);
    if (Number.isFinite(curSec) && curSec > 1) {
      seekOnReadyRef.current = curSec;
    }
    setSource(nextSrc);
    const prefAudio = pickPreferredAudio(
      nextSrc.audioStreams,
      nextSrc.defaultAudioStreamIndex,
      preferences.defaultAudioLang
    );
    setSelectedAudioIdx(
      pickCompatibleAudioForRemux(
        nextSrc.audioStreams,
        prefAudio,
        preferences.defaultAudioLang
      )
    );
    setSelectedSubIdx(
      pickPreferredSubtitle(
        nextSrc.subtitleStreams,
        preferences.defaultSubtitleLang,
        nextSrc.defaultSubtitleStreamIndex,
        Boolean(mpvBackend)
      )
    );
    setBurnSubIdx(null);
    setPreferredSourceType(nextSrc.isStrm ? 'strm' : 'local');
    setDrawer('none');
  };

  const handleLoadDanmuEpisode = async (
    animeTitle: string,
    animeId: number,
    episodeId: number,
    episodeTitle: string
  ) => {
    setDanmuLoading(true);
    setDanmuError(null);
    setDanmuEnabled(true);
    setSelectedDanmuAnimeId(animeId);
    setDanmuMatchInfo({ animeTitle, episodeTitle, episodeId });
    try {
      const data = await api.getDanmuComments(episodeId, preferences.danmuConvertToSimplified);
      setDanmuComments(data.comments || []);
    } catch (err) {
      setDanmuError(err instanceof Error ? err.message : '弹幕拉取失败');
    } finally {
      setDanmuLoading(false);
    }
  };

  const handleSearchDanmu = async (e: FormEvent) => {
    e.preventDefault();
    if (!danmuKeyword.trim()) return;
    setDanmuLoading(true);
    setDanmuError(null);
    try {
      const res = await api.searchDanmu(danmuKeyword.trim());
      setDanmuAnimes(res.animes || []);
      if (res.animes?.length > 0) {
        setSelectedDanmuAnimeId(res.animes[0].animeId);
      } else {
        setSelectedDanmuAnimeId(0);
      }
    } catch (err) {
      setDanmuError(err instanceof Error ? err.message : '弹幕搜索失败');
    } finally {
      setDanmuLoading(false);
    }
  };

  const updateDanmuDisplay = (patch: Partial<DanmuDisplaySettings>) => {
    const next = { ...danmuDisplay, ...patch };
    saveDanmuDisplaySettings(next);
    onDanmuDisplayChange(next);
  };

  const updateDanmuPrefQuick = useCallback(
    async (patch: Partial<UserPreferences>) => {
      const optimistic = { ...preferences, ...patch };
      onPreferencesUpdated(optimistic);
      try {
        const res = await api.updatePreferences(patch);
        onPreferencesUpdated(res.preferences);
      } catch {
        // keep optimistic update in UI
      }
      if (
        patch.danmuConvertToSimplified !== undefined &&
        danmuMatchInfo?.episodeId &&
        danmuSourceAvailable
      ) {
        setDanmuLoading(true);
        try {
          const data = await api.getDanmuComments(
            danmuMatchInfo.episodeId,
            patch.danmuConvertToSimplified
          );
          setDanmuComments(data.comments || []);
        } catch {
          // ignore
        } finally {
          setDanmuLoading(false);
        }
      }
    },
    [preferences, onPreferencesUpdated, danmuMatchInfo?.episodeId, danmuSourceAvailable]
  );

  const selectPlaybackRate = useCallback(
    (next: number) => {
      setPlaybackRate(next);
      playbackRateRef.current = next;
      savePlaybackRate(next);
      if (mpvBackend && !isSpeedBoostingRef.current) {
        void mpvBackend.setSpeed(next);
      }
      if (videoRef.current && !isSpeedBoostingRef.current) {
        videoRef.current.playbackRate = next;
      }
      setDrawer('none');
      bumpHudActivity();
      flashOsd({ kind: 'tap', label: `倍速 ${next}x`, subLabel: '已记忆', icon: 'speed' }, 1200);
      updateDanmuPrefQuick({ defaultPlaybackRate: next });
    },
    [mpvBackend, bumpHudActivity, flashOsd, updateDanmuPrefQuick]
  );

  const toggleFullscreen = useCallback(() => {
    const el = containerRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> }) | null;
    const vid = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    const doc = document as Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => Promise<void> };
    if (!el) return;
    if (!document.fullscreenElement && !doc.webkitFullscreenElement) {
      const lockLandscape = () => {
        if (window.innerWidth < 900) {
          try {
            (screen.orientation as { lock?: (o: string) => Promise<void> } | undefined)
              ?.lock?.('landscape')
              ?.catch?.(() => {});
          } catch {
            // ignore unsupported orientation lock
          }
        }
      };
      if (el.requestFullscreen) {
        el.requestFullscreen().then(lockLandscape).catch(() => {});
      } else if (el.webkitRequestFullscreen) {
        el.webkitRequestFullscreen().then(lockLandscape).catch(() => {});
      } else if (vid?.webkitEnterFullscreen) {
        vid.webkitEnterFullscreen();
      }
    } else if (document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    } else if (doc.webkitExitFullscreen) {
      doc.webkitExitFullscreen().catch(() => {});
    }
    bumpHudActivity();
  }, [bumpHudActivity]);

  // Unified pointer gesture handlers (tap, double-tap, horizontal seek, left brightness, right volume, long-press 2x)
  const handleGesturePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (videoError) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // Leave screen edges free for mobile OS edge-swipe back gestures
    if (e.pointerType !== 'mouse' && (e.clientX < 24 || e.clientX > window.innerWidth - 24)) return;
    if (gestureRef.current) return;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if browser refuses capture
    }

    const curSec = mpvBackend ? currentTimeRef.current : (videoRef.current?.currentTime || 0);
    gestureRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      startTime: Date.now(),
      mode: 'pending',
      initialVideoTime: curSec,
      pendingSeekTime: curSec,
      initialVolume: volumeRef.current,
      initialBrightness: brightnessRef.current,
    };

    if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
    if (drawer === 'none' && playing) {
      longPressTimerRef.current = window.setTimeout(() => {
        const g = gestureRef.current;
        if (!g || g.mode !== 'pending') return;
        const isCurrentlyPlaying = mpvBackend ? playingRef.current : Boolean(videoRef.current && !videoRef.current.paused);
        if (!isCurrentlyPlaying) return;
        g.mode = 'speed_boost';
        g.boostStartX = g.lastX;
        const boost = playbackRateRef.current >= 2 ? 3 : 2;
        g.boostBaseRate = boost;
        isSpeedBoostingRef.current = true;
        currentBoostRateRef.current = boost;
        setSpeedBoostRate(boost);
        if (mpvBackend) {
          void mpvBackend.setSpeed(boost);
        } else if (videoRef.current) {
          videoRef.current.playbackRate = boost;
        }
      }, 450);
    }
  };

  const handleGesturePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;

    g.lastX = e.clientX;
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    if (g.mode === 'speed_boost') {
      const anchorX = g.boostStartX ?? g.startX;
      const dragX = e.clientX - anchorX;
      const stepDelta = Math.trunc(dragX / 48);
      const baseRate = g.boostBaseRate ?? 2;
      const baseIdx = BOOST_SPEED_STEPS.indexOf(baseRate as (typeof BOOST_SPEED_STEPS)[number]);
      const safeBaseIdx = baseIdx >= 0 ? baseIdx : BOOST_SPEED_STEPS.indexOf(2);
      const nextIdx = Math.max(0, Math.min(BOOST_SPEED_STEPS.length - 1, safeBaseIdx + stepDelta));
      const nextRate = BOOST_SPEED_STEPS[nextIdx];
      if (nextRate !== currentBoostRateRef.current) {
        currentBoostRateRef.current = nextRate;
        setSpeedBoostRate(nextRate);
        if (mpvBackend) {
          void mpvBackend.setSpeed(nextRate);
        } else if (videoRef.current) {
          videoRef.current.playbackRate = nextRate;
        }
      }
      return;
    }

    if (g.mode === 'pending') {
      if (drawer !== 'none') return;
      if (absX < 18 && absY < 18) return;

      if (longPressTimerRef.current) {
        window.clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }

      if (absX >= absY * 1.15) {
        g.mode = 'seek';
      } else if (absY >= absX * 1.15) {
        const rect = e.currentTarget.getBoundingClientRect();
        const isRightHalf = g.startX >= rect.left + rect.width * 0.5;
        g.mode = isRightHalf ? 'volume' : 'brightness';
      } else {
        return;
      }
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);

    if (g.mode === 'seek') {
      const totalDur = durationRef.current || videoRef.current?.duration || 0;
      const spanSec = Math.min(180, Math.max(90, (totalDur || 1200) * 0.12));
      const deltaSec = (dx / w) * spanSec;
      const target = Math.max(
        0,
        Math.min(totalDur > 0 ? totalDur : g.initialVideoTime + deltaSec, g.initialVideoTime + deltaSec)
      );
      g.pendingSeekTime = target;
      const actualDelta = Math.round(target - g.initialVideoTime);
      const sign = actualDelta >= 0 ? '+' : '';
      flashOsd(
        {
          kind: 'seek',
          label: `${formatSeconds(target)}${totalDur > 0 ? ` / ${formatSeconds(totalDur)}` : ''}`,
          subLabel: `${sign}${actualDelta}s`,
          percent: totalDur > 0 ? (target / totalDur) * 100 : undefined,
          icon: actualDelta >= 0 ? 'seek_fwd' : 'seek_back',
        },
        0
      );
    } else if (g.mode === 'volume') {
      const delta = -dy / (h * 0.55);
      const nextVol = Math.max(0, Math.min(1, g.initialVolume + delta));
      applyVolume(nextVol, false);
      const pct = Math.round(nextVol * 100);
      flashOsd(
        {
          kind: 'volume',
          label: `音量 ${pct}%`,
          percent: pct,
          icon: pct === 0 ? 'mute' : 'volume',
        },
        0
      );
    } else if (g.mode === 'brightness') {
      const delta = -dy / (h * 0.55);
      const nextBright = Math.max(0.2, Math.min(1, g.initialBrightness + delta));
      applyBrightness(nextBright, false);
      const pct = Math.round(nextBright * 100);
      flashOsd(
        {
          kind: 'brightness',
          label: `亮度 ${pct}%`,
          percent: pct,
          icon: 'brightness',
        },
        0
      );
    }
  };

  const finishGesturePointer = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    gestureRef.current = null;

    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    if (g.mode === 'speed_boost') {
      endSpeedBoost();
      return;
    }

    if (g.mode === 'seek') {
      if (!cancelled && (mpvBackend || videoRef.current)) {
        seekAbsolute(g.pendingSeekTime);
      }
      flashOsd(
        {
          kind: 'seek',
          label: formatSeconds(g.pendingSeekTime),
          icon: g.pendingSeekTime >= g.initialVideoTime ? 'seek_fwd' : 'seek_back',
        },
        550
      );
      bumpHudActivity();
      return;
    }

    if (g.mode === 'volume') {
      savePlayerVolume(volumeRef.current);
      flashOsd(
        {
          kind: 'volume',
          label: `音量 ${Math.round(volumeRef.current * 100)}%`,
          percent: Math.round(volumeRef.current * 100),
          icon: volumeRef.current === 0 ? 'mute' : 'volume',
        },
        550
      );
      return;
    }

    if (g.mode === 'brightness') {
      savePlayerBrightness(brightnessRef.current);
      flashOsd(
        {
          kind: 'brightness',
          label: `亮度 ${Math.round(brightnessRef.current * 100)}%`,
          percent: Math.round(brightnessRef.current * 100),
          icon: 'brightness',
        },
        550
      );
      return;
    }

    if (cancelled) return;

    // Closing drawer on tap happens immediately without double-tap delay
    if (drawer !== 'none') {
      setDrawer('none');
      setShowHud(true);
      bumpHudActivity();
      lastTapRef.current = null;
      return;
    }

    // Single vs Double tap detection
    const now = Date.now();
    const prev = lastTapRef.current;
    const isDoubleTap =
      prev !== null &&
      now - prev.time < 260 &&
      Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 60;

    if (isDoubleTap) {
      if (tapTimerRef.current) {
        window.clearTimeout(tapTimerRef.current);
        tapTimerRef.current = null;
      }
      lastTapRef.current = null;
      const rect = e.currentTarget.getBoundingClientRect();
      const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
      if (relX < 0.3) {
        seekBy(-15);
        flashOsd({ kind: 'tap', label: '« 后退 15 秒', icon: 'seek_back' }, 900);
      } else if (relX > 0.7) {
        seekBy(15);
        flashOsd({ kind: 'tap', label: '快进 15 秒 »', icon: 'seek_fwd' }, 900);
      } else {
        const wasPaused = videoRef.current?.paused ?? !playing;
        togglePlay();
        flashOsd(
          {
            kind: 'tap',
            label: wasPaused ? '继续播放' : '已暂停',
            icon: wasPaused ? 'play' : 'pause',
          },
          900
        );
      }
      return;
    }

    lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };
    lastTouchAtRef.current = now;
    if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
    tapTimerRef.current = window.setTimeout(() => {
      tapTimerRef.current = null;
      setShowHud((v) => !v);
      bumpHudActivity();
    }, 220);
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea' || target?.isContentEditable) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        const wasPaused = videoRef.current?.paused ?? !playing;
        togglePlay();
        setShowHud(true);
        flashOsd(
          {
            kind: 'tap',
            label: wasPaused ? '继续播放' : '已暂停',
            icon: wasPaused ? 'play' : 'pause',
          },
          800
        );
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seekBy(-10);
        flashOsd({ kind: 'tap', label: '« 后退 10 秒', icon: 'seek_back' }, 800);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        seekBy(10);
        flashOsd({ kind: 'tap', label: '快进 10 秒 »', icon: 'seek_fwd' }, 800);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const nextVol = Math.min(1, Number((volumeRef.current + 0.1).toFixed(2)));
        applyVolume(nextVol, true);
        const pct = Math.round(nextVol * 100);
        flashOsd({ kind: 'volume', label: `音量 ${pct}%`, percent: pct, icon: 'volume' }, 900);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        const nextVol = Math.max(0, Number((volumeRef.current - 0.1).toFixed(2)));
        applyVolume(nextVol, true);
        const pct = Math.round(nextVol * 100);
        flashOsd(
          { kind: 'volume', label: `音量 ${pct}%`, percent: pct, icon: pct === 0 ? 'mute' : 'volume' },
          900
        );
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (drawer !== 'none') {
          setDrawer('none');
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [playing, drawer, togglePlay, seekBy, applyVolume, toggleFullscreen, onClose, flashOsd]);

  const availableDrawers = useMemo<DrawerKind[]>(() => {
    const list: DrawerKind[] = ['mode'];
    if (mediaSources.length > 1) list.push('version');
    list.push('danmu', 'subtitles');
    if (source && source.audioStreams.length > 1) list.push('audio');
    list.push('speed');
    if (episodes.length > 1) list.push('episodes');
    return list;
  }, [mediaSources.length, source, episodes.length]);

  const manualSkipIntroVisible = Boolean(
    item.Type === 'Episode' &&
      !videoError &&
      !introUndoToast &&
      markers?.introStartSec !== undefined &&
      markers?.introEndSec !== undefined &&
      currentTime >= markers.introStartSec - 0.3 &&
      currentTime < markers.introEndSec - 1.5 &&
      !introPromptDismissed &&
      preferences.skipIntroMode !== 'off' &&
      (preferences.skipIntroMode === 'prompt' || introAutoSkippedRef.current)
  );

  // Focus first control when opening a drawer in gamepad mode
  useEffect(() => {
    if (inputMode !== 'gamepad') return;
    if (drawer !== 'none') {
      const t = window.setTimeout(() => focusFirstInScope(), 40);
      return () => window.clearTimeout(t);
    }
  }, [drawer, inputMode]);

  // Smooth analog sticks in pure playback: Left Stick shuttle seek, Right Stick software brightness
  useEffect(() => {
    if (drawer !== 'none' || videoError) return;
    let raf = 0;
    let lastTs = performance.now();

    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      const axes = getAxesState();

      if (axes.connected && !showHud) {
        // Right Stick vertical -> software brightness (20%–100%)
        if (Math.abs(axes.ry) > 0.25) {
          const next = Math.max(0.2, Math.min(1, brightnessRef.current - axes.ry * dt * 0.65));
          applyBrightness(next, false);
          const pct = Math.round(next * 100);
          flashOsd({ kind: 'brightness', label: `亮度 ${pct}%`, percent: pct, icon: 'brightness' }, 600);
        }

        // Left Stick horizontal -> smooth shuttle seek preview, commit on release
        if (Math.abs(axes.lx) > 0.28) {
          const maxDur = durationRef.current || videoRef.current?.duration || 0;
          const baseSec = mpvBackend ? currentTimeRef.current : (videoRef.current?.currentTime || 0);
          if ((mpvBackend || videoRef.current) && maxDur > 0) {
            if (!stickShuttleRef.current?.active) {
              stickShuttleRef.current = { active: true, targetSec: baseSec };
            }
            const speedSecPerSec = 12 + Math.pow(Math.abs(axes.lx), 2) * 95;
            const nextSec = Math.max(
              0,
              Math.min(maxDur, stickShuttleRef.current.targetSec + Math.sign(axes.lx) * speedSecPerSec * dt)
            );
            stickShuttleRef.current.targetSec = nextSec;
            const pct = Math.round((nextSec / maxDur) * 100);
            flashOsd(
              {
                kind: 'seek',
                label: formatSeconds(nextSec),
                subLabel: `总长 ${formatSeconds(maxDur)} · 松手跳转`,
                percent: pct,
                icon: axes.lx > 0 ? 'seek_fwd' : 'seek_back',
              },
              500
            );
          }
        } else if (stickShuttleRef.current?.active) {
          const target = stickShuttleRef.current.targetSec;
          stickShuttleRef.current = null;
          seekAbsolute(target);
          flashOsd({ kind: 'tap', label: `已跳转 ${formatSeconds(target)}`, icon: 'seek_fwd' }, 700);
        }
      }

      raf = window.requestAnimationFrame(loop);
    };

    raf = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(raf);
  }, [drawer, showHud, videoError, mpvBackend, applyBrightness, flashOsd, seekAbsolute]);

  // Gamepad controls for PlayerOverlay (SteamOS / Steam Deck blind-op)
  useGamepadHandler((e) => {
    const { button, phase, wasLong } = e;

    const cycleSpeed = (dir: -1 | 1) => {
      const idx = (PLAYBACK_SPEED_OPTIONS as readonly number[]).indexOf(playbackRateRef.current);
      const cur = idx === -1 ? (PLAYBACK_SPEED_OPTIONS as readonly number[]).indexOf(1) : idx;
      const nextIdx = Math.max(0, Math.min(PLAYBACK_SPEED_OPTIONS.length - 1, cur + dir));
      const next = PLAYBACK_SPEED_OPTIONS[nextIdx];
      if (next !== playbackRateRef.current) {
        selectPlaybackRate(next);
      } else {
        flashOsd({ kind: 'tap', label: `倍速 ${next}x`, icon: 'speed' }, 700);
      }
    };

    const runSmartYAction = () => {
      if (introUndoToast) {
        const backSec = introUndoToast.fromSec;
        introAutoSkippedRef.current = true;
        if (introUndoTimerRef.current) {
          window.clearTimeout(introUndoTimerRef.current);
          introUndoTimerRef.current = null;
        }
        setIntroUndoToast(null);
        setIntroPromptDismissed(false);
        seekAbsolute(backSec);
        flashOsd({ kind: 'tap', label: '已撤销跳过片头', icon: 'seek_back' }, 900);
        return;
      }
      if (manualSkipIntroVisible && markers?.introEndSec !== undefined) {
        const target = markers.introEndSec;
        introAutoSkippedRef.current = true;
        seekAbsolute(target);
        flashOsd({ kind: 'tap', label: `已跳过片头 · ${formatSeconds(target)}`, icon: 'seek_fwd' }, 900);
        return;
      }
      if ((nextCountdown !== null || creditsPromptVisible) && nextEpisode && onSelectEpisode) {
        setNextCountdown(null);
        setCreditsPromptVisible(false);
        onSelectEpisode(nextEpisode);
        return;
      }
      if (episodes.length > 1) {
        setDrawer('episodes');
      } else {
        setDrawer('subtitles');
      }
    };

    // 1. Drawer open -> strict Focus Trap + LB/RB cycle drawers
    if (drawer !== 'none') {
      if (phase === 'press' || phase === 'repeat') {
        if (button === 'UP') {
          moveFocusSpatial('up');
          return true;
        }
        if (button === 'DOWN') {
          moveFocusSpatial('down');
          return true;
        }
        if (button === 'LEFT') {
          if (!adjustFocusedRange(-1)) moveFocusSpatial('left');
          return true;
        }
        if (button === 'RIGHT') {
          if (!adjustFocusedRange(1)) moveFocusSpatial('right');
          return true;
        }
        if (button === 'LB' || button === 'RB') {
          const curIdx = availableDrawers.indexOf(drawer);
          const dir = button === 'RB' ? 1 : -1;
          const nextIdx = (curIdx + dir + availableDrawers.length) % availableDrawers.length;
          setDrawer(availableDrawers[nextIdx]);
          return true;
        }
      }
      if (phase === 'release' && !wasLong) {
        if (button === 'A') {
          activateFocusedElement();
          return true;
        }
        if (button === 'B') {
          setDrawer('none');
          return true;
        }
      }
      return true;
    }

    // 2. Error dialog open
    if (videoError) {
      if (phase === 'press' || phase === 'repeat') {
        if (button === 'UP' || button === 'LEFT') moveFocusSpatial('up');
        if (button === 'DOWN' || button === 'RIGHT') moveFocusSpatial('down');
        return true;
      }
      if (phase === 'release' && !wasLong) {
        if (button === 'A') activateFocusedElement();
        if (button === 'B') onClose();
        return true;
      }
      return true;
    }

    // 3. Long presses (work in both pure playback and HUD visible)
    if (phase === 'long') {
      if (button === 'B') {
        onClose();
        return true;
      }
      if (button === 'RT') {
        const boost = playbackRateRef.current >= 2 ? 3 : 2;
        isSpeedBoostingRef.current = true;
        currentBoostRateRef.current = boost;
        setSpeedBoostRate(boost);
        if (mpvBackend) {
          void mpvBackend.setSpeed(boost);
        } else if (videoRef.current) {
          videoRef.current.playbackRate = boost;
        }
        flashOsd({ kind: 'speed_boost', label: `${boost}x 临时加速`, subLabel: '松开 RT 恢复', icon: 'speed' }, 0);
        return true;
      }
      if (button === 'LT') {
        selectPlaybackRate(1);
        return true;
      }
      if (button === 'X') {
        setDrawer('danmu');
        return true;
      }
      if (button === 'Y') {
        setDrawer('subtitles');
        return true;
      }
      if (button === 'VIEW') {
        setShowStats((s) => !s);
        return true;
      }
      return true;
    }

    // 4. HUD visible (no drawer): D-Pad navigates HUD controls, B hides HUD
    if (showHud) {
      if (phase === 'press' || phase === 'repeat') {
        if (button === 'UP') {
          moveFocusSpatial('up');
          bumpHudActivity();
          return true;
        }
        if (button === 'DOWN') {
          moveFocusSpatial('down');
          bumpHudActivity();
          return true;
        }
        if (button === 'LEFT') {
          if (!adjustFocusedRange(-1)) moveFocusSpatial('left');
          bumpHudActivity();
          return true;
        }
        if (button === 'RIGHT') {
          if (!adjustFocusedRange(1)) moveFocusSpatial('right');
          bumpHudActivity();
          return true;
        }
        if (button === 'LB') {
          seekBy(-30);
          flashOsd({ kind: 'tap', label: '« 后退 30 秒', icon: 'seek_back' }, 800);
          return true;
        }
        if (button === 'RB') {
          seekBy(30);
          flashOsd({ kind: 'tap', label: '快进 30 秒 »', icon: 'seek_fwd' }, 800);
          return true;
        }
      }
      if (phase === 'release') {
        if (button === 'RT' && isSpeedBoostingRef.current) {
          endSpeedBoost();
          return true;
        }
        if (wasLong) return true;
        if (button === 'A') {
          activateFocusedElement();
          bumpHudActivity();
          return true;
        }
        if (button === 'B') {
          setShowHud(false);
          return true;
        }
        if (button === 'MENU') {
          setShowHud(false);
          return true;
        }
        if (button === 'X') {
          setDanmuEnabled((v) => {
            const next = !v;
            flashOsd({ kind: 'tap', label: next ? '弹幕已开启' : '弹幕已关闭', icon: 'play' }, 800);
            return next;
          });
          return true;
        }
        if (button === 'Y') {
          runSmartYAction();
          return true;
        }
        if (button === 'VIEW') {
          setDrawer(source && source.audioStreams.length > 1 ? 'audio' : 'subtitles');
          return true;
        }
        if (button === 'RT') {
          cycleSpeed(1);
          return true;
        }
        if (button === 'LT') {
          cycleSpeed(-1);
          return true;
        }
        if (button === 'L3') {
          const cur = volumeRef.current;
          if (cur > 0) {
            mutedPrevVolRef.current = cur;
            applyVolume(0, false);
            flashOsd({ kind: 'volume', label: '已静音', percent: 0, icon: 'mute' }, 900);
          } else {
            const restore = mutedPrevVolRef.current || 1;
            applyVolume(restore, false);
            const pct = Math.round(restore * 100);
            flashOsd({ kind: 'volume', label: `音量 ${pct}%`, percent: pct, icon: 'volume' }, 900);
          }
          return true;
        }
        if (button === 'R3') {
          setShowStats((s) => !s);
          return true;
        }
      }
      return true;
    }

    // 5. Pure playback mode (HUD hidden, no drawer)
    if (phase === 'press' || phase === 'repeat') {
      if (button === 'LEFT') {
        seekBy(-10);
        flashOsd({ kind: 'tap', label: '« 后退 10 秒', icon: 'seek_back' }, 800);
        return true;
      }
      if (button === 'RIGHT') {
        seekBy(10);
        flashOsd({ kind: 'tap', label: '快进 10 秒 »', icon: 'seek_fwd' }, 800);
        return true;
      }
      if (button === 'UP') {
        const nextVol = Math.min(1, Number((volumeRef.current + 0.05).toFixed(2)));
        applyVolume(nextVol, true);
        const pct = Math.round(nextVol * 100);
        flashOsd({ kind: 'volume', label: `音量 ${pct}%`, percent: pct, icon: 'volume' }, 900);
        return true;
      }
      if (button === 'DOWN') {
        const nextVol = Math.max(0, Number((volumeRef.current - 0.05).toFixed(2)));
        applyVolume(nextVol, true);
        const pct = Math.round(nextVol * 100);
        flashOsd(
          { kind: 'volume', label: `音量 ${pct}%`, percent: pct, icon: pct === 0 ? 'mute' : 'volume' },
          900
        );
        return true;
      }
      if (button === 'LB') {
        seekBy(-30);
        flashOsd({ kind: 'tap', label: '« 后退 30 秒', icon: 'seek_back' }, 800);
        return true;
      }
      if (button === 'RB') {
        seekBy(30);
        flashOsd({ kind: 'tap', label: '快进 30 秒 »', icon: 'seek_fwd' }, 800);
        return true;
      }
    }

    if (phase === 'release') {
      if (button === 'RT' && isSpeedBoostingRef.current) {
        endSpeedBoost();
        return true;
      }
      if (wasLong) return true;

      if (button === 'A') {
        const wasPaused = videoRef.current?.paused ?? !playing;
        togglePlay();
        flashOsd(
          { kind: 'tap', label: wasPaused ? '继续播放' : '已暂停', icon: wasPaused ? 'play' : 'pause' },
          800
        );
        return true;
      }
      if (button === 'B') {
        if (nextCountdown !== null) {
          setNextCountdown(null);
          flashOsd({ kind: 'tap', label: '已取消自动连播', icon: 'pause' }, 900);
          return true;
        }
        if (creditsPromptVisible) {
          setCreditsPromptVisible(false);
          return true;
        }
        const now = Date.now();
        if (now < exitConfirmUntilRef.current) {
          exitConfirmUntilRef.current = 0;
          onClose();
        } else {
          exitConfirmUntilRef.current = now + 2000;
          flashOsd({ kind: 'tap', label: '再按一次 B 退出播放', subLabel: '长按 B 直接退出', icon: 'pause' }, 2000);
        }
        return true;
      }
      if (button === 'RT') {
        cycleSpeed(1);
        return true;
      }
      if (button === 'LT') {
        cycleSpeed(-1);
        return true;
      }
      if (button === 'X') {
        setDanmuEnabled((v) => {
          const next = !v;
          flashOsd({ kind: 'tap', label: next ? '弹幕已开启' : '弹幕已关闭', icon: 'play' }, 800);
          return next;
        });
        return true;
      }
      if (button === 'Y') {
        runSmartYAction();
        return true;
      }
      if (button === 'VIEW') {
        setDrawer(source && source.audioStreams.length > 1 ? 'audio' : 'subtitles');
        return true;
      }
      if (button === 'MENU') {
        setShowHud(true);
        bumpHudActivity();
        window.setTimeout(() => focusFirstInScope(), 50);
        return true;
      }
      if (button === 'L3') {
        const cur = volumeRef.current;
        if (cur > 0) {
          mutedPrevVolRef.current = cur;
          applyVolume(0, false);
          flashOsd({ kind: 'volume', label: '已静音', percent: 0, icon: 'mute' }, 900);
        } else {
          const restore = mutedPrevVolRef.current || 1;
          applyVolume(restore, false);
          const pct = Math.round(restore * 100);
          flashOsd({ kind: 'volume', label: `音量 ${pct}%`, percent: pct, icon: 'volume' }, 900);
        }
        return true;
      }
      if (button === 'R3') {
        setShowStats((s) => !s);
        return true;
      }
    }

    return true;
  });

  const playerHints = useMemo<GamepadHintItem[]>(() => {
    if (drawer !== 'none') {
      return [
        { key: 'A', label: '确认' },
        { key: 'B', label: '关闭' },
        { key: 'LB/RB', label: '切抽屉' },
        { key: '←/→', label: '调数值' },
      ];
    }
    if (showHud) {
      return [
        { key: 'A', label: '点击' },
        { key: 'B', label: '收起' },
        { key: 'LB/RB', label: '±30s' },
        { key: 'X', label: '弹幕' },
        { key: 'Y', label: episodes.length > 1 ? '选集' : '字幕' },
      ];
    }
    return [];
  }, [drawer, showHud, episodes.length]);

  const activeCues = useMemo(
    () => findActiveCues(vttCues, currentTime, subOffsetSec),
    [vttCues, currentTime, subOffsetSec]
  );

  const subFontClass =
    subSize === 'sm'
      ? 'text-sm sm:text-base md:text-lg'
      : subSize === 'md'
        ? 'text-base sm:text-xl md:text-2xl'
        : subSize === 'lg'
          ? 'text-lg sm:text-2xl md:text-3xl'
          : 'text-xl sm:text-3xl md:text-4xl';

  const subBottomClass =
    subBottom === 'low'
      ? 'bottom-5 md:bottom-7'
      : subBottom === 'mid'
        ? 'bottom-14 md:bottom-20'
        : 'bottom-24 md:bottom-32';

  const videoStats = useMemo(() => {
    const v = videoRef.current as (HTMLVideoElement & {
      getVideoPlaybackQuality?: () => { droppedVideoFrames: number; totalVideoFrames: number };
    }) | null;
    if (!v) return null;
    const q = v.getVideoPlaybackQuality?.();
    return {
      width: v.videoWidth,
      height: v.videoHeight,
      dropped: q?.droppedVideoFrames ?? 0,
      total: q?.totalVideoFrames ?? 0,
      bufferedAhead: Math.max(0, bufferedSec - currentTime).toFixed(1),
    };
  }, [diagTick, bufferedSec, currentTime]);

  const titleText =
    item.Type === 'Episode'
      ? `${item.SeriesName || ''} · S${item.ParentIndexNumber ?? 1}E${item.IndexNumber ?? 1} ${item.Name}`
      : item.Name;

  return (
    <div
      ref={containerRef}
      onPointerMove={(e) => {
        if (Date.now() - lastTouchAtRef.current < 600) return;
        if (e.pointerType === 'mouse' && (Math.abs(e.movementX) > 2 || Math.abs(e.movementY) > 2)) {
          setShowHud(true);
          bumpHudActivity();
        }
      }}
      className={`fixed inset-0 z-40 flex h-dvh w-dvw flex-col select-none ${
        mpvBackend ? 'bg-transparent' : 'bg-black'
      }`}
    >
      {/* Video Element (z-0, non-interactive; hidden when native libmpv renders underneath) */}
      {!mpvBackend && (
      <video
        ref={videoRef}
        playsInline
        preload="auto"
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          v.volume = volumeRef.current;
          v.playbackRate = isSpeedBoostingRef.current
            ? (currentBoostRateRef.current ?? (playbackRateRef.current >= 2 ? 3 : 2))
            : playbackRateRef.current;
        }}
        onPlay={(e) => {
          const v = e.currentTarget;
          v.volume = volumeRef.current;
          v.playbackRate = isSpeedBoostingRef.current
            ? (currentBoostRateRef.current ?? (playbackRateRef.current >= 2 ? 3 : 2))
            : playbackRateRef.current;
          setPlaying(true);
          setBuffering(false);
        }}
        onPause={() => {
          endSpeedBoost();
          setPlaying(false);
        }}
        onWaiting={() => setBuffering(true)}
        onPlaying={() => setBuffering(false)}
        onCanPlay={() => setBuffering(false)}
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          setCurrentTime(v.currentTime);
          if (v.duration && Number.isFinite(v.duration)) {
            setDuration(v.duration);
          }
          if (v.buffered.length > 0) {
            setBufferedSec(v.buffered.end(v.buffered.length - 1));
          }
        }}
        onEnded={() => {
          endSpeedBoost();
          setPlaying(false);
          if (nextEpisode && onSelectEpisode) {
            setNextCountdown(5);
          }
        }}
        onError={(e) => {
          const v = e.currentTarget;
          if (!v.currentSrc && !v.getAttribute('src')) return;
          endSpeedBoost();
          setBuffering(false);
          const errMsg = describeMediaError(v.error);
          const srcTag = source ? `${source.isStrm ? 'STRM直链' : 'NAS本地'} · ${source.container?.toUpperCase() || '?'}` : '';
          const codecTag = source?.videoStream ? `${source.videoStream.codec.toUpperCase()}/${source.audioStreams[0]?.codec?.toUpperCase() || '?'}` : '';
          setVideoErrorDetail([errMsg, srcTag, codecTag].filter(Boolean).join(' | '));
          if (mode === 'direct') {
            setVideoError('直链原画播放失败（可能是解码不支持或网络波动）');
          } else {
            setVideoError('兼容模式视频流加载失败，请重试');
          }
        }}
        className="pointer-events-none z-0 h-full w-full bg-black object-contain"
      />
      )}

      {/* Canvas Danmu Overlay (z-10) */}
      <DanmuOverlay
        videoRef={videoRef}
        externalTimeSec={mpvBackend ? currentTime : undefined}
        seekSeq={danmuSeekSeq}
        comments={processedDanmuComments}
        enabled={danmuEnabled && preferences.danmuSourceMode !== 'off'}
        playing={playing}
        playbackRate={speedBoostRate ?? playbackRate}
        offsetSec={danmuOffsetSec}
        style={danmuDisplay}
      />

      {/* Custom Car-Screen Subtitle Overlay (z-[12]) */}
      {activeCues.length > 0 && burnSubIdx === null && (
        <div
          className={`pointer-events-none absolute left-4 right-4 z-[12] flex flex-col items-center text-center transition-all ${subBottomClass}`}
        >
          {activeCues.map((cue, idx) => (
            <div
              key={`${cue.start}-${idx}`}
              className={`max-w-4xl whitespace-pre-line rounded-xl px-4 py-1.5 font-semibold leading-snug text-white ${subFontClass} ${
                subBg
                  ? 'bg-black/70 shadow-lg backdrop-blur-sm'
                  : 'drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)]'
              }`}
              style={{ textShadow: '0 2px 6px rgba(0,0,0,0.95)' }}
            >
              {cue.text}
            </div>
          ))}
        </div>
      )}

      {/* Zero-GPU-Cost Software Brightness Dimming Overlay (z-[14]) */}
      <div
        className="pointer-events-none absolute inset-0 z-[14] bg-black transition-opacity duration-75"
        style={{ opacity: Math.max(0, Math.min(0.8, 1 - brightness)) }}
      />

      {/* Dedicated Full-Screen Touch & Pointer Gesture Layer (z-[15]) */}
      <div
        onPointerDown={handleGesturePointerDown}
        onPointerMove={handleGesturePointerMove}
        onPointerUp={(e) => finishGesturePointer(e, false)}
        onPointerCancel={(e) => finishGesturePointer(e, true)}
        className="absolute inset-0 z-[15] touch-none"
      />

      {/* Long-Press Speed Boost Pill (z-[18]) */}
      {speedBoostRate !== null && (
        <div className="pointer-events-none absolute left-1/2 top-[calc(1rem+env(safe-area-inset-top,0px))] z-[18] -translate-x-1/2">
          <div className="flex flex-col items-center gap-1 rounded-2xl border border-sky-400/50 bg-black/82 px-4 py-2 text-sky-100 shadow-2xl backdrop-blur-md">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold">
              <FastForward className="h-4 w-4 text-sky-400" />
              <span className="font-mono text-sm text-white">{speedBoostRate}x</span>
              <span className="text-sky-200">倍速播放中</span>
            </div>
            <div className="inline-flex items-center gap-1.5 text-[10px] text-slate-300/90">
              <ChevronLeft className={`h-3 w-3 ${speedBoostRate <= BOOST_SPEED_STEPS[0] ? 'opacity-30' : 'text-sky-300'}`} />
              <span>左滑减速 · 右滑加速</span>
              <ChevronRight className={`h-3 w-3 ${speedBoostRate >= BOOST_SPEED_STEPS[BOOST_SPEED_STEPS.length - 1] ? 'opacity-30' : 'text-sky-300'}`} />
            </div>
          </div>
        </div>
      )}

      {/* Gesture OSD Feedback Card (z-[18]) */}
      {gestureOsd && (
        <div className="pointer-events-none absolute inset-0 z-[18] flex items-center justify-center">
          <div className="flex min-w-[168px] flex-col items-center gap-2 rounded-2xl border border-white/15 bg-black/80 px-5 py-3.5 text-white shadow-2xl backdrop-blur-md">
            {gestureOsd.icon === 'seek_back' && <RotateCcw className="h-6 w-6 text-sky-400" />}
            {gestureOsd.icon === 'seek_fwd' && <RotateCw className="h-6 w-6 text-sky-400" />}
            {gestureOsd.icon === 'play' && <Play className="h-6 w-6 fill-sky-400 text-sky-400" />}
            {gestureOsd.icon === 'pause' && <Pause className="h-6 w-6 fill-sky-400 text-sky-400" />}
            {gestureOsd.icon === 'volume' && <Volume2 className="h-6 w-6 text-emerald-400" />}
            {gestureOsd.icon === 'mute' && <VolumeX className="h-6 w-6 text-rose-400" />}
            {gestureOsd.icon === 'brightness' && <Sun className="h-6 w-6 text-amber-300" />}
            {gestureOsd.icon === 'speed' && <FastForward className="h-6 w-6 text-sky-400" />}
            <div className="font-mono text-sm font-bold tracking-tight">{gestureOsd.label}</div>
            {gestureOsd.subLabel && (
              <div className="font-mono text-xs text-sky-300">{gestureOsd.subLabel}</div>
            )}
            {gestureOsd.percent !== undefined && (
              <div className="mt-0.5 h-1.5 w-32 overflow-hidden rounded-full bg-white/20">
                <div
                  className={`h-full rounded-full transition-all duration-75 ${
                    gestureOsd.kind === 'brightness'
                      ? 'bg-amber-300'
                      : gestureOsd.kind === 'volume'
                        ? 'bg-emerald-400'
                        : 'bg-sky-400'
                  }`}
                  style={{ width: `${Math.max(0, Math.min(100, gestureOsd.percent))}%` }}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Buffering Spinner */}
      {(loadingInfo || buffering) && !videoError && (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-3">
          <div className="h-12 w-12 animate-spin rounded-full border-4 border-white/20 border-t-sky-400" />
          <div className="rounded-full bg-black/70 px-4 py-1.5 text-xs font-medium text-slate-200">
            {loadingInfo
              ? '正在读取影片信息...'
              : mode === 'direct'
                ? '正在连接直链高速缓冲...'
                : mode === 'remux'
                  ? '原画音轨转码缓冲中...'
                  : '兼容模式缓冲中...'}
          </div>
        </div>
      )}

      {/* Error Recovery Overlay */}
      {videoError && (
        <div
          data-focus-trap="true"
          onClick={(e) => e.stopPropagation()}
          className="absolute inset-0 z-30 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
        >
          <div className="max-h-[90dvh] w-full max-w-xl overflow-y-auto rounded-3xl border border-rose-500/30 bg-[#111827] p-6 text-center shadow-2xl">
            <AlertCircle className="mx-auto h-12 w-12 text-rose-400" />
            <h3 className="mt-3 text-lg font-bold text-white">播放遇到阻断</h3>
            <p className="mt-2 text-sm text-slate-300">{videoError}</p>
            {videoErrorDetail && (
              <div className="mt-2.5 rounded-xl border border-white/10 bg-black/40 px-3 py-2 font-mono text-[11px] leading-relaxed text-slate-400 break-all">
                {videoErrorDetail}
              </div>
            )}
            <div className="mt-5 flex flex-col gap-2.5">
              {mode === 'direct' && (
                <button
                  type="button"
                  data-autofocus="true"
                  onClick={() => {
                    setErrorLogOpen(false);
                    switchModePreserveTime('1080p8m');
                  }}
                  className="flex h-12 items-center justify-center gap-2 rounded-xl bg-sky-500 font-bold text-slate-950 hover:bg-sky-400"
                >
                  <Cpu className="h-4 w-4" />
                  切换兼容模式播放 (1080P 8M)
                </button>
              )}
              {altSource && (
                <button
                  type="button"
                  onClick={() => {
                    setErrorLogOpen(false);
                    switchMediaSource(altSource);
                  }}
                  className="flex h-11 items-center justify-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/15 text-sm font-medium text-emerald-200 hover:bg-emerald-500/25"
                >
                  <Layers className="h-4 w-4" />
                  切换为 {altSource.isStrm ? 'STRM 直链' : 'NAS 本地'} 版本重试
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setErrorLogOpen(false);
                  switchModePreserveTime(mode, burnSubIdx);
                }}
                className="flex h-11 items-center justify-center rounded-xl border border-white/15 bg-white/5 text-sm font-medium text-white hover:bg-white/10"
              >
                重试当前模式
              </button>
              <button
                type="button"
                onClick={() => {
                  if (errorLogOpen) {
                    setErrorLogOpen(false);
                    return;
                  }
                  setErrorLogOpen(true);
                  void exportFullDiagnosticBundle({
                    itemId: item.Id,
                    itemName: item.Name,
                    mode,
                    isStrm: source?.isStrm,
                    videoError,
                    videoErrorDetail,
                  }).then((b) => {
                    setErrorLogPath(b.savedPath || null);
                    setErrorLogText(b.text.slice(-2400));
                  });
                }}
                className="flex h-11 items-center justify-center rounded-xl border border-sky-400/30 bg-sky-500/10 text-sm font-medium text-sky-200 hover:bg-sky-500/20"
              >
                {errorLogOpen ? '收起运行日志' : '查看并导出运行日志'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="flex h-11 items-center justify-center rounded-xl text-sm text-slate-400 hover:text-white"
              >
                返回详情页
              </button>
            </div>
            {errorLogOpen && (
              <div className="mt-4 rounded-2xl border border-white/10 bg-black/50 p-3 text-left">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-sky-300">
                  <span>运行日志（已自动脱敏）</span>
                  {errorLogPath && <span className="font-mono text-slate-400">{errorLogPath}</span>}
                </div>
                <pre className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap break-all font-mono text-[10px] leading-relaxed text-slate-300">
                  {errorLogText || '正在收集运行日志...'}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Intro Auto-Skip Undo Toast */}
      {introUndoToast && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-[calc(6.25rem+env(safe-area-inset-bottom,0px))] left-3 right-3 z-[25] flex items-center justify-between gap-3 rounded-2xl border border-white/15 bg-[#101827]/95 px-4 py-3 text-xs text-slate-200 shadow-2xl backdrop-blur-xl sm:left-auto sm:right-6 sm:justify-start"
        >
          <span>已跳过片头（至 {formatSeconds(introUndoToast.toSec)}）</span>
          <button
            type="button"
            onClick={() => {
              const backSec = introUndoToast.fromSec;
              introAutoSkippedRef.current = true;
              if (introUndoTimerRef.current) {
                window.clearTimeout(introUndoTimerRef.current);
                introUndoTimerRef.current = null;
              }
              setIntroUndoToast(null);
              setIntroPromptDismissed(false);
              seekAbsolute(backSec);
            }}
            className="h-8 rounded-lg bg-white/15 px-3 font-semibold text-white hover:bg-white/25"
          >
            {inputMode === 'gamepad' && (
              <kbd className="mr-1.5 rounded bg-black/30 px-1 py-0.5 font-mono text-[10px] text-sky-200">
                Y
              </kbd>
            )}
            撤销
          </button>
        </div>
      )}

      {/* Manual Skip Intro Button */}
      {item.Type === 'Episode' &&
        !videoError &&
        !introUndoToast &&
        markers?.introStartSec !== undefined &&
        markers?.introEndSec !== undefined &&
        currentTime >= markers.introStartSec - 0.3 &&
        currentTime < markers.introEndSec - 1.5 &&
        !introPromptDismissed &&
        preferences.skipIntroMode !== 'off' &&
        (preferences.skipIntroMode === 'prompt' || introAutoSkippedRef.current) && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="absolute bottom-[calc(6.25rem+env(safe-area-inset-bottom,0px))] left-3 right-3 z-[25] flex items-center justify-end gap-1.5 sm:left-auto sm:right-6"
          >
            <button
              type="button"
              onClick={() => {
                const target = markers.introEndSec!;
                introAutoSkippedRef.current = true;
                seekAbsolute(target);
              }}
              className="inline-flex h-12 items-center gap-2 rounded-2xl border border-sky-400/50 bg-[#0f172a]/92 px-5 text-sm font-bold text-white shadow-2xl backdrop-blur-xl transition hover:bg-sky-500 hover:text-slate-950 active:scale-95"
            >
              <FastForward className="h-4 w-4 text-sky-400" />
              {inputMode === 'gamepad' && (
                <kbd className="rounded bg-sky-500/25 px-1.5 py-0.5 font-mono text-[10px] font-bold text-sky-200">
                  Y
                </kbd>
              )}
              <span>跳过片头 · {formatSeconds(markers.introEndSec)}</span>
            </button>
            <button
              type="button"
              onClick={() => setIntroPromptDismissed(true)}
              aria-label="关闭跳过片头提示"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-black/75 text-slate-300 backdrop-blur-md hover:bg-white/15 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

      {/* Manual Credits Next-Episode Card */}
      {creditsPromptVisible && nextEpisode && nextCountdown === null && !introUndoToast && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-[calc(6.25rem+env(safe-area-inset-bottom,0px))] left-3 right-3 z-[25] flex items-center justify-between gap-3 rounded-2xl border border-white/15 bg-[#101827]/95 p-3.5 shadow-2xl backdrop-blur-xl sm:left-auto sm:right-6 sm:justify-start sm:p-4"
        >
          <div className="max-w-[190px]">
            <div className="text-[11px] text-emerald-300">片尾已开始 · 下一集</div>
            <div className="mt-0.5 truncate text-sm font-semibold text-white">{nextEpisode.Name}</div>
          </div>
          <button
            type="button"
            onClick={() => {
              setCreditsPromptVisible(false);
              onSelectEpisode?.(nextEpisode);
            }}
            className="h-10 shrink-0 rounded-xl bg-sky-500 px-3.5 text-xs font-bold text-slate-950"
          >
            {inputMode === 'gamepad' ? '[Y] 立即播放' : '立即播放'}
          </button>
          <button
            type="button"
            onClick={() => setCreditsPromptVisible(false)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/10 text-slate-300 hover:bg-white/20"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Next Episode Countdown */}
      {nextCountdown !== null && nextEpisode && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-[calc(6.25rem+env(safe-area-inset-bottom,0px))] left-3 right-3 z-30 flex items-center justify-between gap-3 rounded-2xl border border-white/15 bg-[#101827]/95 p-3.5 shadow-2xl backdrop-blur-xl sm:left-auto sm:right-6 sm:justify-start sm:p-4"
        >
          <div>
            <div className="text-xs text-slate-400">{nextCountdown} 秒后自动播放下一集</div>
            <div className="mt-0.5 text-sm font-semibold text-white">{nextEpisode.Name}</div>
          </div>
          <button
            type="button"
            onClick={() => {
              setNextCountdown(null);
              onSelectEpisode?.(nextEpisode);
            }}
            className="h-10 rounded-xl bg-sky-500 px-3.5 text-xs font-bold text-slate-950"
          >
            {inputMode === 'gamepad' ? '[Y] 立即播放' : '立即播放'}
          </button>
          <button
            type="button"
            onClick={() => setNextCountdown(null)}
            className="h-10 rounded-xl bg-white/10 px-3 text-xs text-slate-300"
          >
            {inputMode === 'gamepad' ? '[B] 取消' : '取消'}
          </button>
        </div>
      )}

      {/* Live Diagnostic Stats Float */}
      {showStats && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute left-4 top-20 z-30 w-72 rounded-2xl border border-white/15 bg-black/80 p-3.5 text-xs text-slate-200 backdrop-blur-xl"
        >
          <div className="mb-2 flex items-center justify-between font-semibold text-sky-300">
            <span>实时播放诊断</span>
            <button type="button" onClick={() => setShowStats(false)}>
              <X className="h-4 w-4 text-slate-400" />
            </button>
          </div>
          <div className="space-y-1 font-mono text-[11px]">
            <div>模式: {MODE_META[mode].label}</div>
            <div>
              源编码: {source?.videoStream?.codec?.toUpperCase() || '?'} /{' '}
              {source?.audioStreams.find((a) => a.index === selectedAudioIdx)?.codec?.toUpperCase() || '?'}
            </div>
            <div>
              实际渲染: {mpvStats ? `${mpvStats.width}×${mpvStats.height}` : `${videoStats?.width || 0}×${videoStats?.height || 0}`}
            </div>
            {mpvStats && (
              <>
                <div>
                  硬解引擎: libmpv ({mpvStats.hwdec_current || '软解'} / {mpvStats.embedded ? '窗口内嵌' : '未绑定WID'})
                </div>
                <div>
                  解码/帧率: {mpvStats.video_codec || '?'} · {mpvStats.fps.toFixed(1)} fps
                </div>
                <div>
                  实时码率: {(mpvStats.bitrate / 1_000_000).toFixed(2)} Mbps
                </div>
              </>
            )}
            <div>前向缓冲: {videoStats?.bufferedAhead || '0.0'} s</div>
            <div>
              掉帧统计: {videoStats?.dropped ?? 0} / {videoStats?.total ?? 0}
            </div>
            <div>
              字幕:{' '}
              {burnSubIdx !== null
                ? '转码内嵌'
                : useMpvNativeSub && activeSubtitleStream
                  ? `libmpv 原生渲染 (${activeSubtitleStream.codec.toUpperCase()})`
                  : selectedSubIdx !== null
                    ? `${vttCues.length} 条已缓存`
                    : '已关闭'}
            </div>
            <div>
              片头片尾:{' '}
              {markers?.introEndSec !== undefined || markers?.creditsStartSec !== undefined
                ? [
                    markers?.introEndSec !== undefined
                      ? `片头 ${formatSeconds(markers.introStartSec ?? 0)}-${formatSeconds(markers.introEndSec)}`
                      : null,
                    markers?.creditsStartSec !== undefined
                      ? `片尾 ${formatSeconds(markers.creditsStartSec)}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : '无 Emby 标记'}
            </div>
          </div>
        </div>
      )}

      {/* Top HUD */}
      <div
        onPointerDown={(e) => {
          e.stopPropagation();
          bumpHudActivity();
        }}
        onClick={(e) => {
          e.stopPropagation();
          bumpHudActivity();
        }}
        className={`absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-2.5 bg-gradient-to-b from-black/85 via-black/45 to-transparent pb-3.5 pl-[calc(0.875rem+env(safe-area-inset-left,0px))] pr-[calc(0.875rem+env(safe-area-inset-right,0px))] pt-[calc(0.75rem+env(safe-area-inset-top,0px))] transition-opacity duration-300 sm:gap-3 md:px-6 ${
          showHud ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      >
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/20"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="min-w-0">
            <div className="truncate text-sm font-bold text-white md:text-base">{titleText}</div>
            <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-300">
              <span className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-medium ${MODE_META[mode].color}`}>
                {MODE_META[mode].short}
              </span>
              {source && (
                <span
                  className={`inline-flex rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${
                    source.isStrm
                      ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                      : 'border-indigo-500/35 bg-indigo-500/15 text-indigo-300'
                  }`}
                >
                  {source.isStrm ? 'STRM 直链' : 'NAS 本地'}
                </span>
              )}
              {source?.videoStream && (
                <span>
                  {source.videoStream.width}×{source.videoStream.height} ·{' '}
                  {source.videoStream.codec.toUpperCase()}
                </span>
              )}
              {subLoading && <span className="text-sky-300">字幕加载中...</span>}
              {subError && <span className="text-amber-300">字幕: {subError}</span>}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setShowStats((s) => !s)}
            className={`inline-flex h-11 items-center gap-1.5 rounded-xl px-3 text-xs font-medium transition ${
              showStats ? 'bg-sky-500 text-slate-950' : 'bg-white/10 text-slate-200 hover:bg-white/20'
            }`}
          >
            <Gauge className="h-4 w-4" />
            <span className="hidden sm:inline">实时诊断</span>
          </button>

          {episodes.length > 1 && (
            <button
              type="button"
              onClick={() => setDrawer(drawer === 'episodes' ? 'none' : 'episodes')}
              className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-white/10 px-3 text-xs font-medium text-white hover:bg-white/20"
            >
              <ListVideo className="h-4 w-4" />
              <span>选集</span>
            </button>
          )}
        </div>
      </div>

      {/* Center Transport Buttons (Big Car Touch Targets) */}
      <div
        data-focus-scope="player-hud"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        className={`pointer-events-none absolute inset-0 z-20 flex items-center justify-center gap-6 transition-opacity duration-300 sm:gap-10 ${
          showHud && !videoError ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <button
          type="button"
          onClick={() => seekBy(-15)}
          className={`flex h-12 w-12 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md hover:bg-black/75 active:scale-95 sm:h-14 sm:w-14 ${
            showHud && !videoError ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
          title="后退 15 秒"
        >
          <RotateCcw className="h-5 w-5 sm:h-6 sm:w-6" />
        </button>

        <button
          type="button"
          data-autofocus="true"
          onClick={togglePlay}
          className={`flex h-14 w-14 items-center justify-center rounded-full bg-sky-500 text-slate-950 shadow-2xl shadow-sky-500/30 hover:bg-sky-400 active:scale-95 sm:h-18 sm:w-18 ${
            showHud && !videoError ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          {playing ? (
            <Pause className="h-6 w-6 fill-current sm:h-8 sm:w-8" />
          ) : (
            <Play className="ml-0.5 h-6 w-6 fill-current sm:ml-1 sm:h-8 sm:w-8" />
          )}
        </button>

        <button
          type="button"
          onClick={() => seekBy(15)}
          className={`flex h-12 w-12 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md hover:bg-black/75 active:scale-95 sm:h-14 sm:w-14 ${
            showHud && !videoError ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
          title="快进 15 秒"
        >
          <RotateCw className="h-5 w-5 sm:h-6 sm:w-6" />
        </button>
      </div>

      {/* Bottom HUD */}
      <div
        data-focus-scope="player-hud"
        onPointerDown={(e) => {
          e.stopPropagation();
          bumpHudActivity();
        }}
        onClick={(e) => {
          e.stopPropagation();
          bumpHudActivity();
        }}
        className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/90 via-black/60 to-transparent pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))] pl-[calc(0.875rem+env(safe-area-inset-left,0px))] pr-[calc(0.875rem+env(safe-area-inset-right,0px))] pt-10 transition-opacity duration-300 md:px-6 ${
          showHud ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      >
        {/* Seek bar (enlarged touch target for car screen) */}
        <div className="mb-3 flex items-center gap-3">
          <span className="w-14 text-right font-mono text-xs text-slate-200">
            {formatSeconds(currentTime)}
          </span>
          <div className="flex flex-1 items-center py-2.5">
            <input
              type="range"
              min={0}
              max={duration || 100}
              step={0.5}
              value={Math.min(currentTime, duration || 100)}
              onChange={(e) => {
                const target = Number(e.target.value);
                seekAbsolute(target);
                bumpHudActivity();
              }}
              className="h-2.5 w-full cursor-pointer accent-sky-400"
            />
          </div>
          <span className="w-14 font-mono text-xs text-slate-400">
            {formatSeconds(duration)}
          </span>
        </div>

        {/* Action Row: single-row horizontal scroll on mobile */}
        <div className="flex items-center justify-between gap-2">
          <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto sm:gap-2">
            <button
              type="button"
              onClick={() => setDrawer(drawer === 'mode' ? 'none' : 'mode')}
              className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold sm:h-11 sm:gap-2 sm:px-3.5 ${MODE_META[mode].color}`}
            >
              <SlidersHorizontal className="h-4 w-4" />
              <span className="sm:hidden">{MODE_META[mode].short}</span>
              <span className="hidden sm:inline">{MODE_META[mode].label}</span>
            </button>

            {mediaSources.length > 1 && (
              <button
                type="button"
                onClick={() => setDrawer(drawer === 'version' ? 'none' : 'version')}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-white/10 px-2.5 text-xs font-medium text-white hover:bg-white/20 sm:h-11 sm:gap-2 sm:px-3.5"
              >
                <Layers className="h-4 w-4 text-emerald-400" />
                <span>版本</span>
                <span className="rounded bg-white/15 px-1.5 py-0.5 text-[10px] text-slate-200">
                  {source?.isStrm ? 'STRM' : '本地'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setDrawer(drawer === 'danmu' ? 'none' : 'danmu')}
              className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium transition sm:h-11 sm:gap-2 sm:px-3.5 ${
                danmuEnabled && processedDanmuComments.length > 0
                  ? 'border border-emerald-500/35 bg-emerald-500/20 text-emerald-200'
                  : 'bg-white/10 text-white hover:bg-white/20'
              }`}
            >
              <MessageSquareText className="h-4 w-4 text-emerald-400" />
              <span>弹幕</span>
              {danmuLoading ? (
                <span className="text-[10px] text-sky-300">匹配中</span>
              ) : danmuComments.length > 0 ? (
                <span className="rounded bg-black/30 px-1.5 py-0.5 text-[10px]">
                  {danmuEnabled ? processedDanmuComments.length : '关'}
                </span>
              ) : null}
            </button>

            <button
              type="button"
              onClick={() => setDrawer(drawer === 'subtitles' ? 'none' : 'subtitles')}
              className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium sm:h-11 sm:gap-2 sm:px-3.5 ${
                hasSubtitles
                  ? 'bg-white/10 text-white hover:bg-white/20'
                  : 'bg-white/5 text-slate-400 hover:bg-white/10'
              }`}
            >
              <Captions className={`h-4 w-4 ${hasSubtitles ? 'text-sky-400' : 'text-slate-500'}`} />
              <span>{hasSubtitles ? '字幕' : '无字幕'}</span>
            </button>

            {source && source.audioStreams.length > 1 && (
              <button
                type="button"
                onClick={() => setDrawer(drawer === 'audio' ? 'none' : 'audio')}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-white/10 px-2.5 text-xs font-medium text-white hover:bg-white/20 sm:h-11 sm:gap-2 sm:px-3.5"
              >
                <Volume2 className="h-4 w-4 text-emerald-400" />
                音轨
              </button>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setDrawer(drawer === 'speed' ? 'none' : 'speed')}
              className={`h-10 rounded-xl px-2.5 font-mono text-xs font-semibold transition sm:h-11 sm:px-3.5 ${
                playbackRate !== 1
                  ? 'border border-sky-400/50 bg-sky-500/20 text-sky-200 hover:bg-sky-500/30'
                  : 'bg-white/10 text-white hover:bg-white/20'
              }`}
            >
              {playbackRate}x
            </button>

            <button
              type="button"
              onClick={toggleFullscreen}
              className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/20 sm:h-11 sm:w-11"
            >
              {isFullscreen ? <Minimize className="h-5 w-5" /> : <Maximize className="h-5 w-5" />}
            </button>
          </div>
        </div>
      </div>

      {/* Side / Bottom Drawers */}
      {drawer !== 'none' && (
        <div
          data-focus-trap="true"
          onPointerDown={(e) => {
            e.stopPropagation();
            bumpHudActivity();
          }}
          onClick={(e) => {
            e.stopPropagation();
            bumpHudActivity();
          }}
          className="absolute inset-x-3 bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))] z-30 max-h-[58dvh] overflow-y-auto rounded-2xl border border-white/15 bg-[#0f172a]/95 p-4 shadow-2xl backdrop-blur-xl sm:inset-x-auto sm:bottom-24 sm:right-4 sm:max-h-[68dvh] sm:w-80"
        >
          <div className="mb-3 flex items-center justify-between">
            <span className="text-sm font-bold text-white">
              {drawer === 'mode'
                ? '切换播放模式'
                : drawer === 'version'
                  ? '切换片源版本'
                  : drawer === 'danmu'
                    ? '弹幕匹配与样式'
                    : drawer === 'subtitles'
                      ? '字幕与样式设置'
                      : drawer === 'audio'
                        ? '选择音轨'
                        : drawer === 'speed'
                          ? '播放倍速'
                          : '选集列表'}
            </span>
            <button
              type="button"
              onClick={() => setDrawer('none')}
              className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {drawer === 'mode' && (
            <div className="space-y-2">
              {(['direct', 'remux', '1080p8m', '1080p4m', '720p4m'] as PlayerMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => switchModePreserveTime(m, null)}
                  className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-3 text-left text-xs font-medium transition ${
                    mode === m
                      ? 'border-sky-400 bg-sky-500/20 text-white'
                      : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <span>{MODE_META[m].label}</span>
                  {mode === m && <span className="text-sky-300">当前</span>}
                </button>
              ))}
            </div>
          )}

          {drawer === 'version' && (
            <div className="space-y-2">
              {mediaSources.map((src) => {
                const meta = formatMediaSourceMeta(src);
                const isActive = source?.id === src.id;
                return (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() => switchMediaSource(src)}
                    className={`flex w-full flex-col gap-1 rounded-xl border px-3.5 py-2.5 text-left text-xs transition ${
                      isActive
                        ? 'border-sky-400 bg-sky-500/20 text-white'
                        : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${
                          src.isStrm
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-indigo-500/20 text-indigo-300'
                        }`}
                      >
                        {meta.sourceTypeLabel}
                      </span>
                      {isActive && <span className="text-[11px] font-semibold text-sky-300">当前</span>}
                    </div>
                    <div className="font-medium text-slate-100">
                      {[meta.summaryLine, meta.audioSummary].filter(Boolean).join(' · ')}
                    </div>
                    <div className="line-clamp-1 text-[11px] text-slate-400">{src.name}</div>
                  </button>
                );
              })}
            </div>
          )}

          {drawer === 'danmu' && (
            <div className="space-y-3.5">
              {!danmuSourceAvailable || preferences.danmuSourceMode === 'off' ? (
                <div className="space-y-3 rounded-xl border border-white/10 bg-white/5 p-3.5 text-xs text-slate-300">
                  <div>
                    {preferences.danmuSourceMode === 'off'
                      ? '当前账号已在设置中关闭弹幕功能。'
                      : '尚未配置可用弹幕 API，可在设置中选择服务器默认或填写个人弹幕源。'}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setDrawer('none');
                      onOpenSettings();
                    }}
                    className="flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-sky-500 text-xs font-bold text-slate-950 hover:bg-sky-400"
                  >
                    <Settings className="h-3.5 w-3.5" />
                    前往设置弹幕源
                  </button>
                </div>
              ) : (
                <>
                  {/* 2-Tab Switcher */}
                  <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-black/40 p-1">
                    <button
                      type="button"
                      onClick={() => setDanmuTab('source')}
                      className={`h-8 rounded-lg text-xs font-semibold transition ${
                        danmuTab === 'source'
                          ? 'bg-sky-500 text-slate-950'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      弹幕源
                    </button>
                    <button
                      type="button"
                      onClick={() => setDanmuTab('style')}
                      className={`h-8 rounded-lg text-xs font-semibold transition ${
                        danmuTab === 'style'
                          ? 'bg-sky-500 text-slate-950'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      显示与过滤
                    </button>
                  </div>

                  {danmuTab === 'source' ? (
                    <div className="space-y-3">
                      {/* Danmu On/Off Toggle */}
                      <div className="flex items-center justify-between rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-xs">
                        <div className="min-w-0 pr-2">
                          <div className="font-semibold text-white">
                            {danmuEnabled ? '弹幕已开启' : '弹幕已关闭'}
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-slate-400">
                            {danmuMatchInfo
                              ? preferences.danmuDedup &&
                                processedDanmuComments.length < danmuComments.length
                                ? `${danmuMatchInfo.episodeTitle} (${danmuComments.length}→${processedDanmuComments.length}条)`
                                : `${danmuMatchInfo.episodeTitle} (${processedDanmuComments.length}条)`
                              : danmuLoading
                                ? '正在自动搜索匹配...'
                                : '未自动匹配到，可下方手动搜索'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setDanmuEnabled((v) => !v)}
                          className={`h-8 shrink-0 rounded-lg px-3 text-xs font-semibold ${
                            danmuEnabled
                              ? 'bg-emerald-500 text-slate-950'
                              : 'bg-white/10 text-slate-300'
                          }`}
                        >
                          {danmuEnabled ? '关闭' : '开启'}
                        </button>
                      </div>

                      {danmuError && (
                        <div className="rounded-xl border border-rose-500/30 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                          {danmuError}
                        </div>
                      )}

                      {/* Manual Danmu Search */}
                      <form onSubmit={handleSearchDanmu} className="flex gap-1.5">
                        <div className="relative flex-1">
                          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                          <input
                            type="text"
                            value={danmuKeyword}
                            onChange={(e) => setDanmuKeyword(e.target.value)}
                            placeholder="搜索剧名匹配弹幕..."
                            className="h-9 w-full rounded-lg border border-white/15 bg-black/40 pl-8 pr-2.5 text-xs text-white outline-none focus:border-sky-400"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={danmuLoading}
                          className="h-9 rounded-lg bg-sky-500 px-3 text-xs font-bold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
                        >
                          搜索
                        </button>
                      </form>

                      {/* Anime & Episode Picker */}
                      {danmuAnimes.length > 0 && (
                        <div className="space-y-2">
                          <GamepadSelect
                            value={selectedDanmuAnimeId}
                            onChange={(val) => setSelectedDanmuAnimeId(Number(val))}
                            align="left"
                            className="w-full"
                            buttonClassName="h-9 w-full rounded-lg bg-black/50 px-2.5 text-xs"
                            menuClassName="w-full"
                            options={danmuAnimes.map((a) => ({
                              value: a.animeId,
                              label: `${a.animeTitle} (${a.episodes.length}集)`,
                            }))}
                          />

                          <div className="max-h-32 space-y-1 overflow-y-auto pr-1">
                            {(
                              danmuAnimes.find((a) => a.animeId === selectedDanmuAnimeId) ||
                              danmuAnimes[0]
                            )?.episodes.map((ep) => {
                              const currentAnime =
                                danmuAnimes.find((a) => a.animeId === selectedDanmuAnimeId) ||
                                danmuAnimes[0];
                              const isCur = danmuMatchInfo?.episodeId === ep.episodeId;
                              return (
                                <button
                                  key={ep.episodeId}
                                  type="button"
                                  onClick={() =>
                                    handleLoadDanmuEpisode(
                                      currentAnime.animeTitle,
                                      currentAnime.animeId,
                                      ep.episodeId,
                                      ep.episodeTitle
                                    )
                                  }
                                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[11px] ${
                                    isCur
                                      ? 'bg-sky-500/25 font-semibold text-sky-200'
                                      : 'bg-white/5 text-slate-300 hover:bg-white/10'
                                  }`}
                                >
                                  <span className="line-clamp-1">{ep.episodeTitle}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Offset */}
                      <div className="border-t border-white/10 pt-2.5">
                        <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-400">
                          <span>弹幕时间偏移</span>
                          <span className="font-mono text-sky-300">
                            {danmuOffsetSec > 0 ? `+${danmuOffsetSec.toFixed(1)}s` : `${danmuOffsetSec.toFixed(1)}s`}
                          </span>
                        </div>
                        <div className="grid grid-cols-5 gap-1">
                          <button
                            type="button"
                            onClick={() => setDanmuOffsetSec((s) => Math.max(-60, Number((s - 5).toFixed(1))))}
                            className="h-8 rounded-lg bg-white/10 text-[11px] text-white hover:bg-white/20"
                          >
                            -5s
                          </button>
                          <button
                            type="button"
                            onClick={() => setDanmuOffsetSec((s) => Math.max(-60, Number((s - 0.5).toFixed(1))))}
                            className="h-8 rounded-lg bg-white/10 text-[11px] text-white hover:bg-white/20"
                          >
                            -0.5s
                          </button>
                          <button
                            type="button"
                            onClick={() => setDanmuOffsetSec(0)}
                            className="h-8 rounded-lg bg-white/10 text-[11px] text-slate-300 hover:bg-white/20"
                          >
                            归零
                          </button>
                          <button
                            type="button"
                            onClick={() => setDanmuOffsetSec((s) => Math.min(60, Number((s + 0.5).toFixed(1))))}
                            className="h-8 rounded-lg bg-white/10 text-[11px] text-white hover:bg-white/20"
                          >
                            +0.5s
                          </button>
                          <button
                            type="button"
                            onClick={() => setDanmuOffsetSec((s) => Math.min(60, Number((s + 5).toFixed(1))))}
                            className="h-8 rounded-lg bg-white/10 text-[11px] text-white hover:bg-white/20"
                          >
                            +5s
                          </button>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setDrawer('none');
                          onOpenSettings();
                        }}
                        className="flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/5 text-[11px] text-slate-300 hover:bg-white/10 hover:text-white"
                      >
                        <Settings className="h-3.5 w-3.5" />
                        高级弹幕与屏蔽词设置
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {/* Simplified & Dedup Live Toggles */}
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            updateDanmuPrefQuick({
                              danmuConvertToSimplified: !preferences.danmuConvertToSimplified,
                            })
                          }
                          className={`h-9 rounded-lg border text-xs font-medium ${
                            preferences.danmuConvertToSimplified
                              ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                              : 'border-white/10 bg-white/5 text-slate-300'
                          }`}
                        >
                          转简体：{preferences.danmuConvertToSimplified ? '开' : '关'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateDanmuPrefQuick({
                              danmuDedup: !preferences.danmuDedup,
                            })
                          }
                          className={`h-9 rounded-lg border text-xs font-medium ${
                            preferences.danmuDedup
                              ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                              : 'border-white/10 bg-white/5 text-slate-300'
                          }`}
                        >
                          去重合并：{preferences.danmuDedup ? '开' : '关'}
                        </button>
                      </div>

                      {/* Top Lines */}
                      <div>
                        <div className="mb-1 text-[11px] text-slate-400">上方固定行数</div>
                        <div className="grid grid-cols-5 gap-1">
                          {([0, 1, 2, 3, 4] as const).map((n) => (
                            <button
                              key={n}
                              type="button"
                              onClick={() => updateDanmuDisplay({ topLines: n })}
                              className={`h-8 rounded-lg text-[11px] ${
                                danmuDisplay.topLines === n
                                  ? 'bg-sky-500 font-bold text-slate-950'
                                  : 'bg-white/10 text-slate-300'
                              }`}
                            >
                              {n === 0 ? '关' : `${n}行`}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Rolling Lines */}
                      <div>
                        <div className="mb-1 text-[11px] text-slate-400">滚动行数</div>
                        <div className="grid grid-cols-7 gap-1">
                          {(
                            [
                              { v: 0, l: '关' },
                              { v: 2, l: '2' },
                              { v: 4, l: '4' },
                              { v: 6, l: '6' },
                              { v: 8, l: '8' },
                              { v: 10, l: '10' },
                              { v: 99, l: '∞' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.v}
                              type="button"
                              onClick={() => updateDanmuDisplay({ rollingLines: opt.v })}
                              className={`h-8 rounded-lg text-[11px] ${
                                danmuDisplay.rollingLines === opt.v
                                  ? 'bg-sky-500 font-bold text-slate-950'
                                  : 'bg-white/10 text-slate-300'
                              }`}
                            >
                              {opt.l}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Bottom Lines */}
                      <div>
                        <div className="mb-1 text-[11px] text-slate-400">下方固定行数</div>
                        <div className="grid grid-cols-4 gap-1">
                          {([0, 1, 2, 3] as const).map((n) => (
                            <button
                              key={n}
                              type="button"
                              onClick={() => updateDanmuDisplay({ bottomLines: n })}
                              className={`h-8 rounded-lg text-[11px] ${
                                danmuDisplay.bottomLines === n
                                  ? 'bg-sky-500 font-bold text-slate-950'
                                  : 'bg-white/10 text-slate-300'
                              }`}
                            >
                              {n === 0 ? '关' : `${n}行`}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Speed + Sync */}
                      <div>
                        <div className="mb-1 flex items-center justify-between text-[11px] text-slate-400">
                          <span>弹幕速度</span>
                          <button
                            type="button"
                            onClick={() =>
                              updateDanmuDisplay({ syncPlaybackRate: !danmuDisplay.syncPlaybackRate })
                            }
                            className={`rounded px-1.5 py-0.5 text-[10px] ${
                              danmuDisplay.syncPlaybackRate
                                ? 'bg-sky-500/25 text-sky-300'
                                : 'bg-white/10 text-slate-400'
                            }`}
                          >
                            {danmuDisplay.syncPlaybackRate ? '已随倍速' : '固定速度'}
                          </button>
                        </div>
                        <div className="grid grid-cols-5 gap-1">
                          {(
                            [
                              { v: 13, l: '极慢' },
                              { v: 10.5, l: '较慢' },
                              { v: 8.5, l: '适中' },
                              { v: 6.5, l: '较快' },
                              { v: 4.5, l: '极快' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.v}
                              type="button"
                              onClick={() => updateDanmuDisplay({ durationSec: opt.v })}
                              className={`h-8 rounded-lg text-[11px] ${
                                danmuDisplay.durationSec === opt.v
                                  ? 'bg-sky-500 font-bold text-slate-950'
                                  : 'bg-white/10 text-slate-300'
                              }`}
                            >
                              {opt.l}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Font size */}
                      <div>
                        <div className="mb-1 text-[11px] text-slate-400">字号</div>
                        <div className="grid grid-cols-5 gap-1">
                          {([16, 20, 24, 28, 32] as const).map((px) => (
                            <button
                              key={px}
                              type="button"
                              onClick={() => updateDanmuDisplay({ fontSizePx: px })}
                              className={`h-8 rounded-lg text-[11px] ${
                                danmuDisplay.fontSizePx === px
                                  ? 'bg-sky-500 font-bold text-slate-950'
                                  : 'bg-white/10 text-slate-300'
                              }`}
                            >
                              {px}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Opacity & Stroke */}
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <div className="mb-1 text-[11px] text-slate-400">不透明度</div>
                          <div className="grid grid-cols-5 gap-1">
                            {([0.3, 0.5, 0.7, 0.85, 1] as const).map((op) => (
                              <button
                                key={op}
                                type="button"
                                onClick={() => updateDanmuDisplay({ opacity: op })}
                                className={`h-8 rounded-lg text-[10px] ${
                                  danmuDisplay.opacity === op
                                    ? 'bg-sky-500 font-bold text-slate-950'
                                    : 'bg-white/10 text-slate-300'
                                }`}
                              >
                                {Math.round(op * 100)}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div>
                          <div className="mb-1 text-[11px] text-slate-400">描边</div>
                          <div className="grid grid-cols-4 gap-1">
                            {(
                              [
                                { v: 0, l: '无' },
                                { v: 1.5, l: '细' },
                                { v: 3, l: '中' },
                                { v: 4.5, l: '粗' },
                              ] as const
                            ).map((opt) => (
                              <button
                                key={opt.v}
                                type="button"
                                onClick={() => updateDanmuDisplay({ strokeWidth: opt.v })}
                                className={`h-8 rounded-lg text-[10px] ${
                                  danmuDisplay.strokeWidth === opt.v
                                    ? 'bg-sky-500 font-bold text-slate-950'
                                    : 'bg-white/10 text-slate-300'
                                }`}
                              >
                                {opt.l}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {drawer === 'subtitles' && (
            <div className="space-y-4">
              {!hasSubtitles ? (
                <div className="rounded-xl border border-white/10 bg-white/5 px-4 py-5 text-center">
                  <div className="text-sm font-semibold text-slate-200">当前影片无可用字幕</div>
                  <div className="mt-1 text-xs text-slate-400">
                    未检测到内封或外挂字幕轨
                  </div>
                </div>
              ) : (
                <>
                  <div className="space-y-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSubIdx(null);
                        if (burnSubIdx !== null) switchModePreserveTime(mode, null);
                      }}
                      className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-xs ${
                        selectedSubIdx === null && burnSubIdx === null
                          ? 'bg-sky-500/25 text-sky-200 font-semibold'
                          : 'bg-white/5 text-slate-300'
                      }`}
                    >
                      <span>关闭字幕</span>
                    </button>

                    {source?.subtitleStreams.map((sub) => {
                      const canNativeMpv = Boolean(mpvBackend && mode === 'direct' && !sub.isExternal);
                      const isActive = canNativeMpv
                        ? selectedSubIdx === sub.index && burnSubIdx === null
                        : (sub.isGraphical && burnSubIdx === sub.index) ||
                          (!sub.isGraphical && selectedSubIdx === sub.index && burnSubIdx === null);
                      const tag = canNativeMpv
                        ? sub.isGraphical
                          ? '[图形字幕 · 原生渲染]'
                          : '[内封 · 原生渲染]'
                        : sub.isGraphical
                          ? '[图形字幕 · 需兼容模式]'
                          : sub.isExternal
                            ? '[外挂]'
                            : '[内封]';

                      return (
                        <button
                          key={sub.index}
                          type="button"
                          onClick={() => {
                            if (sub.isGraphical && !canNativeMpv) {
                              const targetMode = mode === 'direct' ? '1080p8m' : mode;
                              switchModePreserveTime(targetMode, sub.index);
                            } else {
                              setSelectedSubIdx(sub.index);
                              if (burnSubIdx !== null) switchModePreserveTime(mode, null);
                            }
                          }}
                          className={`flex w-full flex-col rounded-xl px-3 py-2.5 text-left text-xs ${
                            isActive
                              ? 'bg-sky-500/25 text-sky-200 font-semibold'
                              : 'bg-white/5 text-slate-300 hover:bg-white/10'
                          }`}
                        >
                          <span className="line-clamp-1">{sub.displayTitle || `字幕 #${sub.index}`}</span>
                          <span className="mt-0.5 text-[11px] text-slate-400">
                            {sub.codec.toUpperCase()} · {tag}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Subtitle style settings */}
                  <div className="space-y-3 border-t border-white/10 pt-3">
                    <div>
                      <div className="mb-1.5 text-[11px] text-slate-400">字幕字号</div>
                      <div className="grid grid-cols-4 gap-1.5">
                        {(['sm', 'md', 'lg', 'xl'] as const).map((sz, i) => (
                          <button
                            key={sz}
                            type="button"
                            onClick={() => setSubSize(sz)}
                            className={`h-9 rounded-lg text-xs ${
                              subSize === sz ? 'bg-sky-500 text-slate-950 font-bold' : 'bg-white/10 text-slate-300'
                            }`}
                          >
                            {['小', '中', '大', '超大'][i]}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className="mb-1.5 text-[11px] text-slate-400">字幕位置 & 背景框</div>
                      <div className="grid grid-cols-4 gap-1.5">
                        {(['low', 'mid', 'high'] as const).map((pos, i) => (
                          <button
                            key={pos}
                            type="button"
                            onClick={() => setSubBottom(pos)}
                            className={`h-9 rounded-lg text-xs ${
                              subBottom === pos ? 'bg-sky-500 text-slate-950 font-bold' : 'bg-white/10 text-slate-300'
                            }`}
                          >
                            {['低', '中', '高'][i]}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => setSubBg((b) => !b)}
                          className={`h-9 rounded-lg text-xs ${
                            subBg ? 'bg-emerald-500/30 text-emerald-200 font-semibold' : 'bg-white/10 text-slate-300'
                          }`}
                        >
                          黑底
                        </button>
                      </div>
                    </div>

                    <div>
                      <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-400">
                        <span>时间偏移微调</span>
                        <span className="font-mono text-sky-300">
                          {subOffsetSec > 0 ? `+${subOffsetSec.toFixed(1)}s` : `${subOffsetSec.toFixed(1)}s`}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSubOffsetSec((s) => Math.max(-10, Number((s - 0.5).toFixed(1))))}
                          className="h-9 rounded-lg bg-white/10 text-xs text-white hover:bg-white/20"
                        >
                          -0.5s
                        </button>
                        <button
                          type="button"
                          onClick={() => setSubOffsetSec(0)}
                          className="h-9 rounded-lg bg-white/10 text-xs text-slate-300 hover:bg-white/20"
                        >
                          归零
                        </button>
                        <button
                          type="button"
                          onClick={() => setSubOffsetSec((s) => Math.min(10, Number((s + 0.5).toFixed(1))))}
                          className="h-9 rounded-lg bg-white/10 text-xs text-white hover:bg-white/20"
                        >
                          +0.5s
                        </button>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {drawer === 'audio' && (
            <div className="space-y-2">
              {source?.audioStreams.map((a) => {
                const isSelected = selectedAudioIdx === a.index;
                const isCompat = isBrowserCompatibleAudioCodec(a.codec);
                return (
                  <button
                    key={a.index}
                    type="button"
                    onClick={() => {
                      if (isSelected && mode === 'direct') {
                        setDrawer('none');
                        return;
                      }
                      setSelectedAudioIdx(a.index);
                      if (mode === 'direct') {
                        switchModePreserveTime('remux', burnSubIdx);
                      } else {
                        switchModePreserveTime(mode, burnSubIdx);
                      }
                    }}
                    className={`flex w-full flex-col gap-1 rounded-xl px-3.5 py-2.5 text-left text-xs transition ${
                      isSelected
                        ? 'bg-sky-500/25 text-sky-200 font-semibold border border-sky-400/40'
                        : 'bg-white/5 text-slate-300 hover:bg-white/10 border border-transparent'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="line-clamp-1">{a.displayTitle || `音轨 #${a.index}`}</span>
                      {isSelected && (
                        <span className="shrink-0 rounded bg-sky-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                          当前
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                      <span>
                        {a.codec.toUpperCase()} · {a.channels || 2} 声道
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] ${
                          isCompat
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {isCompat ? '原生支持' : '直链可能无声'}
                      </span>
                    </div>
                    {!isSelected && mode === 'direct' && (
                      <div className="text-[10px] text-slate-400">
                        点击将切换为「原画 · 仅转音频」并切轨
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {drawer === 'speed' && (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                {PLAYBACK_SPEED_OPTIONS.map((rate) => {
                  const isActive = playbackRate === rate;
                  return (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => selectPlaybackRate(rate)}
                      className={`flex h-12 flex-col items-center justify-center rounded-xl border font-mono text-sm font-semibold transition active:scale-95 ${
                        isActive
                          ? 'border-sky-400 bg-sky-500/25 text-white shadow-sm shadow-sky-500/20'
                          : 'border-white/10 bg-white/5 text-slate-200 hover:bg-white/10'
                      }`}
                    >
                      <span>{rate}x</span>
                      {isActive && (
                        <span className="font-sans text-[10px] font-medium text-sky-300">当前</span>
                      )}
                    </button>
                  );
                })}
              </div>
              <div className="rounded-xl bg-white/5 px-3 py-2 text-[11px] leading-relaxed text-slate-400">
                切换后将自动记住，下次播放默认生效（并随账号同步）。长按画面可临时倍速，按住右滑加速、左滑减速（0.5x–4x）。
              </div>
            </div>
          )}

          {drawer === 'episodes' && (
            <div className="space-y-1.5">
              {episodes.map((ep) => (
                <button
                  key={ep.Id}
                  type="button"
                  onClick={() => {
                    setDrawer('none');
                    onSelectEpisode?.(ep);
                  }}
                  className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-xs ${
                    ep.Id === item.Id
                      ? 'bg-sky-500/25 text-sky-200 font-semibold'
                      : 'bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <span className="line-clamp-1">
                    E{ep.IndexNumber ?? '?'} · {ep.Name}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <GamepadHintBar hints={playerHints} className="bottom-24 left-5 right-auto" />
    </div>
  );
}
