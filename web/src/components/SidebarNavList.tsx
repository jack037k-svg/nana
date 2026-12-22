import { useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router';
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  EyeOff,
  Folder,
  GripVertical,
  Hash,
  Home,
  Lock,
  Star,
  Tag,
  UserRound,
} from 'lucide-react';
import type { TagStat } from '@/api/types';
import { useI18n, type MessageKey } from '@/i18n';
import { recordTagInteraction, type FrequentTagItem } from '@/stores/frequentTags';
import {
  DEFAULT_SIDEBAR_NAV_ITEMS,
  updateSettings,
  useSettings,
  type SidebarNavId,
} from '@/stores/settings';

const CATEGORY_SCOPED_PATHS = new Set(['/', '/books', '/favorites', '/history', '/artists', '/tags']);

const CUSTOMIZABLE_NAV_META: Record<
  SidebarNavId,
  { to: string; labelKey: MessageKey; icon: typeof Star }
> = {
  books: { to: '/books', labelKey: 'nav.allBooks', icon: BookOpen },
  favorites: { to: '/favorites', labelKey: 'nav.favorites', icon: Star },
  artists: { to: '/artists', labelKey: 'nav.artists', icon: UserRound },
  history: { to: '/history', labelKey: 'nav.history', icon: Clock },
  tags: { to: '/tags', labelKey: 'nav.tags', icon: Hash },
};

interface SidebarNavListProps {
  editingNav: boolean;
  categoryStats: TagStat[];
  frequentTags: FrequentTagItem[];
  onCloseDrawer: () => void;
}

export function SidebarNavList({ editingNav, categoryStats, frequentTags, onCloseDrawer }: SidebarNavListProps) {
  const settings = useSettings();
  const { t, formatNumber } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const isCategoryScopedRoute = CATEGORY_SCOPED_PATHS.has(location.pathname);
  const activeCategory = isCategoryScopedRoute
    ? new URLSearchParams(location.search).get('category')?.trim() || ''
    : '';
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  const moveNavItem = (fromIdx: number, toIdx: number) => {
    if (toIdx < 0 || toIdx >= settings.sidebarNavItems.length || fromIdx === toIdx) return;
    const next = [...settings.sidebarNavItems];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    updateSettings({ sidebarNavItems: next });
  };

  const toggleNavVisibility = (id: SidebarNavId) => {
    const next = settings.sidebarNavItems.map((item) =>
      item.id === id ? { ...item, visible: !item.visible } : item
    );
    updateSettings({ sidebarNavItems: next });
  };

  const resetNavItems = () => {
    updateSettings({ sidebarNavItems: DEFAULT_SIDEBAR_NAV_ITEMS.map((item) => ({ ...item })) });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pr-0.5">
      {editingNav && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-[11px] text-[var(--fg-muted)]">
          <span>{t('nav.reorderHint')}</span>
          <button
            type="button"
            onClick={resetNavItems}
            className="shrink-0 font-semibold text-[var(--accent)] hover:underline"
          >
            {t('common.reset')}
          </button>
        </div>
      )}

      <nav className="flex flex-col gap-1">
        {/* Fixed Home navigation item */}
        <NavLink
          to="/"
          end
          onClick={onCloseDrawer}
          className={() => {
            const isHomeActive = location.pathname === '/' && !activeCategory;
            return `flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-sm font-medium transition ${
              isHomeActive
                ? 'bg-[var(--surface-2)] font-semibold text-[var(--fg)]'
                : 'text-[var(--fg-muted)] hover:bg-[var(--surface)] hover:text-[var(--fg)]'
            }`;
          }}
        >
          <span className="flex min-w-0 items-center gap-3">
            <Home className="h-4 w-4 shrink-0" />
            <span className="truncate">{t('nav.home')}</span>
          </span>
          {editingNav && (
            <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[var(--fg-muted)]">
              <Lock className="h-3 w-3" /> {t('nav.pinned')}
            </span>
          )}
        </NavLink>

        {editingNav
          ? settings.sidebarNavItems.map((item, idx) => {
              const meta = CUSTOMIZABLE_NAV_META[item.id];
              const label = t(meta.labelKey);
              const Icon = meta.icon;
              const isOver = dragOverIndex === idx && dragIndex !== null && dragIndex !== idx;
              return (
                <div
                  key={item.id}
                  draggable
                  onDragStart={(e) => {
                    setDragIndex(idx);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragOverIndex !== idx) setDragOverIndex(idx);
                  }}
                  onDragLeave={() => {
                    if (dragOverIndex === idx) setDragOverIndex(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragIndex !== null) moveNavItem(dragIndex, idx);
                    setDragIndex(null);
                    setDragOverIndex(null);
                  }}
                  onDragEnd={() => {
                    setDragIndex(null);
                    setDragOverIndex(null);
                  }}
                  className={`flex items-center justify-between gap-1.5 rounded-2xl border px-2.5 py-2 text-sm transition ${
                    isOver
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                      : 'border-[var(--border)] bg-[var(--surface)]'
                  } ${item.visible ? 'text-[var(--fg)]' : 'opacity-50'}`}
                >
                  <div className="flex min-w-0 cursor-grab items-center gap-2 active:cursor-grabbing">
                    <GripVertical className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className={`truncate text-xs font-medium ${item.visible ? '' : 'line-through'}`}>
                      {label}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveNavItem(idx, idx - 1)}
                      className="rounded-lg p-1 text-[var(--fg-muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--fg)] disabled:opacity-30"
                      aria-label={t('nav.moveItemUp', { label })}
                      title={t('nav.moveUp')}
                    >
                      <ChevronUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === settings.sidebarNavItems.length - 1}
                      onClick={() => moveNavItem(idx, idx + 1)}
                      className="rounded-lg p-1 text-[var(--fg-muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--fg)] disabled:opacity-30"
                      aria-label={t('nav.moveItemDown', { label })}
                      title={t('nav.moveDown')}
                    >
                      <ChevronDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleNavVisibility(item.id)}
                      className={`rounded-lg p-1 transition hover:bg-[var(--surface-2)] ${
                        item.visible ? 'text-[var(--accent)]' : 'text-[var(--fg-muted)]'
                      }`}
                      aria-label={item.visible ? t('nav.hideItem', { label }) : t('nav.showItem', { label })}
                      title={item.visible ? t('nav.hide') : t('nav.show')}
                    >
                      {item.visible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>
              );
            })
          : settings.sidebarNavItems
              .filter((item) => item.visible)
              .map((item) => {
                const meta = CUSTOMIZABLE_NAV_META[item.id];
                const Icon = meta.icon;
                return (
                  <NavLink
                    key={item.id}
                    to={meta.to}
                    onClick={onCloseDrawer}
                    className={({ isActive }) =>
                      `flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-sm font-medium transition ${
                        isActive
                          ? 'bg-[var(--surface-2)] font-semibold text-[var(--fg)]'
                          : 'text-[var(--fg-muted)] hover:bg-[var(--surface)] hover:text-[var(--fg)]'
                      }`
                    }
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{t(meta.labelKey)}</span>
                  </NavLink>
                );
              })}
      </nav>

      {/* Categories direct list */}
      {categoryStats.length > 0 && (
        <div className="mt-5 border-t border-[var(--border)] pt-4">
          <div className="mb-2 flex items-center gap-1.5 px-1.5 text-[11px] font-bold tracking-wide text-[var(--fg-muted)]">
            <Folder className="h-3.5 w-3.5" />
            <span>{t('nav.categoriesSection')}</span>
          </div>
          <div className="flex flex-col gap-0.5">
            {categoryStats.map((cat) => {
              const selected = activeCategory.toLowerCase() === cat.text.toLowerCase();
              return (
                <button
                  key={cat.text}
                  type="button"
                  onClick={() => {
                    onCloseDrawer();
                    if (isCategoryScopedRoute) {
                      const nextParams = new URLSearchParams(location.search);
                      if (selected) nextParams.delete('category');
                      else nextParams.set('category', cat.text);
                      const qs = nextParams.toString();
                      navigate(qs ? `${location.pathname}?${qs}` : location.pathname);
                    } else {
                      navigate(`/?category=${encodeURIComponent(cat.text)}`);
                    }
                  }}
                  className={`flex items-center justify-between gap-2 rounded-2xl px-3 py-2 text-left text-sm font-medium transition ${
                    selected
                      ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                      : 'text-[var(--fg-muted)] hover:bg-[var(--surface)] hover:text-[var(--fg)]'
                  }`}
                >
                  <span className="min-w-0 truncate">{cat.text}</span>
                  <span className="shrink-0 text-[11px] tabular-nums opacity-70">{formatNumber(cat.count)}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Frequently viewed tags */}
      {frequentTags.length > 0 && (
        <div className="mt-5 border-t border-[var(--border)] pt-4">
          <div className="mb-2.5 flex items-center gap-1.5 px-1.5 text-[11px] font-bold tracking-wide text-[var(--fg-muted)]">
            <Tag className="h-3.5 w-3.5" />
            <span>{t('nav.frequentTags')}</span>
          </div>
          <div className="flex flex-wrap gap-1.5 px-0.5">
            {frequentTags.map((tag) => (
              <button
                key={tag.key}
                type="button"
                onClick={() => {
                  recordTagInteraction(tag.namespace, tag.text);
                  onCloseDrawer();
                  navigate(`/?q=${encodeURIComponent(tag.query)}`);
                }}
                title={tag.namespace ? `${tag.namespace}:${tag.text}` : tag.text}
                className="max-w-full truncate rounded-full bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--fg-muted)] shadow-2xs transition hover:bg-[var(--accent)] hover:text-white"
              >
                {tag.text}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
