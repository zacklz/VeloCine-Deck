import { useEffect, useRef, type RefObject } from 'react';
import type { DanmuComment, DanmuDisplaySettings } from '../types';

interface DanmuOverlayProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  externalTimeSec?: number;
  seekSeq?: number;
  comments: DanmuComment[];
  enabled: boolean;
  playing: boolean;
  playbackRate?: number;
  offsetSec: number;
  style: DanmuDisplaySettings;
}

interface ActiveDanmu {
  cid: number;
  text: string;
  color: string;
  mode: 1 | 4 | 5;
  emitTime: number;
  durationSec: number;
  speedPxPerSec: number;
  width: number;
  y: number;
  lane: number;
  isMerged: boolean;
}

const MAX_ACTIVE: Record<DanmuDisplaySettings['density'], number> = {
  low: 25,
  normal: 55,
  full: 120,
};

function lowerBoundTime(comments: DanmuComment[], targetTime: number): number {
  let lo = 0;
  let hi = comments.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (comments[mid].time < targetTime) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function DanmuOverlay({
  videoRef,
  externalTimeSec,
  seekSeq = 0,
  comments,
  enabled,
  playing,
  playbackRate = 1,
  offsetSec,
  style,
}: DanmuOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sizeRef = useRef<{ width: number; height: number; dpr: number }>({
    width: 1280,
    height: 720,
    dpr: 1,
  });
  const activeRef = useRef<ActiveDanmu[]>([]);
  const nextIndexRef = useRef(0);
  const lastVideoTimeRef = useRef(0);
  const extTimeAnchorRef = useRef<{ time: number; ts: number }>({
    time: externalTimeSec ?? 0,
    ts: performance.now(),
  });

  // Sync smooth interpolation anchor whenever external mpv time updates
  useEffect(() => {
    if (externalTimeSec === undefined) return;
    extTimeAnchorRef.current = { time: externalTimeSec, ts: performance.now() };
  }, [externalTimeSec]);

  const readPlaybackTime = (rate: number): number => {
    const v = videoRef.current;
    if (v) return v.currentTime || 0;
    if (externalTimeSec === undefined) return 0;
    const anchor = extTimeAnchorRef.current;
    if (!playing) return anchor.time;
    const elapsed = Math.max(0, Math.min(1.0, (performance.now() - anchor.ts) / 1000));
    return anchor.time + elapsed * rate;
  };

  // Keep canvas size synced with container
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const updateSize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      sizeRef.current = { width: w, height: h, dpr };
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, []);

  // Reset active pool on seek, disable, or new comment list
  useEffect(() => {
    const vTime = (videoRef.current ? videoRef.current.currentTime : (externalTimeSec ?? 0)) + offsetSec;
    activeRef.current = [];
    nextIndexRef.current = lowerBoundTime(comments, Math.max(0, vTime - 0.5));
    lastVideoTimeRef.current = vTime;

    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx && !enabled) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }, [comments, enabled, offsetSec, videoRef, seekSeq]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onSeeked = () => {
      const t = v.currentTime + offsetSec;
      activeRef.current = [];
      nextIndexRef.current = lowerBoundTime(comments, Math.max(0, t - 0.5));
      lastVideoTimeRef.current = t;
    };
    v.addEventListener('seeked', onSeeked);
    return () => v.removeEventListener('seeked', onSeeked);
  }, [comments, offsetSec, videoRef]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (!enabled || comments.length === 0) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    let rafId = 0;
    const baseFontPx = style.fontSizePx || 24;
    const maxCap = MAX_ACTIVE[style.density];
    const effectiveRate = playbackRate > 0 ? playbackRate : 1;
    const rollingDur = style.syncPlaybackRate
      ? style.durationSec
      : style.durationSec * effectiveRate;
    const staticDur = style.syncPlaybackRate ? 4.0 : 4.0 * effectiveRate;

    const renderFrame = () => {
      const { width, height, dpr } = sizeRef.current;
      const mobileScale = width < 640 ? Math.max(0.65, width / 640) : 1;
      const fontPx = Math.round(baseFontPx * mobileScale);
      const lineHeight = Math.round(fontPx * 1.38);
      const vTime = readPlaybackTime(effectiveRate) + offsetSec;

      if (vTime < lastVideoTimeRef.current - 1.2) {
        activeRef.current = [];
        nextIndexRef.current = lowerBoundTime(comments, Math.max(0, vTime - 0.5));
      }
      lastVideoTimeRef.current = vTime;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      ctx.font = `600 ${fontPx}px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`;
      ctx.textBaseline = 'top';
      ctx.globalAlpha = style.opacity;
      ctx.lineJoin = 'round';
      ctx.lineWidth = style.strokeWidth;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.88)';

      // Prune expired items
      activeRef.current = activeRef.current.filter((d) => {
        const elapsed = vTime - d.emitTime;
        return elapsed >= -0.2 && elapsed <= d.durationSec;
      });

      const areaHeight = Math.max(lineHeight, height * style.area - 20);
      const areaRollingCap = Math.max(1, Math.floor(areaHeight / lineHeight));
      const maxRollingLanes =
        style.rollingLines === 0 ? 0 : Math.min(style.rollingLines, areaRollingCap);
      const maxTopLanes = style.topLines;
      const maxBottomLanes = style.bottomLines;

      // Emit new comments whose timestamp reached vTime
      let idx = nextIndexRef.current;
      while (idx < comments.length && comments[idx].time <= vTime + 0.05) {
        const c = comments[idx];
        idx++;

        if (vTime - c.time > 1.8) continue;
        if (activeRef.current.length >= maxCap) continue;

        const isMerged = Boolean(style.showMergeCount && c.repeatCount && c.repeatCount >= 2);
        const displayText = isMerged ? `${c.text} ×${c.repeatCount}` : c.text;
        const textWidth = Math.ceil(ctx.measureText(displayText).width);

        if (c.mode === 1) {
          if (maxRollingLanes <= 0) continue;
          const speedPx = (width + textWidth) / rollingDur;
          let chosenLane = -1;

          for (let lane = 0; lane < maxRollingLanes; lane++) {
            const laneItems = activeRef.current.filter((a) => a.mode === 1 && a.lane === lane);
            if (laneItems.length === 0) {
              chosenLane = lane;
              break;
            }
            const last = laneItems[laneItems.length - 1];
            const lastElapsed = vTime - last.emitTime;
            const lastX = width - lastElapsed * last.speedPxPerSec;
            const tailClear = lastX + last.width + 28 < width;
            if (!tailClear) continue;

            const prevRemainingSec = last.durationSec - lastElapsed;
            const newEnterTimeSec = width / speedPx;
            if (speedPx <= last.speedPxPerSec || newEnterTimeSec >= prevRemainingSec) {
              chosenLane = lane;
              break;
            }
          }

          if (chosenLane >= 0) {
            activeRef.current.push({
              cid: c.cid,
              text: displayText,
              color: c.color,
              mode: 1,
              emitTime: c.time,
              durationSec: rollingDur,
              speedPxPerSec: speedPx,
              width: textWidth,
              y: 12 + chosenLane * lineHeight,
              lane: chosenLane,
              isMerged,
            });
          }
        } else if (c.mode === 5) {
          if (maxTopLanes <= 0) continue;
          let chosenLane = -1;
          for (let lane = 0; lane < maxTopLanes; lane++) {
            const occupied = activeRef.current.some((a) => a.mode === 5 && a.lane === lane);
            if (!occupied) {
              chosenLane = lane;
              break;
            }
          }
          if (chosenLane >= 0) {
            activeRef.current.push({
              cid: c.cid,
              text: displayText,
              color: c.color,
              mode: 5,
              emitTime: c.time,
              durationSec: staticDur,
              speedPxPerSec: 0,
              width: textWidth,
              y: 12 + chosenLane * lineHeight,
              lane: chosenLane,
              isMerged,
            });
          }
        } else if (c.mode === 4) {
          if (maxBottomLanes <= 0) continue;
          let chosenLane = -1;
          for (let lane = 0; lane < maxBottomLanes; lane++) {
            const occupied = activeRef.current.some((a) => a.mode === 4 && a.lane === lane);
            if (!occupied) {
              chosenLane = lane;
              break;
            }
          }
          if (chosenLane >= 0) {
            activeRef.current.push({
              cid: c.cid,
              text: displayText,
              color: c.color,
              mode: 4,
              emitTime: c.time,
              durationSec: staticDur,
              speedPxPerSec: 0,
              width: textWidth,
              y: Math.max(12, height - 68 - (chosenLane + 1) * lineHeight),
              lane: chosenLane,
              isMerged,
            });
          }
        }
      }
      nextIndexRef.current = idx;

      // Draw active danmu
      for (const d of activeRef.current) {
        const x = d.mode === 1 ? width - (vTime - d.emitTime) * d.speedPxPerSec : (width - d.width) / 2;
        if (style.strokeWidth > 0) {
          ctx.strokeText(d.text, x, d.y);
        }
        ctx.fillStyle = d.isMerged && (!d.color || d.color === '#ffffff') ? '#fde68a' : d.color || '#ffffff';
        ctx.fillText(d.text, x, d.y);
      }

      ctx.globalAlpha = 1;
    };

    const tick = () => {
      renderFrame();
      if (playing) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    renderFrame();
    if (playing) {
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [comments, enabled, playing, playbackRate, offsetSec, style, videoRef]);

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none absolute inset-0 z-10 h-full w-full"
    />
  );
}
