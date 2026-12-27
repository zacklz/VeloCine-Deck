import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { useBackLayer } from '../lib/backNav';

export interface GamepadSelectOption<T extends string | number = string> {
  value: T;
  label: string;
}

interface GamepadSelectProps<T extends string | number = string> {
  value: T;
  options: Array<GamepadSelectOption<T>>;
  onChange: (value: T) => void;
  prefix?: string;
  align?: 'left' | 'right';
  className?: string;
  buttonClassName?: string;
  menuClassName?: string;
}

export function GamepadSelect<T extends string | number = string>({
  value,
  options,
  onChange,
  prefix,
  align = 'right',
  className = '',
  buttonClassName = '',
  menuClassName = '',
}: GamepadSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const activeOptionRef = useRef<HTMLButtonElement>(null);

  const closeAndRestoreFocus = useCallback(() => {
    setOpen(false);
    window.setTimeout(() => {
      triggerRef.current?.focus({ preventScroll: true });
    }, 30);
  }, []);

  useBackLayer(open, closeAndRestoreFocus);

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => {
      const target =
        activeOptionRef.current ||
        rootRef.current?.querySelector<HTMLButtonElement>('[role="option"]');
      target?.focus({ preventScroll: true });
    }, 40);

    const onDocPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeAndRestoreFocus();
      }
    };
    document.addEventListener('mousedown', onDocPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('mousedown', onDocPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, closeAndRestoreFocus]);

  const current = options.find((o) => o.value === value) || options[0];

  return (
    <div ref={rootRef} className={`relative inline-block ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex h-11 items-center justify-between gap-2.5 rounded-xl border border-white/15 bg-[#111827] px-3.5 text-sm font-medium text-slate-100 shadow-sm transition hover:border-sky-400/50 hover:bg-[#162033] ${buttonClassName}`}
      >
        <span className="truncate">
          {prefix ? <span className="mr-1.5 text-slate-400">{prefix}</span> : null}
          {current?.label ?? ''}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-slate-400 transition-transform duration-150 ${
            open ? 'rotate-180 text-sky-400' : ''
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          data-focus-trap="true"
          className={`absolute z-50 mt-2 max-h-72 min-w-[11.5rem] overflow-y-auto rounded-2xl border border-white/15 bg-[#0f172a]/98 p-1.5 shadow-2xl backdrop-blur-xl ${
            align === 'right' ? 'right-0' : 'left-0'
          } ${menuClassName}`}
        >
          <div className="flex flex-col gap-1">
            {options.map((opt) => {
              const selected = opt.value === value;
              return (
                <button
                  key={String(opt.value)}
                  ref={selected ? activeOptionRef : undefined}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  data-autofocus={selected ? 'true' : undefined}
                  onClick={() => {
                    onChange(opt.value);
                    closeAndRestoreFocus();
                  }}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition ${
                    selected
                      ? 'bg-sky-500/20 font-semibold text-sky-200'
                      : 'text-slate-200 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                  {selected && <Check className="h-4 w-4 shrink-0 text-sky-400" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
