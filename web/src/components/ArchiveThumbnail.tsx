import { memo, useEffect, useRef, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { api } from '@/api/client';
import { useCoverPageOverride } from '@/stores/coverOverride';

interface ArchiveThumbnailProps {
  id: string;
  title: string;
  page?: number;
  priority?: boolean;
  className?: string;
}

export const ArchiveThumbnail = memo(function ArchiveThumbnail({
  id,
  title,
  page,
  priority = false,
  className = '',
}: ArchiveThumbnailProps) {
  const overridePage = useCoverPageOverride(id);
  const effectivePage = page ?? overridePage;
  const src = api.thumbnailUrl(id, { page: effectivePage });
  const imgRef = useRef<HTMLImageElement>(null);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setFailed(false);
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setLoaded(true);
    } else {
      setLoaded(false);
    }
  }, [src]);

  if (failed) {
    return (
      <div className={`flex items-center justify-center bg-[var(--surface-2)] text-[var(--fg-muted)] ${className}`}>
        <BookOpen className="h-8 w-8 opacity-40" />
      </div>
    );
  }

  return (
    <div className={`relative overflow-hidden bg-[var(--surface-2)] ${className}`}>
      {!priority && !loaded && <div className="absolute inset-0 animate-pulse bg-[var(--surface-2)]" />}
      <img
        ref={imgRef}
        src={src}
        alt={title}
        loading={priority ? 'eager' : 'lazy'}
        fetchPriority={priority ? 'high' : undefined}
        decoding="async"
        draggable={false}
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
        className={
          priority
            ? 'h-full w-full object-cover'
            : `h-full w-full object-cover transition-opacity duration-200 ${loaded ? 'opacity-100' : 'opacity-0'}`
        }
      />
    </div>
  );
});
