import type {
  AdminLogFile,
  AdminOverview,
  AdminScheduledTask,
  AdminSessionItem,
  AuthUser,
  DanmuAnime,
  DanmuComment,
  DanmuMatchResult,
  EditableMetadataPatch,
  EmbyImageInfo,
  EmbyItem,
  EmbyRemoteImageInfo,
  LibraryLatestSection,
  MediaMarkers,
  MediaSource,
  RemoteSearchResult,
  ServerDefaults,
  ServerDiagProbeResult,
  UserPreferences,
} from '../types';
import { logClientEvent } from './logger';
import { DEFAULT_USER_PREFERENCES } from './mediaSource';

const SESSION_KEY = 'velocine_deck_session_v1';
const PREFS_KEY = 'velocine_deck_prefs_v1';
const DEVICE_ID_KEY = 'velocine_device_id';
const CLIENT_NAME = 'VeloCine Deck';
const CLIENT_VERSION = '1.0.0';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface StoredSession {
  serverUrl: string;
  serverName: string;
  userId: string;
  username: string;
  accessToken: string;
  isAdmin: boolean;
  canDelete: boolean;
}

function normalizeServerUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (!/^https?:\/\//i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  return trimmed;
}

function loadSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    if (!parsed.serverUrl || !parsed.accessToken || !parsed.userId) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveSession(session: StoredSession | null): void {
  try {
    if (!session) {
      localStorage.removeItem(SESSION_KEY);
    } else {
      localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    }
  } catch {
    // ignore storage errors
  }
}

function loadPreferences(): UserPreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_USER_PREFERENCES, danmuSourceMode: 'custom' };
    const parsed = JSON.parse(raw) as Partial<UserPreferences>;
    const normalizedDanmuMode =
      parsed.danmuSourceMode === 'off' ? 'off' : 'custom';
    return {
      ...DEFAULT_USER_PREFERENCES,
      ...parsed,
      danmuSourceMode: normalizedDanmuMode,
    };
  } catch {
    return { ...DEFAULT_USER_PREFERENCES, danmuSourceMode: 'custom' };
  }
}

function savePreferences(prefs: UserPreferences): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }
}

export function getOrCreateDeviceId(): string {
  let id = localStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    id = `velocine-deck-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`;
    try {
      localStorage.setItem(DEVICE_ID_KEY, id);
    } catch {
      // ignore
    }
  }
  return id;
}

function buildAuthHeader(token?: string): string {
  const parts = [
    `MediaBrowser Client="${CLIENT_NAME}"`,
    `Device="SteamOS Handheld"`,
    `DeviceId="${getOrCreateDeviceId()}"`,
    `Version="${CLIENT_VERSION}"`,
  ];
  if (token) parts.push(`Token="${token}"`);
  return parts.join(', ');
}

function requireSession(): StoredSession {
  const s = loadSession();
  if (!s) throw new ApiError(401, '未登录 Emby 服务器');
  return s;
}

export function formatFriendlyError(err: unknown, fallback = '网络请求失败，请稍后重试'): string {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return '当前设备未连接网络，请先连接 Wi-Fi 或热点后重试';
  }
  if (err instanceof ApiError) {
    if (err.status === 0) return err.message || fallback;
    if (err.status === 401) return '登录状态已失效或账号密码错误，请重新登录';
    if (err.status === 403) return '没有访问权限，请检查 Emby 账号权限';
    if (err.status === 404) return '请求的资源不存在或已被移除';
    if (err.status >= 502 && err.status <= 504) {
      return `Emby 服务器暂时无法响应（HTTP ${err.status}），请稍后重试`;
    }
    return err.message || `请求失败（HTTP ${err.status}）`;
  }
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();
  if (
    lower.includes('aborterror') ||
    lower.includes('aborted') ||
    lower.includes('timeout') ||
    lower.includes('timed out')
  ) {
    return '连接服务器超时，请检查当前网络信号或 Emby 服务是否在线';
  }
  if (
    lower.includes('load failed') ||
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network request failed') ||
    lower.includes('err_network') ||
    lower.includes('err_internet_disconnected')
  ) {
    return '无法连接到服务器，请检查网络连接或服务器地址是否可达';
  }
  return raw || fallback;
}

async function fetchWithFriendlyNetworkError(
  url: string,
  init: RequestInit = {},
  timeoutMs = 15_000,
  serviceLabel = 'Emby 服务器'
): Promise<Response> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new ApiError(0, '当前设备未连接网络，请先连接 Wi-Fi 或热点后重试');
  }
  const externalSignal = init.signal;
  if (externalSignal?.aborted) {
    throw new DOMException('Request aborted', 'AbortError');
  }
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  let timedOut = false;
  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (externalSignal?.aborted && !timedOut) {
      throw new DOMException('Request aborted', 'AbortError');
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      logClientEvent('warn', 'network', `Offline while requesting ${serviceLabel}: ${url}`);
      throw new ApiError(0, '当前设备未连接网络，请先连接 Wi-Fi 或热点后重试');
    }
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    const isAbort =
      timedOut || (err instanceof DOMException && err.name === 'AbortError') || msg.includes('abort');
    logClientEvent(
      'error',
      'network',
      `${serviceLabel} request failed (${isAbort ? 'timeout' : msg || 'unknown'}): ${url}`
    );
    if (isAbort) {
      throw new ApiError(0, `连接${serviceLabel}超时，请检查当前网络信号`);
    }
    throw new ApiError(0, `无法连接到${serviceLabel}，请检查网络连接或地址是否可达`);
  } finally {
    window.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

async function embyFetch<T>(
  path: string,
  init: RequestInit = {},
  explicitSession?: { serverUrl: string; accessToken?: string }
): Promise<T> {
  const session = explicitSession ?? requireSession();
  const url = `${session.serverUrl}${path.startsWith('/') ? path : `/${path}`}`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Emby-Authorization': buildAuthHeader(session.accessToken),
    ...(session.accessToken ? { 'X-Emby-Token': session.accessToken } : {}),
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    ...(init.headers as Record<string, string> | undefined),
  };

  const res = await fetchWithFriendlyNetworkError(url, { ...init, headers }, 15_000, 'Emby 服务器');
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new ApiError(res.status, text || `HTTP ${res.status}`);
  }
  if (res.status === 204) return undefined as T;
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    return (await res.text()) as unknown as T;
  }
  return (await res.json()) as T;
}

export function getActiveSessionInfo(): { serverUrl: string; accessToken: string } | null {
  const s = loadSession();
  if (!s) return null;
  return { serverUrl: s.serverUrl, accessToken: s.accessToken };
}

export function getEmbyImageUrl(
  itemId: string,
  imageType: 'Primary' | 'Backdrop' | 'Thumb' | 'Logo' = 'Primary',
  maxWidth = 480,
  tag?: string,
  bust?: number | string
): string {
  const s = loadSession();
  if (!s) return '';
  const qs = new URLSearchParams({
    maxWidth: String(maxWidth),
    quality: '88',
    api_key: s.accessToken,
  });
  if (tag) qs.set('tag', tag);
  if (bust !== undefined && bust !== '') qs.set('v', String(bust));
  return `${s.serverUrl}/emby/Items/${encodeURIComponent(itemId)}/Images/${imageType}?${qs}`;
}

export function getRemoteImageProxyUrl(remoteUrl: string): string {
  return remoteUrl;
}

export function formatTicks(ticks?: number): string {
  if (!ticks || ticks <= 0) return '';
  const totalSec = Math.floor(ticks / 10_000_000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function mapEmbyMediaSource(itemId: string, ms: any, session: StoredSession): MediaSource {
  const streams: any[] = Array.isArray(ms.MediaStreams) ? ms.MediaStreams : [];
  const videoRaw = streams.find((s) => s.Type === 'Video');
  const audioStreams = streams
    .filter((s) => s.Type === 'Audio')
    .map((s) => ({
      index: s.Index,
      type: 'Audio' as const,
      codec: s.Codec || '',
      language: s.Language || '',
      title: s.Title || s.Codec || `音轨 ${s.Index}`,
      displayTitle: s.DisplayTitle || s.Title || s.Codec || `音轨 ${s.Index}`,
      channels: s.Channels,
      isDefault: Boolean(s.IsDefault),
    }));
  const subtitleStreams = streams
    .filter((s) => s.Type === 'Subtitle')
    .map((s) => {
      const codec = (s.Codec || '').toLowerCase();
      const isGraphical = ['pgs', 'pgssub', 'dvdsub', 'vobsub', 'hdmv_pgs_subtitle'].includes(codec);
      return {
        index: s.Index,
        type: 'Subtitle' as const,
        codec: s.Codec || '',
        language: s.Language || '',
        title: s.Title || s.Codec || `字幕 ${s.Index}`,
        displayTitle: s.DisplayTitle || s.Title || s.Codec || `字幕 ${s.Index}`,
        isExternal: Boolean(s.IsExternal),
        isTextSubtitleStream: Boolean(s.IsTextSubtitleStream),
        isGraphical,
        isDefault: Boolean(s.IsDefault),
        isForced: Boolean(s.IsForced),
        vttUrl: `${session.serverUrl}/emby/Videos/${encodeURIComponent(itemId)}/${encodeURIComponent(ms.Id)}/Subtitles/${s.Index}/Stream.vtt?api_key=${encodeURIComponent(session.accessToken)}`,
      };
    });

  const isStrm =
    (typeof ms.Path === 'string' && /\.strm$/i.test(ms.Path)) ||
    Boolean(ms.IsRemote) ||
    ms.Protocol === 'Http';
  const ext = (ms.Container || 'mp4').split(',')[0];
  // Always stream through the active Emby server endpoint so STRM 302 proxies (OneStrm / CloudDrive2 /
  // emby2Alist) resolve to a publicly reachable CDN URL on both LAN and external networks.
  // Never pass raw ms.Path directly because STRM targets often point to LAN-only IPs (e.g. 192.168.x.x).
  const directStreamUrl = `${session.serverUrl}/emby/Videos/${encodeURIComponent(itemId)}/stream.${encodeURIComponent(ext)}?Static=true&MediaSourceId=${encodeURIComponent(ms.Id)}&api_key=${encodeURIComponent(session.accessToken)}`;

  const hlsMasterBaseUrl = `${session.serverUrl}/emby/Videos/${encodeURIComponent(itemId)}/master.m3u8?DeviceId=${encodeURIComponent(getOrCreateDeviceId())}&MediaSourceId=${encodeURIComponent(ms.Id)}&api_key=${encodeURIComponent(session.accessToken)}`;

  return {
    id: ms.Id,
    name: ms.Name || '',
    path: ms.Path || '',
    container: ms.Container || '',
    size: ms.Size,
    bitrate: ms.Bitrate,
    runTimeTicks: ms.RunTimeTicks,
    isStrm,
    protocol: ms.Protocol || (isStrm ? 'Http' : 'File'),
    defaultAudioStreamIndex: ms.DefaultAudioStreamIndex,
    defaultSubtitleStreamIndex: ms.DefaultSubtitleStreamIndex,
    videoStream: videoRaw
      ? {
          index: videoRaw.Index,
          type: 'Video',
          codec: videoRaw.Codec || '',
          profile: videoRaw.Profile || '',
          bitDepth: videoRaw.BitDepth,
          width: videoRaw.Width || 0,
          height: videoRaw.Height || 0,
          bitRate: videoRaw.BitRate,
          frameRate: videoRaw.AverageFrameRate || videoRaw.RealFrameRate,
          videoRange: videoRaw.VideoRange,
          videoRangeType: videoRaw.VideoRangeType,
        }
      : null,
    audioStreams,
    subtitleStreams,
    directStreamUrl,
    hlsMasterBaseUrl,
  };
}

function getDanmuConfig(): { baseUrl: string; token: string } | null {
  const prefs = loadPreferences();
  const rawUrl = prefs.customDanmuApiUrl?.trim().replace(/\/+$/, '') || '';
  if (!rawUrl) return null;
  return { baseUrl: rawUrl, token: prefs.customDanmuApiToken?.trim() || '' };
}

async function danmuFetch<T>(
  path: string,
  override?: { url: string; token?: string }
): Promise<T> {
  const cfg = override
    ? { baseUrl: override.url.trim().replace(/\/+$/, ''), token: override.token?.trim() || '' }
    : getDanmuConfig();
  if (!cfg || !cfg.baseUrl) {
    throw new ApiError(400, '尚未配置弹幕 API 地址');
  }
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const fullUrl = cfg.token ? `${cfg.baseUrl}/${encodeURIComponent(cfg.token)}${cleanPath}` : `${cfg.baseUrl}${cleanPath}`;
  const res = await fetchWithFriendlyNetworkError(
    fullUrl,
    { headers: { Accept: 'application/json' } },
    15_000,
    '弹幕服务'
  );
  if (!res.ok) throw new ApiError(res.status, `弹幕接口 HTTP ${res.status}`);
  return (await res.json()) as T;
}

function extractSessionUser(s: StoredSession): AuthUser {
  return {
    id: s.userId,
    name: s.username,
    serverName: s.serverName,
    serverUrl: s.serverUrl,
    isCustomServer: true,
    isAdmin: s.isAdmin,
    canDelete: s.canDelete,
  };
}

const ITEM_FIELDS = 'Overview,Genres,CommunityRating,OfficialRating,ProductionYear,RunTimeTicks,UserData,MediaSources,ParentBackdropItemId,ParentBackdropImageTags,ParentThumbItemId,ParentThumbImageTag,SeriesPrimaryImageTag,ImageTags,BackdropImageTags,Path';

export const api = {
  getServerInfo: async (serverUrl?: string) => {
    const clean = normalizeServerUrl(serverUrl || loadSession()?.serverUrl || '');
    if (!clean) {
      return {
        ok: false,
        configured: false,
        serverName: '请填写 Emby 服务器',
        version: '',
        isCustom: true,
        serverUrl: '',
      };
    }
    const info = await embyFetch<{ ServerName?: string; Version?: string }>(
      '/emby/System/Info/Public',
      { method: 'GET' },
      { serverUrl: clean }
    );
    return {
      ok: true,
      configured: true,
      serverName: info.ServerName || 'Emby Server',
      version: info.Version || '',
      isCustom: true,
      serverUrl: clean,
    };
  },

  getMe: async () => {
    const s = loadSession();
    if (!s) {
      return { authenticated: false, user: null as unknown as AuthUser };
    }
    return { authenticated: true, user: extractSessionUser(s) };
  },

  login: async (username: string, password: string, serverUrl?: string) => {
    const cleanUrl = normalizeServerUrl(serverUrl || '');
    if (!cleanUrl) throw new ApiError(400, '请先填写 Emby 服务器地址');

    const auth = await embyFetch<{
      User: { Id: string; Name: string; Policy?: { IsAdministrator?: boolean; EnableContentDeletion?: boolean } };
      AccessToken: string;
    }>(
      '/emby/Users/AuthenticateByName',
      {
        method: 'POST',
        body: JSON.stringify({ Username: username.trim(), Pw: password }),
      },
      { serverUrl: cleanUrl }
    );

    let serverName = 'Emby Server';
    try {
      const pub = await embyFetch<{ ServerName?: string }>(
        '/emby/System/Info/Public',
        { method: 'GET' },
        { serverUrl: cleanUrl }
      );
      if (pub.ServerName) serverName = pub.ServerName;
    } catch {
      // ignore
    }

    const session: StoredSession = {
      serverUrl: cleanUrl,
      serverName,
      userId: auth.User.Id,
      username: auth.User.Name,
      accessToken: auth.AccessToken,
      isAdmin: Boolean(auth.User.Policy?.IsAdministrator),
      canDelete: Boolean(auth.User.Policy?.IsAdministrator || auth.User.Policy?.EnableContentDeletion),
    };
    saveSession(session);
    return { user: extractSessionUser(session) };
  },

  logout: async () => {
    saveSession(null);
    return { ok: true };
  },

  getHome: async () => {
    const s = requireSession();
    const [viewsRes, resumeRes, nextUpRes, latestRes] = await Promise.all([
      embyFetch<{ Items: EmbyItem[] }>(`/emby/Users/${encodeURIComponent(s.userId)}/Views`),
      embyFetch<{ Items: EmbyItem[] }>(
        `/emby/Users/${encodeURIComponent(s.userId)}/Items/Resume?Recursive=true&Limit=16&Fields=${ITEM_FIELDS}&MediaTypes=Video`
      ),
      embyFetch<{ Items: EmbyItem[] }>(
        `/emby/Shows/NextUp?UserId=${encodeURIComponent(s.userId)}&Limit=16&Fields=${ITEM_FIELDS}`
      ),
      embyFetch<EmbyItem[]>(
        `/emby/Users/${encodeURIComponent(s.userId)}/Items/Latest?Limit=24&Fields=${ITEM_FIELDS}`
      ),
    ]);

    const views = viewsRes.Items || [];
    const latest = Array.isArray(latestRes) ? latestRes : [];

    const latestByLibrary: LibraryLatestSection[] = await Promise.all(
      views
        .filter((v) => v.CollectionType === 'movies' || v.CollectionType === 'tvshows' || !v.CollectionType)
        .slice(0, 6)
        .map(async (lib) => {
          try {
            const list = await embyFetch<EmbyItem[]>(
              `/emby/Users/${encodeURIComponent(s.userId)}/Items/Latest?ParentId=${encodeURIComponent(lib.Id)}&Limit=16&Fields=${ITEM_FIELDS}`
            );
            return {
              libraryId: lib.Id,
              libraryName: lib.Name,
              items: Array.isArray(list) ? list : [],
            };
          } catch {
            return { libraryId: lib.Id, libraryName: lib.Name, items: [] };
          }
        })
    );

    return {
      views,
      resume: resumeRes.Items || [],
      nextUp: nextUpRes.Items || [],
      latest,
      latestByLibrary: latestByLibrary.filter((sec) => sec.items.length > 0),
    };
  },

  getLibraryItems: (
    libraryId: string,
    params: {
      searchTerm?: string;
      includeItemTypes?: string;
      sortBy?: string;
      sortOrder?: string;
      startIndex?: number;
      limit?: number;
    } = {}
  ) => {
    const s = requireSession();
    const qs = new URLSearchParams({
      Recursive: 'true',
      Fields: ITEM_FIELDS,
      IncludeItemTypes: params.includeItemTypes || 'Movie,Series',
    });
    if (libraryId !== 'all') qs.set('ParentId', libraryId);
    if (params.searchTerm) qs.set('SearchTerm', params.searchTerm);
    if (params.sortBy) qs.set('SortBy', params.sortBy);
    if (params.sortOrder) qs.set('SortOrder', params.sortOrder);
    if (params.startIndex !== undefined) qs.set('StartIndex', String(params.startIndex));
    if (params.limit !== undefined) qs.set('Limit', String(params.limit));
    return embyFetch<{ Items: EmbyItem[]; TotalRecordCount: number }>(
      `/emby/Users/${encodeURIComponent(s.userId)}/Items?${qs}`
    );
  },

  search: (q: string) =>
    api.getLibraryItems('all', {
      searchTerm: q,
      includeItemTypes: 'Movie,Series,Episode',
      limit: 48,
    }),

  getItem: (itemId: string) => {
    const s = requireSession();
    return embyFetch<EmbyItem>(
      `/emby/Users/${encodeURIComponent(s.userId)}/Items/${encodeURIComponent(itemId)}?Fields=${ITEM_FIELDS}`
    );
  },

  getSeasons: async (seriesId: string) => {
    const s = requireSession();
    const res = await embyFetch<{ Items: EmbyItem[] }>(
      `/emby/Shows/${encodeURIComponent(seriesId)}/Seasons?UserId=${encodeURIComponent(s.userId)}&Fields=PrimaryImageAspectRatio,Overview,UserData`
    );
    return res.Items || [];
  },

  getEpisodes: async (seriesId: string, seasonId?: string) => {
    const s = requireSession();
    const qs = new URLSearchParams({
      UserId: s.userId,
      Fields: ITEM_FIELDS,
    });
    if (seasonId) qs.set('SeasonId', seasonId);
    const res = await embyFetch<{ Items: EmbyItem[] }>(
      `/emby/Shows/${encodeURIComponent(seriesId)}/Episodes?${qs}`
    );
    return res.Items || [];
  },

  getPlaybackInfo: async (itemId: string) => {
    const s = requireSession();
    const [res, itemChapters] = await Promise.all([
      embyFetch<{ PlaySessionId?: string; MediaSources?: any[] }>(
        `/emby/Items/${encodeURIComponent(itemId)}/PlaybackInfo?UserId=${encodeURIComponent(s.userId)}`,
        {
          method: 'POST',
          body: JSON.stringify({
            DeviceProfile: {
              MaxStreamingBitrate: 140_000_000,
              DirectPlayProfiles: [{ Type: 'Video' }],
            },
          }),
        }
      ),
      embyFetch<{ Chapters?: Array<{ MarkerType?: string; StartPositionTicks?: number; Name?: string }> }>(
        `/emby/Users/${encodeURIComponent(s.userId)}/Items/${encodeURIComponent(itemId)}?Fields=Chapters`
      ).catch(() => null),
    ]);
    const sources = (res.MediaSources || []).map((ms) => mapEmbyMediaSource(itemId, ms, s));
    let markers: MediaMarkers | null = null;
    const chapters = itemChapters?.Chapters;
    if (Array.isArray(chapters) && chapters.length > 0) {
      const m: MediaMarkers = {};
      for (const ch of chapters) {
        const sec = typeof ch.StartPositionTicks === 'number' ? ch.StartPositionTicks / 10_000_000 : undefined;
        if (sec === undefined) continue;
        const mt = (ch.MarkerType || '').toLowerCase();
        const name = (ch.Name || '').toLowerCase();
        if (mt === 'introstart' || (!mt && /^(intro|片头|op)\b/.test(name))) {
          if (m.introStartSec === undefined) m.introStartSec = sec;
        } else if (mt === 'introend') {
          if (m.introEndSec === undefined) m.introEndSec = sec;
        } else if (mt === 'creditsstart' || (!mt && /^(credits|outro|片尾|ed)\b/.test(name))) {
          if (m.creditsStartSec === undefined) m.creditsStartSec = sec;
        }
      }
      if (
        (m.introStartSec !== undefined && m.introEndSec !== undefined && m.introEndSec > m.introStartSec) ||
        m.creditsStartSec !== undefined
      ) {
        markers = m;
      }
    }
    return {
      playSessionId: res.PlaySessionId || `${Date.now()}`,
      mediaSources: sources,
      markers,
    };
  },

  reportProgress: async (payload: {
    kind: 'start' | 'progress' | 'stop';
    itemId: string;
    mediaSourceId?: string;
    positionTicks: number;
    isPaused?: boolean;
    playMethod?: 'DirectPlay' | 'DirectStream' | 'Transcode';
    playSessionId?: string;
  }) => {
    const path =
      payload.kind === 'start'
        ? '/emby/Sessions/Playing'
        : payload.kind === 'stop'
          ? '/emby/Sessions/Playing/Stopped'
          : '/emby/Sessions/Playing/Progress';
    await embyFetch(path, {
      method: 'POST',
      body: JSON.stringify({
        ItemId: payload.itemId,
        MediaSourceId: payload.mediaSourceId,
        PositionTicks: Math.floor(payload.positionTicks || 0),
        IsPaused: Boolean(payload.isPaused),
        PlayMethod: payload.playMethod || 'DirectPlay',
        PlaySessionId: payload.playSessionId || '',
      }),
    }).catch(() => {});
    return { ok: true };
  },

  diagProbe: async (_itemId?: string): Promise<ServerDiagProbeResult> => {
    const s = loadSession();
    if (!s) {
      return {
        ok: false,
        timestamp: new Date().toISOString(),
        authenticated: false,
        clientIp: 'local',
        userAgent: navigator.userAgent || '',
        emby: { ok: false, error: '未登录' },
        strmService: { ok: true, skipped: true, reason: '客户端直连模式（无需独立 STRM 服务）' },
        directStream: null,
      };
    }
    const t0 = performance.now();
    let embyOk = false;
    let embyLatency = 0;
    let embyError: string | undefined;
    let serverName: string | undefined;
    let version: string | undefined;
    try {
      const info = await embyFetch<{ ServerName?: string; Version?: string }>(
        '/emby/System/Info/Public',
        { method: 'GET' },
        { serverUrl: s.serverUrl }
      );
      embyOk = true;
      embyLatency = Math.round(performance.now() - t0);
      serverName = info?.ServerName;
      version = info?.Version;
    } catch (err) {
      embyOk = false;
      embyError = err instanceof Error ? err.message : '连接失败';
    }
    return {
      ok: embyOk,
      timestamp: new Date().toISOString(),
      authenticated: true,
      clientIp: 'local',
      userAgent: navigator.userAgent || '',
      emby: {
        ok: embyOk,
        latencyMs: embyOk ? embyLatency : undefined,
        serverName,
        version,
        error: embyError,
      },
      strmService: {
        ok: true,
        skipped: true,
        reason: '掌机直连模式（由 libmpv 直接解析并播放 Emby / STRM 302 直链）',
      },
      directStream: null,
    };
  },

  getPreferences: async () => {
    const preferences = loadPreferences();
    const serverDefaults: ServerDefaults = {
      danmuConfigured: Boolean(preferences.customDanmuApiUrl?.trim()),
    };
    return { preferences, serverDefaults };
  },

  updatePreferences: async (patch: Partial<UserPreferences>) => {
    const merged = { ...loadPreferences(), ...patch };
    const next: UserPreferences = {
      ...merged,
      danmuSourceMode: merged.danmuSourceMode === 'off' ? 'off' : 'custom',
    };
    savePreferences(next);
    const serverDefaults: ServerDefaults = {
      danmuConfigured: Boolean(next.customDanmuApiUrl?.trim()),
    };
    return { preferences: next, serverDefaults };
  },

  testDanmu: async (payload: { mode: 'server' | 'custom'; url?: string; token?: string }) => {
    const t0 = performance.now();
    try {
      await danmuFetch('/api/v2/search/anime?keyword=test', {
        url: payload.url || '',
        token: payload.token,
      });
      return { ok: true, status: 200, latencyMs: Math.round(performance.now() - t0) };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : '连接失败',
      };
    }
  },

  searchDanmu: async (keyword: string) => {
    try {
      const res = await danmuFetch<{ animes?: DanmuAnime[] }>(
        `/api/v2/search/anime?keyword=${encodeURIComponent(keyword)}`
      );
      return { animes: res.animes || [] };
    } catch {
      return { animes: [] };
    }
  },

  autoMatchDanmu: async (params: {
    title: string;
    seriesName?: string;
    season?: number;
    episode?: number;
    year?: number;
  }): Promise<DanmuMatchResult> => {
    const cfg = getDanmuConfig();
    if (!cfg) {
      return { configured: false, reason: '尚未配置弹幕 API', matched: null, animes: [] };
    }
    const keyword = params.seriesName || params.title;
    try {
      const res = await api.searchDanmu(keyword);
      const anime = res.animes[0];
      if (!anime || !anime.episodes?.length) {
        return { configured: true, matched: null, animes: res.animes };
      }
      const epIdx = Math.max(0, (params.episode || 1) - 1);
      const ep = anime.episodes[epIdx] || anime.episodes[0];
      return {
        configured: true,
        matched: {
          animeId: anime.animeId,
          animeTitle: anime.animeTitle,
          episodeId: ep.episodeId,
          episodeTitle: ep.episodeTitle,
        },
        animes: res.animes,
      };
    } catch {
      return { configured: true, matched: null, animes: [] };
    }
  },

  getDanmuComments: async (episodeId: number | string, simplified?: boolean) => {
    try {
      const chConvert = simplified === false ? 0 : 1;
      const res = await danmuFetch<{ comments?: Array<{ cid?: number; p?: string; m?: string }> }>(
        `/api/v2/comment/${encodeURIComponent(String(episodeId))}?withRelated=true&chConvert=${chConvert}`
      );
      const comments: DanmuComment[] = (res.comments || []).map((c, idx) => {
        const parts = (c.p || '').split(',');
        const time = Number(parts[0] || 0);
        const rawMode = Number(parts[1] || 1);
        const mode: 1 | 4 | 5 = rawMode === 4 ? 4 : rawMode === 5 ? 5 : 1;
        const colorNum = Number(parts[2] || 16777215);
        return {
          cid: Number(c.cid ?? idx),
          time,
          mode,
          color: `#${colorNum.toString(16).padStart(6, '0')}`,
          text: c.m || '',
        };
      });
      return {
        episodeId: String(episodeId),
        count: comments.length,
        cached: false,
        comments,
      };
    } catch {
      return { episodeId: String(episodeId), count: 0, cached: false, comments: [] };
    }
  },

  setItemPlayed: async (itemId: string, played: boolean) => {
    const s = requireSession();
    const userData = await embyFetch<any>(
      `/emby/Users/${encodeURIComponent(s.userId)}/PlayedItems/${encodeURIComponent(itemId)}`,
      { method: played ? 'POST' : 'DELETE' }
    );
    return { ok: true, userData };
  },

  setItemFavorite: async (itemId: string, favorite: boolean) => {
    const s = requireSession();
    const userData = await embyFetch<any>(
      `/emby/Users/${encodeURIComponent(s.userId)}/FavoriteItems/${encodeURIComponent(itemId)}`,
      { method: favorite ? 'POST' : 'DELETE' }
    );
    return { ok: true, userData };
  },

  deleteItem: async (itemId: string) => {
    await embyFetch(`/emby/Items/${encodeURIComponent(itemId)}`, { method: 'DELETE' });
    return { ok: true };
  },

  updateItemMetadata: async (itemId: string, patch: EditableMetadataPatch) => {
    const s = requireSession();
    // Emby POST /Items/{Id} requires the full BaseItemDto; fetch existing item and merge patch safely.
    const existing = await embyFetch<Record<string, any>>(
      `/emby/Users/${encodeURIComponent(s.userId)}/Items/${encodeURIComponent(itemId)}`
    );
    const merged = {
      ...existing,
      ...patch,
      ProviderIds: patch.ProviderIds
        ? { ...(existing?.ProviderIds || {}), ...patch.ProviderIds }
        : existing?.ProviderIds,
    };
    await embyFetch(`/emby/Items/${encodeURIComponent(itemId)}`, {
      method: 'POST',
      body: JSON.stringify(merged),
    });
    return { ok: true };
  },

  refreshItem: async (
    itemId: string,
    options: { mode?: 'Default' | 'FullRefresh'; replaceMetadata?: boolean; replaceImages?: boolean } = {}
  ) => {
    const qs = new URLSearchParams({
      MetadataRefreshMode: options.mode || 'Default',
      ImageRefreshMode: options.mode || 'Default',
      ReplaceAllMetadata: String(Boolean(options.replaceMetadata)),
      ReplaceAllImages: String(Boolean(options.replaceImages)),
    });
    await embyFetch(`/emby/Items/${encodeURIComponent(itemId)}/Refresh?${qs}`, {
      method: 'POST',
    });
    return { ok: true };
  },

  identifySearch: async (
    _itemId: string,
    payload: {
      itemType: string;
      name?: string;
      year?: number;
      tmdbId?: string;
      tvdbId?: string;
      imdbId?: string;
    }
  ) => {
    const endpoint = payload.itemType === 'Series' ? 'Series' : 'Movie';
    const results = await embyFetch<RemoteSearchResult[]>(
      `/emby/Items/RemoteSearch/${endpoint}`,
      {
        method: 'POST',
        body: JSON.stringify({
          SearchInfo: {
            Name: payload.name,
            Year: payload.year,
            ProviderIds: {
              ...(payload.tmdbId ? { Tmdb: payload.tmdbId } : {}),
              ...(payload.tvdbId ? { Tvdb: payload.tvdbId } : {}),
              ...(payload.imdbId ? { Imdb: payload.imdbId } : {}),
            },
          },
        }),
      }
    );
    return { results: Array.isArray(results) ? results : [] };
  },

  identifyApply: async (itemId: string, result: RemoteSearchResult, replaceAllImages = false) => {
    await embyFetch(
      `/emby/Items/RemoteSearch/Apply/${encodeURIComponent(itemId)}?ReplaceAllImages=${replaceAllImages}`,
      {
        method: 'POST',
        body: JSON.stringify(result),
      }
    );
    return { ok: true };
  },

  getItemImages: async (itemId: string) => {
    const images = await embyFetch<EmbyImageInfo[]>(
      `/emby/Items/${encodeURIComponent(itemId)}/Images`
    );
    return { images: Array.isArray(images) ? images : [] };
  },

  getRemoteImages: async (itemId: string, type: string, startIndex = 0, limit = 24) => {
    const qs = new URLSearchParams({
      Type: type,
      StartIndex: String(startIndex),
      Limit: String(limit),
    });
    return embyFetch<{ Images: EmbyRemoteImageInfo[]; TotalRecordCount: number; Providers: string[] }>(
      `/emby/Items/${encodeURIComponent(itemId)}/RemoteImages?${qs}`
    );
  },

  downloadRemoteImage: async (itemId: string, type: string, imageUrl: string, providerName?: string) => {
    const qs = new URLSearchParams({ Type: type, ImageUrl: imageUrl });
    if (providerName) qs.set('ProviderName', providerName);
    await embyFetch(`/emby/Items/${encodeURIComponent(itemId)}/RemoteImages/Download?${qs}`, {
      method: 'POST',
    });
    return { ok: true };
  },

  uploadItemImage: async (itemId: string, type: string, contentType: string, base64: string) => {
    await embyFetch(`/emby/Items/${encodeURIComponent(itemId)}/Images/${encodeURIComponent(type)}`, {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body: base64,
    });
    return { ok: true };
  },

  deleteItemImage: async (itemId: string, type: string, index?: number) => {
    const suffix = index !== undefined ? `/${index}` : '';
    await embyFetch(
      `/emby/Items/${encodeURIComponent(itemId)}/Images/${encodeURIComponent(type)}${suffix}`,
      { method: 'DELETE' }
    );
    return { ok: true };
  },

  getAdminOverview: async (): Promise<AdminOverview> => {
    const [info, plugins, views] = await Promise.all([
      embyFetch<any>('/emby/System/Info'),
      embyFetch<any[]>('/emby/Plugins').catch(() => []),
      embyFetch<any[]>('/emby/Library/VirtualFolders'),
    ]);
    return {
      systemInfo: {
        serverName: info?.ServerName || 'Emby',
        version: info?.Version || '',
        operatingSystem: info?.OperatingSystem || '',
        hasUpdateAvailable: Boolean(info?.HasUpdateAvailable),
        id: info?.Id || '',
      },
      plugins: (Array.isArray(plugins) ? plugins : []).map((p) => ({
        id: p?.Id || p?.Name || '',
        name: p?.Name || '',
        version: p?.Version || '',
        description: p?.Description || '',
      })),
      libraries: (Array.isArray(views) ? views : []).map((v) => ({
        itemId: v?.ItemId || v?.Id || v?.Name || '',
        name: v?.Name || '',
        collectionType: v?.CollectionType || 'mixed',
        locations: Array.isArray(v?.Locations) ? v.Locations : [],
        refreshProgress: typeof v?.RefreshProgress === 'number' ? v.RefreshProgress : null,
        refreshStatus: v?.RefreshStatus || 'Idle',
      })),
    };
  },

  refreshAllLibraries: async () => {
    await embyFetch('/emby/Library/Refresh', { method: 'POST' });
    return { ok: true };
  },

  getAdminTasks: async () => {
    const raw = await embyFetch<any[]>('/emby/ScheduledTasks');
    const tasks: AdminScheduledTask[] = (Array.isArray(raw) ? raw : []).map((t) => ({
      id: t?.Id || '',
      name: t?.Name || '',
      category: t?.Category || '其他',
      description: t?.Description || '',
      state: t?.State || 'Idle',
      progress: typeof t?.CurrentProgressPercentage === 'number' ? t.CurrentProgressPercentage : null,
      lastExecution: t?.LastExecutionResult
        ? {
            status: t.LastExecutionResult.Status || '',
            endTimeUtc: t.LastExecutionResult.EndTimeUtc,
            errorMessage: t.LastExecutionResult.ErrorMessage,
          }
        : null,
    }));
    return { tasks };
  },

  startAdminTask: async (taskId: string) => {
    await embyFetch(`/emby/ScheduledTasks/Running/${encodeURIComponent(taskId)}`, { method: 'POST' });
    return { ok: true };
  },

  stopAdminTask: async (taskId: string) => {
    await embyFetch(`/emby/ScheduledTasks/Running/${encodeURIComponent(taskId)}`, { method: 'DELETE' });
    return { ok: true };
  },

  getAdminSessions: async () => {
    const raw = await embyFetch<any[]>('/emby/Sessions');
    const sessions: AdminSessionItem[] = (Array.isArray(raw) ? raw : []).map((sess) => ({
      id: sess?.Id || '',
      userName: sess?.UserName || '访客',
      client: sess?.Client || '',
      deviceName: sess?.DeviceName || '',
      appVersion: sess?.ApplicationVersion || '',
      lastActivityDate: sess?.LastActivityDate || '',
      nowPlaying: sess?.NowPlayingItem
        ? {
            name: sess.NowPlayingItem.Name || '',
            seriesName: sess.NowPlayingItem.SeriesName || '',
            type: sess.NowPlayingItem.Type || '',
            playMethod: sess?.PlayState?.PlayMethod || 'DirectPlay',
            positionTicks: Number(sess?.PlayState?.PositionTicks || 0),
            runTimeTicks: Number(sess.NowPlayingItem.RunTimeTicks || 0),
            isPaused: Boolean(sess?.PlayState?.IsPaused),
          }
        : null,
    }));
    return { sessions };
  },

  stopAdminSession: async (sessionId: string) => {
    await embyFetch(`/emby/Sessions/${encodeURIComponent(sessionId)}/Playing/Stop`, { method: 'POST' });
    return { ok: true };
  },

  getAdminLogs: async (signal?: AbortSignal) => {
    const raw = await embyFetch<any[]>('/emby/System/Logs', { signal });
    const logs: AdminLogFile[] = (Array.isArray(raw) ? raw : []).map((l) => ({
      name: l?.Name || '',
      dateModified: l?.DateModified || '',
      size: Number(l?.Size || 0),
    }));
    return { logs };
  },

  getAdminLogContent: async (
    name: string,
    opts?: { startIndex?: number; limit?: number; signal?: AbortSignal }
  ): Promise<{
    name: string;
    content: string;
    lineCount: number;
    totalLines: number | null;
    startIndex: number;
    hasMore: boolean;
    newestFirst: boolean;
    truncated: boolean;
  }> => {
    const startIndex = Math.max(0, opts?.startIndex ?? 0);
    const limit = Math.min(500, Math.max(50, opts?.limit ?? 300));
    const redactLine = (line: string) =>
      line.replace(/((?:api_key|X-Emby-Token|token)=)([^&\s"']+)/gi, '$1***');

    // Primary path: Emby native paginated /Lines endpoint (~50 KB instead of 20+ MB full log)
    try {
      const paged = await embyFetch<{ Items?: unknown[]; TotalRecordCount?: number }>(
        `/emby/System/Logs/${encodeURIComponent(name)}/Lines?StartIndex=${startIndex}&Limit=${limit}`,
        { signal: opts?.signal }
      );
      if (paged && Array.isArray(paged.Items)) {
        const lines = paged.Items.map((l) => redactLine(String(l ?? ''))).filter(
          (l, idx, arr) => !(idx === 0 && l === '' && arr.length > 1)
        );
        const totalLines =
          typeof paged.TotalRecordCount === 'number' && paged.TotalRecordCount >= 0
            ? paged.TotalRecordCount
            : null;
        const consumed = startIndex + paged.Items.length;
        const hasMore = totalLines !== null ? consumed < totalLines : paged.Items.length >= limit;
        return {
          name,
          content: lines.join('\n'),
          lineCount: lines.length,
          totalLines,
          startIndex,
          hasMore,
          newestFirst: true,
          truncated: totalLines !== null ? totalLines > lines.length : hasMore,
        };
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      // Fall back to bounded stream tail only if server does not support /Lines
      if (!(err instanceof ApiError && (err.status === 404 || err.status === 405 || err.status === 501))) {
        throw err;
      }
    }

    // Fallback path: stream /emby/System/Logs/Log and keep only a rolling 120 KB tail
    const session = requireSession();
    const url = `${session.serverUrl}/emby/System/Logs/Log?name=${encodeURIComponent(name)}`;
    const res = await fetchWithFriendlyNetworkError(
      url,
      {
        signal: opts?.signal,
        headers: {
          Accept: 'text/plain',
          'X-Emby-Authorization': buildAuthHeader(session.accessToken),
          ...(session.accessToken ? { 'X-Emby-Token': session.accessToken } : {}),
        },
      },
      12_000,
      'Emby 服务器'
    );
    if (!res.ok) {
      throw new ApiError(res.status, `读取日志失败（HTTP ${res.status}）`);
    }

    const MAX_TAIL_BYTES = 120_000;
    const MAX_STREAM_MS = 8_000;
    let rawTail = '';
    let truncated = false;

    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let keptBytes = 0;
      let totalBytes = 0;
      const startedAt = Date.now();
      try {
        while (true) {
          if (opts?.signal?.aborted) {
            void reader.cancel().catch(() => {});
            throw new DOMException('Request aborted', 'AbortError');
          }
          if (Date.now() - startedAt > MAX_STREAM_MS) {
            truncated = true;
            void reader.cancel().catch(() => {});
            break;
          }
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          totalBytes += value.byteLength;
          chunks.push(value);
          keptBytes += value.byteLength;
          while (keptBytes > MAX_TAIL_BYTES * 2 && chunks.length > 1) {
            const removed = chunks.shift()!;
            keptBytes -= removed.byteLength;
            truncated = true;
          }
        }
      } finally {
        reader.releaseLock();
      }
      const merged = new Uint8Array(keptBytes);
      let offset = 0;
      for (const c of chunks) {
        merged.set(c, offset);
        offset += c.byteLength;
      }
      const slice =
        merged.byteLength > MAX_TAIL_BYTES
          ? merged.subarray(merged.byteLength - MAX_TAIL_BYTES)
          : merged;
      if (totalBytes > slice.byteLength) truncated = true;
      rawTail = new TextDecoder('utf-8', { fatal: false }).decode(slice);
      if (truncated) {
        const firstNl = rawTail.indexOf('\n');
        if (firstNl >= 0) rawTail = rawTail.slice(firstNl + 1);
      }
    } else {
      const full = await res.text();
      if (full.length > MAX_TAIL_BYTES) {
        truncated = true;
        rawTail = full.slice(-MAX_TAIL_BYTES);
        const firstNl = rawTail.indexOf('\n');
        if (firstNl >= 0) rawTail = rawTail.slice(firstNl + 1);
      } else {
        rawTail = full;
      }
    }

    const allLines = rawTail.split(/\r?\n/).map(redactLine);
    const capped = allLines.length > limit ? allLines.slice(-limit) : allLines;
    if (allLines.length > limit) truncated = true;
    return {
      name,
      content: capped.join('\n'),
      lineCount: capped.length,
      totalLines: null,
      startIndex: 0,
      hasMore: false,
      newestFirst: false,
      truncated,
    };
  },

  restartEmby: async () => {
    await embyFetch('/emby/System/Restart', { method: 'POST' });
    return { ok: true };
  },
};
