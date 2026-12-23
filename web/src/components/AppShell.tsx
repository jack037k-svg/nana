import React, { useMemo, useState } from 'react';
import { Drawer } from '@base-ui/react/drawer';
import { Check, Menu, SlidersHorizontal, X } from 'lucide-react';
import { useI18n } from '@/i18n';
import { useIsDesktop } from '@/lib/breakpoints';
import { extractCategoryStats } from '@/lib/tags';
import { useContinueReading, useServerInfo, useTagStats } from '@/queries/library';
import { computeFrequentTags, useTagClicks } from '@/stores/frequentTags';
import { SidebarActionRail } from './SidebarActionRail';
import { SidebarNavList } from './SidebarNavList';

interface AppShellProps {
  title: string;
  onTitleClick?: () => void;
  headerLeft?: React.ReactNode;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
}

export function AppShell({ title, onTitleClick, headerLeft, headerRight, children }: AppShellProps) {
  const { locale, t, formatCount } = useI18n();
  const isDesktop = useIsDesktop();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingNav, setEditingNav] = useState(false);
  const tagClicks = useTagClicks();

  const sidebarVisible = isDesktop || drawerOpen;
  const { data: info } = useServerInfo();
  const { data: recentForTags } = useContinueReading(sidebarVisible);
  const { data: sidebarTagStats } = useTagStats(sidebarVisible);

  const frequentTags = useMemo(
    () =>
      computeFrequentTags({
        recentArchives: recentForTags?.items,
        tagStats: sidebarTagStats,
        clickCounts: tagClicks,
        limit: 10,
        locale,
      }),
    [recentForTags?.items, sidebarTagStats, tagClicks, locale]
  );

  const categoryStats = useMemo(
    () => extractCategoryStats(sidebarTagStats ?? [], locale),
    [sidebarTagStats, locale]
  );

  const closeDrawer = () => {
    setDrawerOpen(false);
    setEditingNav(false);
  };

  const handleHeaderTitleClick = () => {
    onTitleClick?.();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const sidebarContent = (
    <div className="flex h-full bg-[var(--bg)]">
      <SidebarActionRail onCloseDrawer={closeDrawer} />

      <div className="flex min-w-0 flex-1 flex-col px-4 pt-safe-4 pb-safe-4">
        <div className="mb-3.5 px-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-lg font-bold tracking-tight">{t('nav.library')}</span>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => setEditingNav((v) => !v)}
                className={`flex h-8 w-8 items-center justify-center rounded-full transition ${
                  editingNav
                    ? 'bg-[var(--accent)] text-white'
                    : 'bg-[var(--surface)] text-[var(--fg-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--fg)]'
                }`}
                title={editingNav ? t('nav.doneEditMenu') : t('nav.editMenu')}
                aria-label={editingNav ? t('nav.doneEditMenu') : t('nav.editMenu')}
              >
                {editingNav ? <Check className="h-4 w-4" /> : <SlidersHorizontal className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={closeDrawer}
                className="rounded-full p-1.5 text-[var(--fg-muted)] hover:bg-[var(--surface-2)] lg:hidden"
                aria-label={t('nav.closeMenu')}
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>
          {info && (
            <div className="pt-0.5 text-[11px] tabular-nums text-[var(--fg-muted)]">
              {t('nav.totalBooks', { count: formatCount('book', info.totalArchives) })}
            </div>
          )}
        </div>

        <SidebarNavList
          editingNav={editingNav}
          categoryStats={categoryStats}
          frequentTags={frequentTags}
          onCloseDrawer={closeDrawer}
        />

        <div className="mt-4 rounded-2xl bg-[var(--surface)] p-3.5 text-xs text-[var(--fg-muted)]">
          <div className="flex items-center justify-between font-medium text-[var(--fg)]">
            <span>{info?.name || 'nana'}</span>
            {info?.version && <span className="text-[11px] text-[var(--fg-muted)]">v{info.version}</span>}
          </div>
          <p className="mt-0.5 truncate text-[11px]">{t('nav.readerTagline')}</p>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-[var(--app-height)] bg-[var(--bg)] text-[var(--fg)]">
      {/* Desktop persistent sidebar (mounted only on desktop viewports) */}
      {isDesktop && (
        <aside className="sticky top-0 h-[var(--app-height)] w-76 shrink-0 border-r border-[var(--border)]">
          {sidebarContent}
        </aside>
      )}

      {/* Mobile slide-over drawer (mounted only on mobile viewports) */}
      {!isDesktop && (
        <Drawer.Root
          open={drawerOpen}
          onOpenChange={(nextOpen) => {
            setDrawerOpen(nextOpen);
            if (!nextOpen) setEditingNav(false);
          }}
          swipeDirection="left"
        >
          <Drawer.Portal>
            <Drawer.Backdrop className="sheet-backdrop fixed inset-0 z-40 backdrop-blur-xs" />
            <Drawer.Viewport className="fixed inset-0 z-40 flex items-stretch justify-start">
              <Drawer.Popup className="drawer-left-popup relative h-full w-[calc(min(86vw,20rem)+3rem)] overflow-hidden rounded-r-3xl bg-[var(--bg)] shadow-2xl outline-none">
                <Drawer.Content className="h-full">{sidebarContent}</Drawer.Content>
              </Drawer.Popup>
            </Drawer.Viewport>
          </Drawer.Portal>
        </Drawer.Root>
      )}

      {/* Main content area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-x-clip">
        <header className="sticky top-0 z-20 bg-[var(--bg)]/90 px-4 pb-2.5 pt-safe-4 backdrop-blur-md sm:px-8 sm:pb-3">
          <div className="mx-auto flex w-full max-w-[1600px] items-center justify-between gap-3">
            {headerLeft ? (
              <div className="flex min-w-0 items-center">{headerLeft}</div>
            ) : (
              <div className="flex min-w-0 items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setDrawerOpen(true)}
                  className="-ml-1.5 rounded-full p-2 text-[var(--fg)] hover:bg-[var(--surface-2)] lg:hidden"
                  aria-label={t('nav.openMenu')}
                >
                  <Menu className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={handleHeaderTitleClick}
                  className="-ml-1.5 min-w-0 truncate rounded-xl px-1.5 py-0.5 text-left transition hover:bg-[var(--surface-2)]/70 active:opacity-70"
                  title={onTitleClick ? t('nav.resetToDefaultView') : t('nav.scrollToTop')}
                >
                  <h1 className="truncate text-lg font-bold tracking-tight sm:text-xl">{title}</h1>
                </button>
              </div>
            )}
            <div className="flex shrink-0 items-center gap-1.5">{headerRight}</div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 pb-24 pt-1.5 sm:px-8 sm:pt-2">{children}</main>
      </div>
    </div>
  );
}
