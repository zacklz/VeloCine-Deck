export interface AuthUser {
  id: string;
  name: string;
  isAdmin?: boolean;
  canDelete?: boolean;
  serverName?: string;
  serverUrl?: string;
  isCustomServer?: boolean;
}

export interface EmbyStream {
  index: number;
  type: 'Video' | 'Audio' | 'Subtitle' | string;
  codec: string;
  profile?: string;
  bitDepth?: number;
  width?: number;
  height?: number;
  bitRate?: number;
  frameRate?: number;
  videoRange?: string;
  videoRangeType?: string;
  channels?: number;
  language?: string;
  title?: string;
  displayTitle?: string;
  isDefault?: boolean;
  isForced?: boolean;
  isExternal?: boolean;
  isTextSubtitleStream?: boolean;
  isGraphical?: boolean;
  vttUrl?: string | null;
}

export interface MediaSource {
  id: string;
  name: string;
  path: string;
  container: string;
  size?: number;
  bitrate?: number;
  runTimeTicks?: number;
  isStrm: boolean;
  protocol: string;
  defaultAudioStreamIndex?: number;
  defaultSubtitleStreamIndex?: number;
  videoStream: EmbyStream | null;
  audioStreams: EmbyStream[];
  subtitleStreams: EmbyStream[];
  directStreamUrl: string;
  hlsMasterBaseUrl: string;
}

export interface EmbyPerson {
  Id: string;
  Name: string;
  Role?: string;
  Type?: string;
  PrimaryImageTag?: string;
}

export interface EmbyItem {
  Id: string;
  Name: string;
  Type: string;
  SeriesId?: string;
  SeriesName?: string;
  SeriesPrimaryImageTag?: string;
  SeasonId?: string;
  SeasonName?: string;
  IndexNumber?: number;
  ParentIndexNumber?: number;
  ProductionYear?: number;
  CommunityRating?: number;
  OfficialRating?: string;
  Overview?: string;
  RunTimeTicks?: number;
  Genres?: string[];
  People?: EmbyPerson[];
  ImageTags?: Record<string, string>;
  BackdropImageTags?: string[];
  ParentBackdropItemId?: string;
  ParentBackdropImageTags?: string[];
  ParentThumbItemId?: string;
  ParentThumbImageTag?: string;
  OriginalTitle?: string;
  SortName?: string;
  PremiereDate?: string;
  Taglines?: string[];
  Tags?: string[];
  Studios?: Array<{ Name: string }>;
  ProviderIds?: Record<string, string>;
  LockedFields?: string[];
  LockData?: boolean;
  Path?: string;
  DateCreated?: string;
  CollectionType?: string;
  UserData?: {
    PlaybackPositionTicks?: number;
    PlayedPercentage?: number;
    Played?: boolean;
    IsFavorite?: boolean;
  };
  MediaSources?: any[];
}

export interface EditableMetadataPatch {
  Name?: string;
  OriginalTitle?: string;
  SortName?: string;
  ProductionYear?: number | null;
  PremiereDate?: string | null;
  CommunityRating?: number | null;
  OfficialRating?: string;
  Overview?: string;
  Genres?: string[];
  Tags?: string[];
  Taglines?: string[];
  ProviderIds?: Record<string, string>;
  LockData?: boolean;
  LockedFields?: string[];
}

export interface RemoteSearchResult {
  Name?: string;
  ProductionYear?: number;
  PremiereDate?: string;
  Overview?: string;
  ImageUrl?: string;
  SearchProviderName?: string;
  ProviderIds?: Record<string, string>;
  [key: string]: any;
}

export interface EmbyImageInfo {
  ImageType: string;
  ImageIndex?: number;
  ImageTag?: string;
  Path?: string;
  Width?: number;
  Height?: number;
  Size?: number;
}

export interface EmbyRemoteImageInfo {
  ProviderName?: string;
  Url?: string;
  ThumbnailUrl?: string;
  Width?: number;
  Height?: number;
  Language?: string;
  CommunityRating?: number;
  VoteCount?: number;
  Type?: string;
}

export interface AdminOverview {
  systemInfo: {
    serverName: string;
    version: string;
    operatingSystem: string;
    hasUpdateAvailable: boolean;
    id: string;
  };
  plugins: Array<{
    id: string;
    name: string;
    version: string;
    description?: string;
  }>;
  libraries: Array<{
    itemId: string;
    name: string;
    collectionType: string;
    locations: string[];
    refreshProgress: number | null;
    refreshStatus: string;
  }>;
}

export interface AdminScheduledTask {
  id: string;
  name: string;
  category: string;
  description: string;
  state: 'Idle' | 'Cancelling' | 'Running' | string;
  progress: number | null;
  lastExecution: {
    status: string;
    endTimeUtc?: string;
    errorMessage?: string;
  } | null;
}

export interface AdminSessionItem {
  id: string;
  userName: string;
  client: string;
  deviceName: string;
  appVersion: string;
  lastActivityDate: string;
  nowPlaying: {
    name: string;
    seriesName: string;
    type: string;
    playMethod: string;
    positionTicks: number;
    runTimeTicks: number;
    isPaused: boolean;
  } | null;
}

export interface AdminLogFile {
  name: string;
  dateModified: string;
  size: number;
}

export interface LibraryLatestSection {
  libraryId: string;
  libraryName: string;
  collectionType?: string;
  items: EmbyItem[];
}

export type PlayerMode = 'direct' | 'remux' | '1080p8m' | '1080p4m' | '720p4m';

export interface CodecSupportStatus {
  id: string;
  label: string;
  category: 'video' | 'audio' | 'container';
  canPlayType: string;
  mediaCapabilitiesSupported: boolean | null;
  mediaCapabilitiesSmooth: boolean | null;
  mediaCapabilitiesPowerEfficient: boolean | null;
  supported: boolean;
  hardwareHint: 'hardware' | 'software' | 'unsupported';
}

export interface ClientProbeResult {
  probedAt: string;
  userAgent: string;
  browserName: string;
  chromiumVersion: string | null;
  platform: string;
  screenWidth: number;
  screenHeight: number;
  devicePixelRatio: number;
  hardwareConcurrency: number;
  isSecureContext: boolean;
  apis: {
    mediaCapabilities: boolean;
    mediaSource: boolean;
    webCodecs: boolean;
    sharedArrayBuffer: boolean;
    wakeLock: boolean;
    fullscreen: boolean;
  };
  codecs: Record<string, CodecSupportStatus>;
}

export interface CompatibilityAssessment {
  compatible: boolean;
  level: 'direct' | 'audio_remux' | 'transcode';
  reasons: string[];
  warnings: string[];
  recommendedMode: PlayerMode;
}

export interface ServerDiagProbeResult {
  ok: boolean;
  timestamp: string;
  authenticated: boolean;
  clientIp: string;
  userAgent: string;
  emby: {
    ok: boolean;
    latencyMs?: number;
    serverName?: string;
    version?: string;
    error?: string;
  };
  strmService: {
    ok: boolean;
    skipped?: boolean;
    reason?: string;
    status?: number;
    latencyMs?: number;
    error?: string;
  };
  directStream: {
    ok: boolean;
    skipped?: boolean;
    reason?: string;
    sampleName?: string;
    resolve302Ms?: number;
    cdnStatus?: number;
    cdnHost?: string;
    rangeLatencyMs?: number;
    rangeBytes?: number;
    acceptRanges?: string;
    error?: string;
  } | null;
}

export type PreferredSourceType = 'strm' | 'local';
export type SubtitleLangPref = 'zh' | 'zh_en' | 'en' | 'ja' | 'default' | 'off';
export type AudioLangPref = 'default' | 'zh' | 'en' | 'ja' | 'ko';
export type SkipMarkerMode = 'auto' | 'prompt' | 'off';
export type DanmuSourceMode = 'server' | 'custom' | 'off';
export type DanmuDedupWindowSec = 5 | 10 | 20;

export interface MediaMarkers {
  introStartSec?: number;
  introEndSec?: number;
  creditsStartSec?: number;
}

export interface UserPreferences {
  preferredSourceType: PreferredSourceType;
  defaultSubtitleLang: SubtitleLangPref;
  defaultAudioLang: AudioLangPref;
  defaultPlaybackRate: number;
  skipIntroMode: SkipMarkerMode;
  skipCreditsMode: SkipMarkerMode;
  danmuSourceMode: DanmuSourceMode;
  customDanmuApiUrl: string;
  customDanmuApiToken: string;
  danmuEnabledByDefault: boolean;
  danmuConvertToSimplified: boolean;
  danmuDedup: boolean;
  danmuDedupWindowSec: DanmuDedupWindowSec;
  danmuBlockKeywords: string;
}

export interface ServerDefaults {
  danmuConfigured: boolean;
}

export interface DanmuDisplaySettings {
  rollingLines: 0 | 2 | 4 | 6 | 8 | 10 | 99;
  topLines: 0 | 1 | 2 | 3 | 4;
  bottomLines: 0 | 1 | 2 | 3;
  area: 0.25 | 0.5 | 0.75 | 1;
  durationSec: 13 | 10.5 | 8.5 | 6.5 | 4.5;
  syncPlaybackRate: boolean;
  fontSizePx: 16 | 20 | 24 | 28 | 32;
  opacity: 0.3 | 0.5 | 0.7 | 0.85 | 1;
  strokeWidth: 0 | 1.5 | 3 | 4.5;
  density: 'low' | 'normal' | 'full';
  showMergeCount: boolean;
}

export interface DanmuEpisode {
  episodeId: number;
  episodeTitle: string;
}

export interface DanmuAnime {
  animeId: number;
  animeTitle: string;
  type: string;
  episodes: DanmuEpisode[];
}

export interface DanmuComment {
  cid: number;
  time: number;
  mode: 1 | 4 | 5;
  color: string;
  text: string;
  repeatCount?: number;
}

export interface DanmuMatchResult {
  configured?: boolean;
  reason?: string;
  matched: {
    animeId: number;
    animeTitle: string;
    episodeId: number;
    episodeTitle: string;
  } | null;
  animes: DanmuAnime[];
}
