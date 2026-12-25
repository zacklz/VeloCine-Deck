import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Loader2,
  LogOut,
  MessageSquareText,
  Save,
  Server,
  Settings,
  Sliders,
  Smartphone,
  Sparkles,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api';
import { isTauriRuntime } from '../lib/playerBackend';
import { usePwaInstall } from '../lib/pwa';
import {
  PLAYBACK_SPEED_OPTIONS,
  saveDanmuDisplaySettings,
  savePlaybackRate,
  setPreferredSourceType,
} from '../lib/mediaSource';
import type {
  AudioLangPref,
  DanmuDedupWindowSec,
  DanmuDisplaySettings,
  DanmuSourceMode,
  PreferredSourceType,
  ServerDefaults,
  SkipMarkerMode,
  SubtitleLangPref,
  UserPreferences,
} from '../types';

interface SettingsModalProps {
  open: boolean;
  username: string;
  serverName?: string;
  serverUrl?: string;
  isCustomServer?: boolean;
  preferences: UserPreferences;
  serverDefaults: ServerDefaults;
  danmuDisplay: DanmuDisplaySettings;
  onSaved: (
    nextPrefs: UserPreferences,
    nextServerDefaults: ServerDefaults,
    nextDisplay: DanmuDisplaySettings
  ) => void;
  onLogout?: () => void;
  onClose: () => void;
}

const SUBTITLE_OPTIONS: Array<{ value: SubtitleLangPref; label: string }> = [
  { value: 'zh', label: '中文优先' },
  { value: 'zh_en', label: '双语/中英优先' },
  { value: 'en', label: '英文优先' },
  { value: 'ja', label: '日文优先' },
  { value: 'default', label: '跟随 Emby 默认' },
  { value: 'off', label: '默认关闭字幕' },
];

const AUDIO_OPTIONS: Array<{ value: AudioLangPref; label: string }> = [
  { value: 'default', label: '跟随 Emby 默认' },
  { value: 'zh', label: '中文/国粤语优先' },
  { value: 'en', label: '英语优先' },
  { value: 'ja', label: '日语优先' },
  { value: 'ko', label: '韩语优先' },
];

export function SettingsModal({
  open,
  username,
  serverName,
  serverUrl,
  isCustomServer,
  preferences,
  serverDefaults,
  danmuDisplay,
  onSaved,
  onLogout,
  onClose,
}: SettingsModalProps) {
  const [draftPrefs, setDraftPrefs] = useState<UserPreferences>(preferences);
  const [draftDisplay, setDraftDisplay] = useState<DanmuDisplaySettings>(danmuDisplay);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);

  const [testingDanmu, setTestingDanmu] = useState(false);
  const { isStandalone, canInstallPrompt, isIosSafari, triggerInstall } = usePwaInstall();
  const [danmuTestResult, setDanmuTestResult] = useState<{
    ok: boolean;
    latencyMs?: number;
    error?: string;
  } | null>(null);

  useEffect(() => {
    if (open) {
      setDraftPrefs(preferences);
      setDraftDisplay(danmuDisplay);
      setSaveError(null);
      setSaveSuccess(false);
      setDanmuTestResult(null);
    }
  }, [open, preferences, danmuDisplay]);

  if (!open) return null;

  const handleTestDanmu = async () => {
    if (testingDanmu) return;
    setTestingDanmu(true);
    setDanmuTestResult(null);
    try {
      const mode = draftPrefs.danmuSourceMode === 'custom' ? 'custom' : 'server';
      const res = await api.testDanmu({
        mode,
        url: mode === 'custom' ? draftPrefs.customDanmuApiUrl : undefined,
        token: mode === 'custom' ? draftPrefs.customDanmuApiToken : undefined,
      });
      setDanmuTestResult(res);
    } catch (err) {
      setDanmuTestResult({
        ok: false,
        error: err instanceof Error ? err.message : '测试失败',
      });
    } finally {
      setTestingDanmu(false);
    }
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setSaveError(null);
    setSaveSuccess(false);
    try {
      const res = await api.updatePreferences(draftPrefs);
      setPreferredSourceType(res.preferences.preferredSourceType);
      savePlaybackRate(res.preferences.defaultPlaybackRate);
      saveDanmuDisplaySettings(draftDisplay);
      onSaved(res.preferences, res.serverDefaults, draftDisplay);
      setSaveSuccess(true);
      setTimeout(() => {
        onClose();
      }, 450);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : '保存设置失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      data-focus-trap="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm md:p-6"
    >
      <div className="flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-white/15 bg-[#0f1624] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/20 text-sky-400">
              <Settings className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white">播放与弹幕设置</h2>
              <p className="text-xs text-slate-400">
                账号偏好随 Emby 账号（{username}）跨设备同步，显示轨道与样式保存在本机
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="vc-btn-icon flex h-11 w-11 items-center justify-center rounded-xl bg-white/5 text-slate-300 hover:bg-white/15 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-6 overflow-y-auto p-4 sm:p-5">
          {/* Section 1: Playback Preferences */}
          <section className="space-y-4 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Sliders className="h-4 w-4 text-sky-400" />
                <span>播放默认偏好</span>
              </div>
              <span className="rounded-md bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-300">
                跨设备同步
              </span>
            </div>

            <div className="space-y-2">
              <div className="text-xs text-slate-400">默认片源版本（多版本共存时优先选用）</div>
              <div className="grid grid-cols-2 gap-2.5">
                {(
                  [
                    { value: 'strm', title: 'STRM 直链优先', desc: '不占家庭上行带宽' },
                    { value: 'local', title: 'NAS 本地文件优先', desc: '局域网/公网直出原文件' },
                  ] as Array<{ value: PreferredSourceType; title: string; desc: string }>
                ).map((opt) => {
                  const active = draftPrefs.preferredSourceType === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() =>
                        setDraftPrefs((p) => ({ ...p, preferredSourceType: opt.value }))
                      }
                      className={`flex flex-col items-start rounded-xl border px-3.5 py-2.5 text-left transition ${
                        active
                          ? 'border-sky-400 bg-sky-500/20 text-white'
                          : 'border-white/10 bg-black/25 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      <span className="text-xs font-semibold">{opt.title}</span>
                      <span className="mt-0.5 text-[11px] text-slate-400">{opt.desc}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs text-slate-400">默认字幕语言</div>
              <div className="flex flex-wrap gap-2">
                {SUBTITLE_OPTIONS.map((opt) => {
                  const active = draftPrefs.defaultSubtitleLang === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() =>
                        setDraftPrefs((p) => ({ ...p, defaultSubtitleLang: opt.value }))
                      }
                      className={`h-10 rounded-xl border px-3.5 text-xs font-medium transition ${
                        active
                          ? 'border-sky-400 bg-sky-500/20 text-white'
                          : 'border-white/10 bg-black/25 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs text-slate-400">默认音轨语言（多音轨时优先匹配）</div>
              <div className="flex flex-wrap gap-2">
                {AUDIO_OPTIONS.map((opt) => {
                  const active = draftPrefs.defaultAudioLang === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() =>
                        setDraftPrefs((p) => ({ ...p, defaultAudioLang: opt.value }))
                      }
                      className={`h-10 rounded-xl border px-3.5 text-xs font-medium transition ${
                        active
                          ? 'border-emerald-400 bg-emerald-500/20 text-white'
                          : 'border-white/10 bg-black/25 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs text-slate-400">默认播放倍速（自动记忆）</div>
              <div className="flex flex-wrap gap-2">
                {PLAYBACK_SPEED_OPTIONS.map((rate) => {
                  const active = draftPrefs.defaultPlaybackRate === rate;
                  return (
                    <button
                      key={rate}
                      type="button"
                      onClick={() =>
                        setDraftPrefs((p) => ({ ...p, defaultPlaybackRate: rate }))
                      }
                      className={`h-10 rounded-xl border px-3.5 font-mono text-xs font-semibold transition ${
                        active
                          ? 'border-sky-400 bg-sky-500/20 text-white'
                          : 'border-white/10 bg-black/25 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {rate}x
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-4 border-t border-white/10 pt-3 sm:grid-cols-2">
              <div className="space-y-2">
                <div className="text-xs text-slate-400">片头跳过（自动读取 Emby 标记）</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { value: 'auto', label: '自动跳过' },
                      { value: 'prompt', label: '仅显示按钮' },
                      { value: 'off', label: '关闭' },
                    ] as Array<{ value: SkipMarkerMode; label: string }>
                  ).map((opt) => {
                    const active = draftPrefs.skipIntroMode === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() =>
                          setDraftPrefs((p) => ({ ...p, skipIntroMode: opt.value }))
                        }
                        className={`h-10 rounded-xl border px-2 text-xs font-medium transition ${
                          active
                            ? 'border-sky-400 bg-sky-500/20 text-white'
                            : 'border-white/10 bg-black/25 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs text-slate-400">片尾切下集（自动读取 Emby 标记）</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { value: 'auto', label: '自动倒计时' },
                      { value: 'prompt', label: '仅显示按钮' },
                      { value: 'off', label: '关闭' },
                    ] as Array<{ value: SkipMarkerMode; label: string }>
                  ).map((opt) => {
                    const active = draftPrefs.skipCreditsMode === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() =>
                          setDraftPrefs((p) => ({ ...p, skipCreditsMode: opt.value }))
                        }
                        className={`h-10 rounded-xl border px-2 text-xs font-medium transition ${
                          active
                            ? 'border-emerald-400 bg-emerald-500/20 text-white'
                            : 'border-white/10 bg-black/25 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>

          {/* Section 2: Danmu API & Content Rules */}
          <section className="space-y-4 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <MessageSquareText className="h-4 w-4 text-emerald-400" />
                <span>弹幕接口与内容过滤</span>
              </div>
              <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                {isTauriRuntime() ? '本地配置' : '跨设备同步'}
              </span>
            </div>

            <div className={`grid gap-2 ${isTauriRuntime() ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`}>
              {(
                [
                  ...(!isTauriRuntime()
                    ? [
                        {
                          value: 'server' as DanmuSourceMode,
                          title: '跟随服务器默认',
                          badge: serverDefaults.danmuConfigured ? '已配置' : '未配置',
                          badgeOk: serverDefaults.danmuConfigured,
                        },
                      ]
                    : []),
                  {
                    value: 'custom' as DanmuSourceMode,
                    title: '自定义弹幕 API',
                    badge: '个人独立源',
                    badgeOk: true,
                  },
                  {
                    value: 'off' as DanmuSourceMode,
                    title: '关闭弹幕功能',
                    badge: '不拉取弹幕',
                    badgeOk: false,
                  },
                ]
              ).map((opt) => {
                const active = draftPrefs.danmuSourceMode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      setDanmuTestResult(null);
                      setDraftPrefs((p) => ({ ...p, danmuSourceMode: opt.value }));
                    }}
                    className={`flex flex-col items-start rounded-xl border px-3.5 py-2.5 text-left transition ${
                      active
                        ? 'border-sky-400 bg-sky-500/20 text-white'
                        : 'border-white/10 bg-black/25 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    <span className="text-xs font-semibold">{opt.title}</span>
                    <span
                      className={`mt-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                        opt.badgeOk
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-white/10 text-slate-400'
                      }`}
                    >
                      {opt.badge}
                    </span>
                  </button>
                );
              })}
            </div>

            {draftPrefs.danmuSourceMode === 'custom' && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs text-slate-400">
                    弹幕 API 地址（支持 danmu_api / 弹弹play v2 协议）
                  </label>
                  <input
                    type="url"
                    value={draftPrefs.customDanmuApiUrl}
                    onChange={(e) =>
                      setDraftPrefs((p) => ({ ...p, customDanmuApiUrl: e.target.value }))
                    }
                    placeholder="http://DanMu_API:9321 或 https://..."
                    className="h-11 w-full rounded-xl border border-white/15 bg-black/40 px-3 text-xs text-white placeholder-slate-500 outline-none focus:border-sky-400"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs text-slate-400">
                    访问 Token（可选，无鉴权留空）
                  </label>
                  <input
                    type="text"
                    value={draftPrefs.customDanmuApiToken}
                    onChange={(e) =>
                      setDraftPrefs((p) => ({ ...p, customDanmuApiToken: e.target.value }))
                    }
                    placeholder="留空或填写 API Token"
                    className="h-11 w-full rounded-xl border border-white/15 bg-black/40 px-3 text-xs text-white placeholder-slate-500 outline-none focus:border-sky-400"
                  />
                </div>
              </div>
            )}

            {draftPrefs.danmuSourceMode !== 'off' && (
              <div className="space-y-3 border-t border-white/10 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-4">
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                      <input
                        type="checkbox"
                        checked={draftPrefs.danmuEnabledByDefault}
                        onChange={(e) =>
                          setDraftPrefs((p) => ({ ...p, danmuEnabledByDefault: e.target.checked }))
                        }
                        className="h-4 w-4 rounded accent-sky-400"
                      />
                      <span>播放时默认开启弹幕</span>
                    </label>

                    <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                      <input
                        type="checkbox"
                        checked={draftPrefs.danmuConvertToSimplified}
                        onChange={(e) =>
                          setDraftPrefs((p) => ({
                            ...p,
                            danmuConvertToSimplified: e.target.checked,
                          }))
                        }
                        className="h-4 w-4 rounded accent-sky-400"
                      />
                      <span>繁体自动转简体</span>
                    </label>
                  </div>

                  <button
                    type="button"
                    aria-busy={testingDanmu}
                    onClick={handleTestDanmu}
                    className={`vc-btn-glass inline-flex h-10 items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-3.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25 ${
                      testingDanmu ? 'opacity-60 cursor-wait' : ''
                    }`}
                  >
                    {testingDanmu ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Wifi className="h-3.5 w-3.5" />
                    )}
                    <span>{testingDanmu ? '测试中...' : '测试弹幕连接'}</span>
                  </button>
                </div>

                {/* Dedup + Window + Block keywords */}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                        <input
                          type="checkbox"
                          checked={draftPrefs.danmuDedup}
                          onChange={(e) =>
                            setDraftPrefs((p) => ({ ...p, danmuDedup: e.target.checked }))
                          }
                          className="h-4 w-4 rounded accent-sky-400"
                        />
                        <span>相似弹幕去重合并</span>
                      </label>
                    </div>
                    {draftPrefs.danmuDedup && (
                      <div className="grid grid-cols-3 gap-1.5">
                        {([5, 10, 20] as DanmuDedupWindowSec[]).map((sec) => (
                          <button
                            key={sec}
                            type="button"
                            onClick={() =>
                              setDraftPrefs((p) => ({ ...p, danmuDedupWindowSec: sec }))
                            }
                            className={`h-8 rounded-lg text-[11px] font-medium ${
                              draftPrefs.danmuDedupWindowSec === sec
                                ? 'bg-sky-500 font-bold text-slate-950'
                                : 'bg-black/30 text-slate-300 hover:bg-white/10'
                            }`}
                          >
                            {sec}秒内合并
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs text-slate-400">
                      弹幕屏蔽词（逗号分隔）
                    </label>
                    <input
                      type="text"
                      value={draftPrefs.danmuBlockKeywords}
                      onChange={(e) =>
                        setDraftPrefs((p) => ({ ...p, danmuBlockKeywords: e.target.value }))
                      }
                      placeholder="例如：剧透, 广告, 某弹幕词"
                      className="h-9 w-full rounded-xl border border-white/15 bg-black/40 px-3 text-xs text-white placeholder-slate-500 outline-none focus:border-sky-400"
                    />
                  </div>
                </div>
              </div>
            )}

            {danmuTestResult && (
              <div
                className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${
                  danmuTestResult.ok
                    ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-200'
                    : 'border-rose-500/35 bg-rose-500/15 text-rose-200'
                }`}
              >
                {danmuTestResult.ok ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>连接成功（延迟 {danmuTestResult.latencyMs} ms）</span>
                  </>
                ) : (
                  <>
                    <XCircle className="h-4 w-4 shrink-0" />
                    <span>连接失败：{danmuTestResult.error || '未知错误'}</span>
                  </>
                )}
              </div>
            )}
          </section>

          {/* Section 3: Local Device Danmu Track & Display Style */}
          <section className="space-y-4 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Sparkles className="h-4 w-4 text-amber-400" />
                <span>本机弹幕轨道与样式</span>
              </div>
              <span className="rounded-md bg-white/10 px-2 py-0.5 text-[11px] text-slate-300">
                当前设备独立保存
              </span>
            </div>

            {/* Line limits */}
            <div className="space-y-3">
              <div>
                <div className="mb-1.5 text-xs text-slate-400">滚动弹幕最大行数</div>
                <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-7">
                  {(
                    [
                      { v: 0, l: '关闭' },
                      { v: 2, l: '2行' },
                      { v: 4, l: '4行' },
                      { v: 6, l: '6行' },
                      { v: 8, l: '8行' },
                      { v: 10, l: '10行' },
                      { v: 99, l: '不限' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.v}
                      type="button"
                      onClick={() => setDraftDisplay((d) => ({ ...d, rollingLines: opt.v }))}
                      className={`h-9 rounded-lg text-xs font-medium ${
                        draftDisplay.rollingLines === opt.v
                          ? 'bg-sky-500 font-bold text-slate-950'
                          : 'bg-black/30 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {opt.l}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <div className="mb-1.5 text-xs text-slate-400">上方固定弹幕行数</div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {([0, 1, 2, 3, 4] as const).map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setDraftDisplay((d) => ({ ...d, topLines: n }))}
                        className={`h-9 rounded-lg text-xs font-medium ${
                          draftDisplay.topLines === n
                            ? 'bg-sky-500 font-bold text-slate-950'
                            : 'bg-black/30 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        {n === 0 ? '关闭' : `${n}行`}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 text-xs text-slate-400">下方固定弹幕行数（防遮字幕）</div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {([0, 1, 2, 3] as const).map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setDraftDisplay((d) => ({ ...d, bottomLines: n }))}
                        className={`h-9 rounded-lg text-xs font-medium ${
                          draftDisplay.bottomLines === n
                            ? 'bg-sky-500 font-bold text-slate-950'
                            : 'bg-black/30 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        {n === 0 ? '关闭' : `${n}行`}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <div className="mb-1.5 text-xs text-slate-400">最大显示区域上限</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {(
                    [
                      { value: 0.25, label: '25%' },
                      { value: 0.5, label: '50%' },
                      { value: 0.75, label: '75%' },
                      { value: 1, label: '全屏' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setDraftDisplay((d) => ({ ...d, area: opt.value }))}
                      className={`h-9 rounded-lg text-xs font-medium ${
                        draftDisplay.area === opt.value
                          ? 'bg-sky-500 font-bold text-slate-950'
                          : 'bg-black/30 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1.5 text-xs text-slate-400">弹幕字号</div>
                <div className="grid grid-cols-5 gap-1.5">
                  {([16, 20, 24, 28, 32] as const).map((px) => (
                    <button
                      key={px}
                      type="button"
                      onClick={() => setDraftDisplay((d) => ({ ...d, fontSizePx: px }))}
                      className={`h-9 rounded-lg text-xs font-medium ${
                        draftDisplay.fontSizePx === px
                          ? 'bg-sky-500 font-bold text-slate-950'
                          : 'bg-black/30 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {px}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1.5 text-xs text-slate-400">滚动速度（划过屏幕耗时）</div>
                <div className="grid grid-cols-5 gap-1.5">
                  {(
                    [
                      { value: 13, label: '极慢' },
                      { value: 10.5, label: '较慢' },
                      { value: 8.5, label: '适中' },
                      { value: 6.5, label: '较快' },
                      { value: 4.5, label: '极快' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setDraftDisplay((d) => ({ ...d, durationSec: opt.value }))}
                      className={`h-9 rounded-lg text-xs font-medium ${
                        draftDisplay.durationSec === opt.value
                          ? 'bg-sky-500 font-bold text-slate-950'
                          : 'bg-black/30 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1.5 text-xs text-slate-400">不透明度</div>
                <div className="grid grid-cols-5 gap-1.5">
                  {([0.3, 0.5, 0.7, 0.85, 1] as const).map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setDraftDisplay((d) => ({ ...d, opacity: val }))}
                      className={`h-9 rounded-lg text-xs font-medium ${
                        draftDisplay.opacity === val
                          ? 'bg-sky-500 font-bold text-slate-950'
                          : 'bg-black/30 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {Math.round(val * 100)}%
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1.5 text-xs text-slate-400">文字描边</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {(
                    [
                      { value: 0, label: '无' },
                      { value: 1.5, label: '细' },
                      { value: 3, label: '标准' },
                      { value: 4.5, label: '粗' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setDraftDisplay((d) => ({ ...d, strokeWidth: opt.value }))}
                      className={`h-9 rounded-lg text-xs font-medium ${
                        draftDisplay.strokeWidth === opt.value
                          ? 'bg-sky-500 font-bold text-slate-950'
                          : 'bg-black/30 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1.5 text-xs text-slate-400">同屏弹幕密度</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { value: 'low', label: '简洁' },
                      { value: 'normal', label: '标准' },
                      { value: 'full', label: '海量' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setDraftDisplay((d) => ({ ...d, density: opt.value }))}
                      className={`h-9 rounded-lg text-xs font-medium ${
                        draftDisplay.density === opt.value
                          ? 'bg-sky-500 font-bold text-slate-950'
                          : 'bg-black/30 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-5 border-t border-white/10 pt-3">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={draftDisplay.syncPlaybackRate}
                  onChange={(e) =>
                    setDraftDisplay((d) => ({ ...d, syncPlaybackRate: e.target.checked }))
                  }
                  className="h-4 w-4 rounded accent-sky-400"
                />
                <span>弹幕速度跟随视频倍速</span>
              </label>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={draftDisplay.showMergeCount}
                  onChange={(e) =>
                    setDraftDisplay((d) => ({ ...d, showMergeCount: e.target.checked }))
                  }
                  className="h-4 w-4 rounded accent-sky-400"
                />
                <span>合并去重后显示 ×N 次数标记</span>
              </label>
            </div>
          </section>

          {/* Section 4: PWA Install (browser only) */}
          {!isTauriRuntime() && (
          <section className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Smartphone className="h-4 w-4 text-sky-400" />
                <span>桌面应用 / PWA 安装</span>
              </div>
              {isStandalone && (
                <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                  已作为独立应用运行
                </span>
              )}
            </div>

            {isStandalone ? (
              <p className="text-xs leading-relaxed text-slate-400">
                当前已处于全屏独立应用模式，应用外壳已缓存，视频直链流量始终直连源站不走缓存。
              </p>
            ) : canInstallPrompt ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs leading-relaxed text-slate-400">
                  安装后可从手机主屏幕 / 电脑桌面全屏启动，获得类原生 App 观影体验。
                </p>
                <button
                  type="button"
                  onClick={() => triggerInstall()}
                  className="vc-btn-glass inline-flex h-10 shrink-0 items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25"
                >
                  <Download className="h-4 w-4" />
                  <span>安装到主屏幕 / 桌面</span>
                </button>
              </div>
            ) : isIosSafari ? (
              <p className="text-xs leading-relaxed text-slate-300">
                iPhone / iPad Safari 请点击底部「分享」图标，选择「添加到主屏幕」，即可作为独立全屏 App 使用。
              </p>
            ) : (
              <p className="text-xs leading-relaxed text-slate-400">
                在 HTTPS 环境下使用 Chrome / Edge / 手机浏览器打开时，可通过浏览器菜单选择「安装应用」或「添加到主屏幕」。
              </p>
            )}
          </section>
          )}

          {/* Section 5: Account & Connected Server */}
          <section className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Server className="h-4 w-4 text-sky-400" />
                  <span>当前账号与服务器</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
                  <span className="inline-flex items-center gap-1.5 font-medium text-white">
                    <span className="h-2 w-2 rounded-full bg-emerald-400" />
                    {username}
                  </span>
                  <span className="text-slate-600">·</span>
                  <span>{serverName || 'Emby 影库'}</span>
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${
                      isTauriRuntime()
                        ? 'bg-sky-500/15 text-sky-300'
                        : isCustomServer
                          ? 'bg-amber-500/15 text-amber-300'
                          : 'bg-sky-500/15 text-sky-300'
                    }`}
                  >
                    {isTauriRuntime() ? '直连模式' : isCustomServer ? '第三方服务器' : '默认服务器'}
                  </span>
                </div>
                {isCustomServer && serverUrl && (
                  <p className="truncate font-mono text-[11px] text-slate-500">{serverUrl}</p>
                )}
              </div>

              {onLogout && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onLogout();
                  }}
                  className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl border border-rose-500/35 bg-rose-500/15 px-4 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25 active:scale-[0.98]"
                >
                  <LogOut className="h-4 w-4" />
                  <span>退出登录</span>
                </button>
              )}
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 bg-black/25 px-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pt-3.5 sm:px-5 sm:py-4">
          <div className="text-xs">
            {saveError && <span className="text-rose-300">{saveError}</span>}
            {saveSuccess && <span className="text-emerald-300">设置已保存</span>}
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="h-11 rounded-xl border border-white/15 bg-white/5 px-4 text-sm font-medium text-slate-300 hover:bg-white/10"
            >
              取消
            </button>
            <button
              type="button"
              aria-busy={saving}
              onClick={handleSave}
              className={`vc-btn-primary inline-flex h-11 items-center gap-2 rounded-xl bg-sky-500 px-5 text-sm font-bold text-slate-950 hover:bg-sky-400 ${
                saving ? 'opacity-60 cursor-wait' : ''
              }`}
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              <span>{saving ? '保存中...' : '保存设置'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
