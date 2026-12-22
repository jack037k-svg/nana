import { Folder, Play, Shuffle, Sparkles, Star, Tag, UserRound } from 'lucide-react';
import type { HomeShelf } from '@/api/types';

export function HomeShelfIcon({
  shelf,
  className = 'h-4 w-4 shrink-0',
}: {
  shelf: HomeShelf;
  className?: string;
}) {
  if (shelf.type === 'continue') return <Play className={`${className} fill-current`} />;
  if (shelf.type === 'random_artists') return <UserRound className={className} />;
  if (shelf.favoriteOnly) return <Star className={`${className} fill-current`} />;
  if ((shelf.sort ?? 'dateAdded') === 'random') return <Shuffle className={className} />;
  if (shelf.sort === 'dateAdded' || shelf.newOnly) return <Sparkles className={className} />;
  if (shelf.category?.trim()) return <Folder className={className} />;
  return <Tag className={className} />;
}
