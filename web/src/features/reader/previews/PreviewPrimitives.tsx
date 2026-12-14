import { useEffect, useRef, useState } from 'react';

export const MAX_PREVIEW_PAGES = 5;

export type PreviewAnimKind = '' | 'r' | 'l' | 'v' | 's';

export function animClass(kind: PreviewAnimKind): string {
  switch (kind) {
    case 'r':
      return 'reader-preview-enter-r';
    case 'l':
      return 'reader-preview-enter-l';
    case 'v':
      return 'reader-preview-enter-v';
    case 's':
      return 'reader-preview-enter-s';
    default:
      return '';
  }
}

export function resolvePageUrl(urls: readonly string[], pageIndex: number): string | null {
  if (urls.length === 0) return null;
  return urls[pageIndex % urls.length] ?? null;
}

/** Increments a nonce whenever `key` changes after initial mount (for one-shot CSS enter animations). */
export function useChangeNonce(key: string): number {
  const prevRef = useRef(key);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (prevRef.current !== key) {
      prevRef.current = key;
      setNonce((n) => n + 1);
    }
  }, [key]);

  return nonce;
}

export function PreviewFallbackPage({
  width,
  height,
  className = '',
}: {
  width: number;
  height: number;
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      style={{ width: `${width}px`, height: `${height}px` }}
      className={`flex shrink-0 flex-col justify-between bg-gradient-to-b from-[#252a36] to-[#1a1e28] p-2 ${className}`}
    >
      <div className="space-y-1.5 pt-4">
        <div className="h-1.5 w-3/4 rounded-full bg-white/12" />
        <div className="h-1.5 w-1/2 rounded-full bg-white/8" />
      </div>
      <div className="h-8 w-full rounded bg-white/6" />
    </div>
  );
}

export function NaturalPageImage({
  url,
  alt,
  maxWidth,
  maxHeight,
  className = '',
}: {
  url: string | null;
  alt: string;
  maxWidth: number;
  maxHeight: number;
  className?: string;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImg = Boolean(url) && failedUrl !== url;

  if (showImg && url) {
    return (
      <img
        src={url}
        alt={alt}
        draggable={false}
        decoding="async"
        onError={() => setFailedUrl(url)}
        style={{ maxWidth: `${maxWidth}px`, maxHeight: `${maxHeight}px` }}
        className={`block h-auto w-auto select-none ${className}`}
      />
    );
  }

  const fallbackW = Math.min(maxWidth, Math.max(36, Math.round(maxHeight * 0.65)));
  return <PreviewFallbackPage width={fallbackW} height={maxHeight} className={className} />;
}

export function PageCardWithBadge({
  url,
  badge,
  maxWidth,
  maxHeight,
  rounded = true,
  dim = false,
}: {
  url: string | null;
  badge: string;
  maxWidth: number;
  maxHeight: number;
  rounded?: boolean;
  dim?: boolean;
}) {
  return (
    <div
      className={`relative inline-flex shrink-0 overflow-hidden border border-white/15 bg-[#141720] shadow-md transition-all duration-300 ${
        rounded ? 'rounded-[5px]' : 'rounded-none'
      } ${dim ? 'opacity-50' : ''}`}
    >
      <NaturalPageImage url={url} alt={badge} maxWidth={maxWidth} maxHeight={maxHeight} />
      <span className="reader-preview-page-badge">{badge}</span>
    </div>
  );
}

export function CleanMiniPage({
  url,
  alt,
  maxWidth,
  maxHeight,
}: {
  url: string | null;
  alt: string;
  maxWidth: number;
  maxHeight: number;
}) {
  return (
    <div className="inline-flex shrink-0 overflow-hidden rounded-[3px] shadow-sm">
      <NaturalPageImage url={url} alt={alt} maxWidth={maxWidth} maxHeight={maxHeight} />
    </div>
  );
}
