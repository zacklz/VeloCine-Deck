import { useRef, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface HorizontalRowProps {
  title: string;
  subtitle?: string;
  onSeeAll?: () => void;
  children: ReactNode;
}

export function HorizontalRow({ title, subtitle, onSeeAll, children }: HorizontalRowProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  const scrollByDir = (dir: -1 | 1) => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = Math.max(320, el.clientWidth * 0.78);
    el.scrollBy({ left: dir * distance, behavior: 'smooth' });
  };

  return (
    <section className="space-y-1.5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <h2 className="text-lg font-bold tracking-tight text-white md:text-xl">{title}</h2>
          {subtitle && <span className="text-xs text-slate-400">{subtitle}</span>}
        </div>

        <div className="flex items-center gap-2">
          <div className="hidden md:flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => scrollByDir(-1)}
              aria-label="向左滚动"
              className="vc-btn-icon flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/15 hover:text-white"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => scrollByDir(1)}
              aria-label="向右滚动"
              className="vc-btn-icon flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/15 hover:text-white"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          {onSeeAll && (
            <button
              type="button"
              onClick={onSeeAll}
              className="vc-btn-glass inline-flex h-9 items-center gap-1 rounded-full border border-white/10 bg-white/5 px-3.5 text-xs font-medium text-slate-300 hover:text-white"
            >
              <span>全部</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <div
        ref={scrollRef}
        data-focus-row="true"
        className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 py-3.5 scroll-px-4 scroll-smooth snap-x snap-mandatory md:-mx-3 md:gap-4 md:px-3 md:py-3.5 md:scroll-px-3"
      >
        {children}
      </div>
    </section>
  );
}
