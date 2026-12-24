import { useMemo, useState, type ReactNode } from 'react';

interface SmartImageProps {
  srcs: Array<string | null | undefined>;
  alt: string;
  className?: string;
  loading?: 'lazy' | 'eager';
  fallback?: ReactNode;
  onAllFailed?: () => void;
}

export function SmartImage({
  srcs,
  alt,
  className = '',
  loading,
  fallback = null,
  onAllFailed,
}: SmartImageProps) {
  const candidates = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const s of srcs) {
      if (s && !seen.has(s)) {
        seen.add(s);
        list.push(s);
      }
    }
    return list;
  }, [srcs]);

  const srcKey = candidates.join('|');
  const [cursor, setCursor] = useState<{ key: string; idx: number }>({ key: srcKey, idx: 0 });
  const activeIdx = cursor.key === srcKey ? cursor.idx : 0;

  if (candidates.length === 0 || activeIdx >= candidates.length) {
    return <>{fallback}</>;
  }

  return (
    <img
      src={candidates[activeIdx]}
      alt={alt}
      loading={loading}
      draggable={false}
      className={className}
      onError={() => {
        const next = activeIdx + 1;
        setCursor({ key: srcKey, idx: next });
        if (next >= candidates.length) {
          onAllFailed?.();
        }
      }}
    />
  );
}
