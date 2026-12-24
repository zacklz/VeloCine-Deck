import { useInputMode } from './inputMode';
import type { GamepadHintItem } from './types';

interface GamepadHintBarProps {
  hints: GamepadHintItem[];
  className?: string;
}

export function GamepadHintBar({ hints, className = '' }: GamepadHintBarProps) {
  const inputMode = useInputMode();

  if (inputMode !== 'gamepad' || hints.length === 0) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none fixed bottom-4 right-5 z-[60] flex flex-wrap items-center gap-2 rounded-2xl border border-white/15 bg-[#090d16]/88 px-3.5 py-2 text-xs text-slate-200 shadow-2xl backdrop-blur-xl ${className}`}
    >
      {hints.map((hint) => (
        <span key={`${hint.key}-${hint.label}`} className="inline-flex items-center gap-1.5">
          <kbd className="inline-flex min-w-[22px] items-center justify-center rounded-md border border-white/25 bg-white/12 px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none text-sky-200 shadow-sm">
            {hint.key}
          </kbd>
          <span className="text-[11px] font-medium text-slate-200">{hint.label}</span>
        </span>
      ))}
    </div>
  );
}
