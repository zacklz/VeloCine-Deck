import Hls from 'hls.js';
import type {
  ClientProbeResult,
  CodecSupportStatus,
  CompatibilityAssessment,
  MediaSource,
} from '../types';
import { isTauriRuntime } from './playerBackend';

const PROBE_STORAGE_KEY = 'velocine_probe_result_v1';

interface ProbeTarget {
  id: string;
  label: string;
  category: 'video' | 'audio' | 'container';
  canPlayCandidates: string[];
  mcConfig?: MediaDecodingConfiguration;
}

const PROBE_TARGETS: ProbeTarget[] = [
  {
    id: 'h264',
    label: 'H.264 (AVC High)',
    category: 'video',
    canPlayCandidates: ['video/mp4; codecs="avc1.640028"'],
    mcConfig: {
      type: 'file',
      video: {
        contentType: 'video/mp4; codecs="avc1.640028"',
        width: 1920,
        height: 1080,
        bitrate: 10_000_000,
        framerate: 30,
      },
    },
  },
  {
    id: 'hevc8',
    label: 'H.265 (HEVC 8-bit)',
    category: 'video',
    canPlayCandidates: [
      'video/mp4; codecs="hvc1.1.6.L120.90"',
      'video/mp4; codecs="hev1.1.6.L120.90"',
    ],
    mcConfig: {
      type: 'file',
      video: {
        contentType: 'video/mp4; codecs="hvc1.1.6.L120.90"',
        width: 1920,
        height: 1080,
        bitrate: 12_000_000,
        framerate: 30,
      },
    },
  },
  {
    id: 'hevc10',
    label: 'H.265 (HEVC 10-bit)',
    category: 'video',
    canPlayCandidates: [
      'video/mp4; codecs="hev1.2.4.L150.90"',
      'video/mp4; codecs="hvc1.2.4.L150.90"',
    ],
    mcConfig: {
      type: 'file',
      video: {
        contentType: 'video/mp4; codecs="hev1.2.4.L150.90"',
        width: 3840,
        height: 2160,
        bitrate: 20_000_000,
        framerate: 24,
      },
    },
  },
  {
    id: 'vp9',
    label: 'VP9',
    category: 'video',
    canPlayCandidates: ['video/webm; codecs="vp09.00.10.08"', 'video/webm; codecs="vp9"'],
    mcConfig: {
      type: 'file',
      video: {
        contentType: 'video/webm; codecs="vp09.00.10.08"',
        width: 1920,
        height: 1080,
        bitrate: 8_000_000,
        framerate: 30,
      },
    },
  },
  {
    id: 'av1',
    label: 'AV1',
    category: 'video',
    canPlayCandidates: ['video/mp4; codecs="av01.0.08M.08"'],
    mcConfig: {
      type: 'file',
      video: {
        contentType: 'video/mp4; codecs="av01.0.08M.08"',
        width: 1920,
        height: 1080,
        bitrate: 8_000_000,
        framerate: 30,
      },
    },
  },
  {
    id: 'aac',
    label: 'AAC',
    category: 'audio',
    canPlayCandidates: ['audio/mp4; codecs="mp4a.40.2"'],
    mcConfig: {
      type: 'file',
      audio: {
        contentType: 'audio/mp4; codecs="mp4a.40.2"',
        channels: '2',
        bitrate: 192_000,
        samplerate: 48_000,
      },
    },
  },
  {
    id: 'mp3',
    label: 'MP3',
    category: 'audio',
    canPlayCandidates: ['audio/mpeg'],
    mcConfig: {
      type: 'file',
      audio: {
        contentType: 'audio/mpeg',
        channels: '2',
        bitrate: 320_000,
        samplerate: 44_100,
      },
    },
  },
  {
    id: 'opus',
    label: 'Opus',
    category: 'audio',
    canPlayCandidates: ['audio/webm; codecs="opus"'],
    mcConfig: {
      type: 'file',
      audio: {
        contentType: 'audio/webm; codecs="opus"',
        channels: '2',
        bitrate: 128_000,
        samplerate: 48_000,
      },
    },
  },
  {
    id: 'flac',
    label: 'FLAC',
    category: 'audio',
    canPlayCandidates: ['audio/flac', 'audio/mp4; codecs="flac"'],
    mcConfig: {
      type: 'file',
      audio: {
        contentType: 'audio/flac',
        channels: '2',
        bitrate: 1_000_000,
        samplerate: 48_000,
      },
    },
  },
  {
    id: 'ac3',
    label: 'AC-3 (Dolby Digital)',
    category: 'audio',
    canPlayCandidates: ['audio/mp4; codecs="ac-3"', 'audio/mp4; codecs="mp4a.a5"'],
    mcConfig: {
      type: 'file',
      audio: {
        contentType: 'audio/mp4; codecs="ac-3"',
        channels: '6',
        bitrate: 448_000,
        samplerate: 48_000,
      },
    },
  },
  {
    id: 'eac3',
    label: 'E-AC-3 (DD+)',
    category: 'audio',
    canPlayCandidates: ['audio/mp4; codecs="ec-3"', 'audio/mp4; codecs="mp4a.a6"'],
    mcConfig: {
      type: 'file',
      audio: {
        contentType: 'audio/mp4; codecs="ec-3"',
        channels: '6',
        bitrate: 640_000,
        samplerate: 48_000,
      },
    },
  },
  {
    id: 'dts',
    label: 'DTS',
    category: 'audio',
    canPlayCandidates: ['audio/mp4; codecs="dtsc"', 'audio/mp4; codecs="dts+"'],
    mcConfig: {
      type: 'file',
      audio: {
        contentType: 'audio/mp4; codecs="dtsc"',
        channels: '6',
        bitrate: 1_500_000,
        samplerate: 48_000,
      },
    },
  },
  {
    id: 'mp4',
    label: 'MP4 容器',
    category: 'container',
    canPlayCandidates: ['video/mp4; codecs="avc1.640028, mp4a.40.2"'],
  },
  {
    id: 'mkv',
    label: 'MKV 容器',
    category: 'container',
    canPlayCandidates: [
      'video/x-matroska; codecs="avc1.640028, mp4a.40.2"',
      'video/x-matroska',
    ],
  },
  {
    id: 'webm',
    label: 'WebM 容器',
    category: 'container',
    canPlayCandidates: ['video/webm; codecs="vp9, opus"'],
  },
  {
    id: 'hlsNative',
    label: 'HLS 原生支持',
    category: 'container',
    canPlayCandidates: ['application/vnd.apple.mpegurl', 'application/x-mpegURL'],
  },
];

function parseBrowserInfo(ua: string): { browserName: string; chromiumVersion: string | null } {
  const chromeMatch = ua.match(/(?:Chrome|CriOS)\/([\d.]+)/);
  const edgeMatch = ua.match(/(?:Edg|EdgA|EdgiOS)\/([\d.]+)/);
  const firefoxMatch = ua.match(/Firefox\/([\d.]+)/);
  const safariMatch = ua.match(/Version\/([\d.]+).*Safari/);
  if (/Tesla|QtCarBrowser/i.test(ua)) {
    return { browserName: 'Tesla 车载浏览器', chromiumVersion: chromeMatch?.[1] || null };
  }
  if (edgeMatch) return { browserName: 'Edge', chromiumVersion: edgeMatch[1] };
  if (chromeMatch) return { browserName: 'Chromium / Chrome', chromiumVersion: chromeMatch[1] };
  if (firefoxMatch) return { browserName: 'Firefox', chromiumVersion: null };
  if (safariMatch) return { browserName: 'Safari / WebKit', chromiumVersion: null };
  return { browserName: 'Tauri / WebKitGTK 掌机内核', chromiumVersion: null };
}

export async function runClientCapabilityProbe(): Promise<ClientProbeResult> {
  if (isTauriRuntime()) {
    const codecs: Record<string, CodecSupportStatus> = {};
    for (const target of PROBE_TARGETS) {
      codecs[target.id] = {
        id: target.id,
        label: target.label,
        category: target.category,
        canPlayType: 'libmpv',
        mediaCapabilitiesSupported: true,
        mediaCapabilitiesSmooth: true,
        mediaCapabilitiesPowerEfficient: true,
        supported: true,
        hardwareHint: 'hardware',
      };
    }
    codecs.hlsJs = {
      id: 'hlsJs',
      label: 'HLS 流媒体 (libmpv 原生)',
      category: 'container',
      canPlayType: 'libmpv',
      mediaCapabilitiesSupported: true,
      mediaCapabilitiesSmooth: true,
      mediaCapabilitiesPowerEfficient: true,
      supported: true,
      hardwareHint: 'hardware',
    };

    const result: ClientProbeResult = {
      probedAt: new Date().toISOString(),
      userAgent: navigator.userAgent || '',
      browserName: 'Tauri + libmpv 原生硬解',
      chromiumVersion: null,
      platform: navigator.platform || 'Linux Handheld',
      screenWidth: window.screen?.width || window.innerWidth,
      screenHeight: window.screen?.height || window.innerHeight,
      devicePixelRatio: window.devicePixelRatio || 1,
      hardwareConcurrency: navigator.hardwareConcurrency || 0,
      isSecureContext: true,
      apis: {
        mediaCapabilities: true,
        mediaSource: true,
        webCodecs: true,
        sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
        wakeLock: 'wakeLock' in navigator,
        fullscreen: Boolean(document.documentElement.requestFullscreen),
      },
      codecs,
    };

    saveProbeResult(result);
    return result;
  }

  const video = document.createElement('video');
  const audio = document.createElement('audio');
  const hasMC = typeof navigator !== 'undefined' && 'mediaCapabilities' in navigator;

  const codecs: Record<string, CodecSupportStatus> = {};

  for (const target of PROBE_TARGETS) {
    let canPlay = '';
    for (const mime of target.canPlayCandidates) {
      const res =
        target.category === 'audio' ? audio.canPlayType(mime) : video.canPlayType(mime);
      if (res === 'probably') {
        canPlay = 'probably';
        break;
      }
      if (res === 'maybe' && !canPlay) {
        canPlay = 'maybe';
      }
    }

    let mcSupported: boolean | null = null;
    let mcSmooth: boolean | null = null;
    let mcPower: boolean | null = null;

    if (hasMC && target.mcConfig) {
      try {
        const info = await navigator.mediaCapabilities.decodingInfo(target.mcConfig);
        mcSupported = Boolean(info.supported);
        mcSmooth = Boolean(info.smooth);
        mcPower = Boolean(info.powerEfficient);
      } catch {
        mcSupported = null;
      }
    }

    const supported =
      mcSupported !== null
        ? mcSupported || canPlay === 'probably'
        : canPlay === 'probably' || canPlay === 'maybe';

    let hardwareHint: 'hardware' | 'software' | 'unsupported' = 'unsupported';
    if (supported) {
      if (mcPower === true || (mcSmooth === true && target.category === 'video')) {
        hardwareHint = 'hardware';
      } else if (mcSupported === false) {
        hardwareHint = 'unsupported';
      } else {
        hardwareHint = canPlay === 'probably' ? 'hardware' : 'software';
      }
    }

    codecs[target.id] = {
      id: target.id,
      label: target.label,
      category: target.category,
      canPlayType: canPlay || 'no',
      mediaCapabilitiesSupported: mcSupported,
      mediaCapabilitiesSmooth: mcSmooth,
      mediaCapabilitiesPowerEfficient: mcPower,
      supported,
      hardwareHint,
    };
  }

  codecs.hlsJs = {
    id: 'hlsJs',
    label: 'HLS.js (MSE 兼容流)',
    category: 'container',
    canPlayType: Hls.isSupported() ? 'probably' : 'no',
    mediaCapabilitiesSupported: Hls.isSupported(),
    mediaCapabilitiesSmooth: Hls.isSupported(),
    mediaCapabilitiesPowerEfficient: null,
    supported: Hls.isSupported(),
    hardwareHint: Hls.isSupported() ? 'hardware' : 'unsupported',
  };

  const ua = navigator.userAgent || '';
  const { browserName, chromiumVersion } = parseBrowserInfo(ua);

  const result: ClientProbeResult = {
    probedAt: new Date().toISOString(),
    userAgent: ua,
    browserName,
    chromiumVersion,
    platform: navigator.platform || 'Unknown',
    screenWidth: window.screen?.width || window.innerWidth,
    screenHeight: window.screen?.height || window.innerHeight,
    devicePixelRatio: window.devicePixelRatio || 1,
    hardwareConcurrency: navigator.hardwareConcurrency || 0,
    isSecureContext: Boolean(window.isSecureContext),
    apis: {
      mediaCapabilities: hasMC,
      mediaSource: 'MediaSource' in window,
      webCodecs: 'VideoDecoder' in window,
      sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
      wakeLock: 'wakeLock' in navigator,
      fullscreen: Boolean(document.documentElement.requestFullscreen),
    },
    codecs,
  };

  saveProbeResult(result);
  return result;
}

export function loadSavedProbeResult(): ClientProbeResult | null {
  try {
    const raw = localStorage.getItem(PROBE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ClientProbeResult;
    // Invalidate stale WebKitGTK probe results when running under native Tauri + libmpv
    if (isTauriRuntime() && !parsed.browserName?.includes('libmpv')) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveProbeResult(result: ClientProbeResult): void {
  try {
    localStorage.setItem(PROBE_STORAGE_KEY, JSON.stringify(result));
  } catch {
    // ignore quota error
  }
}

export function evaluateMediaCompatibility(
  source: MediaSource | null | undefined,
  probe: ClientProbeResult | null
): CompatibilityAssessment {
  // Native Tauri + libmpv handles H.264/HEVC 10-bit/AV1/AC-3/E-AC-3/DTS/MKV/ASS/PGS directly
  if (isTauriRuntime() || !source) {
    return {
      compatible: true,
      level: 'direct',
      reasons: [],
      warnings: [],
      recommendedMode: 'direct',
    };
  }

  const reasons: string[] = [];
  const warnings: string[] = [];
  let videoUnsupported = false;
  let audioUnsupported = false;

  const v = source.videoStream;
  if (v) {
    const codec = (v.codec || '').toLowerCase();
    const is10Bit = (v.bitDepth ?? 8) >= 10 || /10/i.test(v.profile || '');
    const rangeType = (v.videoRangeType || v.videoRange || '').toUpperCase();

    if (rangeType.includes('DOVI') || rangeType.includes('DOLBY')) {
      videoUnsupported = true;
      reasons.push(`片源包含杜比视界 (${v.videoRangeType || 'Dolby Vision'})，直链播放可能偏色或黑屏`);
    }

    if (codec === 'hevc' || codec === 'h265') {
      if (probe) {
        if (is10Bit && !probe.codecs.hevc10?.supported) {
          videoUnsupported = true;
          reasons.push('视频为 H.265 10-bit，当前内核检测显示不支持直接解码');
        } else if (!is10Bit && !probe.codecs.hevc8?.supported) {
          videoUnsupported = true;
          reasons.push('视频为 H.265 (HEVC)，当前内核检测显示不支持直接解码');
        }
      } else {
        warnings.push('视频为 H.265 (HEVC)，建议优先使用 libmpv 原生硬解');
      }
    } else if (codec === 'av1') {
      if (probe && !probe.codecs.av1?.supported) {
        videoUnsupported = true;
        reasons.push('视频为 AV1 编码，当前内核检测不支持直接解码');
      }
    } else if (codec === 'vp9') {
      if (probe && !probe.codecs.vp9?.supported) {
        videoUnsupported = true;
        reasons.push('视频为 VP9 编码，当前内核检测不支持直接解码');
      }
    } else if (codec && codec !== 'h264' && codec !== 'avc') {
      videoUnsupported = true;
      reasons.push(`视频编码 (${codec.toUpperCase()}) 不是常见的网页直链格式`);
    }
  }

  const defaultAudio =
    source.audioStreams.find((a) => a.index === source.defaultAudioStreamIndex) ||
    source.audioStreams.find((a) => a.isDefault) ||
    source.audioStreams[0];

  if (defaultAudio) {
    const ac = (defaultAudio.codec || '').toLowerCase();
    const unsupportedMap: Record<string, { probeKey?: string; label: string }> = {
      ac3: { probeKey: 'ac3', label: 'AC-3 (Dolby Digital)' },
      eac3: { probeKey: 'eac3', label: 'E-AC-3 (Dolby Digital Plus)' },
      dts: { probeKey: 'dts', label: 'DTS' },
      dca: { probeKey: 'dts', label: 'DTS / DCA' },
      truehd: { label: 'Dolby TrueHD' },
      mlp: { label: 'Dolby TrueHD / MLP' },
      pcm_s16le: { label: 'LPCM' },
      pcm_s24le: { label: 'LPCM 24-bit' },
    };

    const match = unsupportedMap[ac];
    if (match) {
      const supportedByProbe = match.probeKey && probe?.codecs[match.probeKey]?.supported;
      if (!supportedByProbe) {
        const hasFallbackCompatibleAudio = source.audioStreams.some((a) => {
          const codec = (a.codec || '').toLowerCase();
          if (['aac', 'mp4a', 'mp3', 'opus', 'flac', 'vorbis'].includes(codec)) return true;
          const mapped = unsupportedMap[codec];
          return Boolean(mapped?.probeKey && probe?.codecs[mapped.probeKey]?.supported);
        });
        if (hasFallbackCompatibleAudio) {
          warnings.push(
            `默认音轨为 ${match.label}，片源已自带兼容音轨（若无声可切换「原画 · 仅转音频」）`
          );
        } else {
          audioUnsupported = true;
          reasons.push(`默认音轨为 ${match.label}，若无声请使用 libmpv 原生解码或切兼容模式`);
        }
      }
    }
  }

  if (source.container === 'mkv' && probe && probe.codecs.mkv && !probe.codecs.mkv.supported) {
    warnings.push('WebView 未声明支持 MKV MIME（原生 libmpv 可直接硬解播放）');
  }

  const mbps = (source.bitrate || 0) / 1_000_000;
  if (mbps > 25) {
    warnings.push(`片源总码率高达 ${mbps.toFixed(1)} Mbps，移动 4G/5G 网络下建议视路况切兼容模式`);
  }

  if (videoUnsupported) {
    return {
      compatible: false,
      level: 'transcode',
      reasons,
      warnings,
      recommendedMode: '1080p8m',
    };
  }

  if (audioUnsupported) {
    return {
      compatible: false,
      level: 'audio_remux',
      reasons,
      warnings,
      recommendedMode: 'remux',
    };
  }

  return {
    compatible: true,
    level: 'direct',
    reasons,
    warnings,
    recommendedMode: 'direct',
  };
}
