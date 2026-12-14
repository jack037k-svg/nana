import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BookOpen, Menu } from 'lucide-react';
import { api } from '@/api/client';
import type { Archive } from '@/api/types';
import { ArchiveCard } from '@/components/ArchiveCard';
import {
  HorizontalArchiveShelf,
  SHELF_THUMB_WIDTH_CLASS_BY_DEVICE,
  SHELF_THUMB_WIDTH_PX,
} from '@/components/HorizontalArchiveShelf';
import { translate, useI18n, type Locale } from '@/i18n';
import { getReadStatus } from '@/lib/format';
import { queryKeys } from '@/queries/keys';
import { getCurrentLocale, updateSettings, useSettings, type ShelfThumbSize } from '@/stores/settings';

export type DeviceKind = 'mobile' | 'tablet' | 'desktop';
export type PreviewTab = 'mobile' | 'desktop';

/** Mirrors the breakpoints in VirtualArchiveGrid (640px / 1024px). */
export function getDeviceKind(width: number): DeviceKind {
  if (width < 640) return 'mobile';
  if (width < 1024) return 'tablet';
  return 'desktop';
}

export function getTabForDeviceKind(kind: DeviceKind): PreviewTab {
  return kind === 'mobile' ? 'mobile' : 'desktop';
}

export function tabBadge(
  kind: DeviceKind,
  tab: PreviewTab,
  locale: Locale = getCurrentLocale()
): string | null {
  return getTabForDeviceKind(kind) === tab ? translate(locale, 'displayPreview.currentDevice') : null;
}

export function resolveShelfWidthPx(size: ShelfThumbSize, tab: PreviewTab): number {
  return tab === 'mobile' ? SHELF_THUMB_WIDTH_PX[size].mobile : SHELF_THUMB_WIDTH_PX[size].desktop;
}

/**
 * Picks a small, stable sample of real archives for the preview:
 * one tankoubon / reading / new / completed item first (so badges and
 * progress bars show up like on the home shelf), then fills in
 * the original (title-sorted) order, de-duplicated by id.
 */
export function pickPreviewArchives(archives: readonly Archive[], limit = 14): Archive[] {
  const picked: Archive[] = [];
  const seen = new Set<string>();
  const push = (archive: Archive) => {
    if (picked.length >= limit || seen.has(archive.id)) return;
    seen.add(archive.id);
    picked.push(archive);
  };
  const firstWhere = (pred: (a: Archive) => boolean) => archives.find(pred);

  const tankoubon = firstWhere((a) => a.isTankoubon);
  if (tankoubon) push(tankoubon);
  const reading = firstWhere((a) => !a.isTankoubon && getReadStatus(a) === 'reading');
  if (reading) push(reading);
  const fresh = firstWhere((a) => !a.isTankoubon && getReadStatus(a) === 'new');
  if (fresh) push(fresh);
  const completed = firstWhere((a) => !a.isTankoubon && getReadStatus(a) === 'completed');
  if (completed) push(completed);

  for (const archive of archives) push(archive);
  return picked;
}

function useDeviceKind(): DeviceKind {
  const [kind, setKind] = useState<DeviceKind>(() =>
    typeof window === 'undefined' ? 'desktop' : getDeviceKind(window.innerWidth),
  );
  useEffect(() => {
    const update = () => setKind(getDeviceKind(window.innerWidth));
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return kind;
}

const NOOP = () => {};

/* ------------------------------------------------------------------ */
/* Preview frames (real archives via ArchiveCard / HorizontalArchiveShelf) */
/* ------------------------------------------------------------------ */

function PlaceholderCover({ loading = false }: { loading?: boolean }) {
  return (
    <div
      className={`flex aspect-[2/3] items-center justify-center rounded-xl bg-[var(--surface-2)] sm:rounded-2xl ${
        loading ? 'animate-pulse' : ''
      }`}
    >
      <BookOpen className="h-5 w-5 text-[var(--fg-muted)] opacity-40" aria-hidden />
    </div>
  );
}

function MobileGridPreview({ columns, archives, loading }: { columns: 2 | 3; archives: Archive[]; loading: boolean }) {
  const { t } = useI18n();
  return (
    <div className="mx-auto w-[280px] max-w-full rounded-[30px] border border-[var(--border)] bg-[var(--surface)] p-2 shadow-sm">
      <div className="mx-auto mb-2 mt-0.5 h-[5px] w-[72px] rounded-full bg-[var(--surface-3)]" aria-hidden />
      <div className="flex items-center justify-between px-1 pb-1.5 text-[10px] font-bold text-[var(--fg-muted)]">
        <span>{t('library.allBooks')}</span>
        <Menu className="h-3.5 w-3.5" aria-hidden />
      </div>
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}>
        {Array.from({ length: columns * 2 }).map((_, i) => {
          const book = archives[i];
          return book ? (
            <ArchiveCard key={book.id} archive={book} viewMode="grid" preview onOpen={NOOP} onDetails={NOOP} />
          ) : (
            <PlaceholderCover key={`empty-${i}`} loading={loading} />
          );
        })}
      </div>
    </div>
  );
}

function DesktopGridPreview({
  columns,
  archives,
  loading,
}: {
  columns: 4 | 5 | 6 | 7;
  archives: Archive[];
  loading: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-sm">
      <div className="flex items-center gap-2.5 border-b border-[var(--border)] bg-[var(--surface-2)] px-3 py-2" aria-hidden>
        <span className="h-[9px] w-[9px] shrink-0 rounded-full" style={{ background: '#f87171' }} />
        <span className="h-[9px] w-[9px] shrink-0 rounded-full" style={{ background: '#facc15' }} />
        <span className="h-[9px] w-[9px] shrink-0 rounded-full" style={{ background: '#4ade80' }} />
        <span className="mx-auto w-full max-w-[280px] flex-1 truncate rounded-full bg-[var(--surface)] px-2.5 py-0.5 text-center text-[10px] text-[var(--fg-muted)]">
          {t('displayPreview.desktopAddressBar')}
        </span>
      </div>
      <div className="p-2.5">
        <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}>
          {Array.from({ length: columns * 2 }).map((_, i) => {
            const book = archives[i];
            return book ? (
              <ArchiveCard key={book.id} archive={book} viewMode="grid" preview onOpen={NOOP} onDetails={NOOP} />
            ) : (
              <PlaceholderCover key={`empty-${i}`} loading={loading} />
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Pill segmented control                                              */
/* ------------------------------------------------------------------ */

interface PillOption<T extends string | number> {
  value: T;
  label: string;
}

function PillGroup<T extends string | number>({
  options,
  value,
  onSelect,
  ariaLabel,
}: {
  options: readonly PillOption<T>[];
  value: T;
  onSelect: (value: T) => void;
  ariaLabel: string;
}) {
  return (
    <div className="flex shrink-0 gap-1.5" role="group" aria-label={ariaLabel}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={String(option.value)}
            type="button"
            aria-pressed={active}
            onClick={() => onSelect(option.value)}
            className={`rounded-full px-3.5 py-1 text-xs font-bold transition ${
              active ? 'bg-[var(--accent)] text-white' : 'bg-[var(--surface-2)] hover:bg-[var(--surface-3)]'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

const MOBILE_COLUMN_VALUES = [2, 3] as const;
const DESKTOP_COLUMN_VALUES = [4, 5, 6, 7] as const;
const SHELF_SIZE_VALUES: readonly ShelfThumbSize[] = ['sm', 'md', 'lg'];

/* ------------------------------------------------------------------ */
/* Section                                                             */
/* ------------------------------------------------------------------ */

export function DisplayPreviewSection() {
  const settings = useSettings();
  const { locale, t, formatCount } = useI18n();
  const deviceKind = useDeviceKind();
  const [tab, setTab] = useState<PreviewTab>(() => getTabForDeviceKind(deviceKind));

  const mobileOptions: PillOption<2 | 3>[] = MOBILE_COLUMN_VALUES.map((n) => ({
    value: n,
    label: formatCount('column', n),
  }));
  const desktopOptions: PillOption<4 | 5 | 6 | 7>[] = DESKTOP_COLUMN_VALUES.map((n) => ({
    value: n,
    label: formatCount('column', n),
  }));
  const shelfOptions: PillOption<ShelfThumbSize>[] = SHELF_SIZE_VALUES.map((size) => ({
    value: size,
    label: t(`size.${size}`),
  }));
  const tabs: { key: PreviewTab; label: string }[] = [
    { key: 'mobile', label: t('displayPreview.tabMobile') },
    { key: 'desktop', label: t('displayPreview.tabDesktop') },
  ];

  const { data, isLoading } = useQuery({
    queryKey: queryKeys.displayPreviewArchives(settings.groupByTanks),
    queryFn: () =>
      api.search({ start: 0, sortby: 'title', order: 'asc', groupby_tanks: settings.groupByTanks }),
    staleTime: 5 * 60_000,
  });
  const previewArchives = useMemo(() => pickPreviewArchives(data?.data ?? []), [data]);
  const shelfArchives = previewArchives.slice(0, 8);
  const shelfWidthClass = SHELF_THUMB_WIDTH_CLASS_BY_DEVICE[settings.shelfThumbSize][tab];

  return (
    <div>
      <div
        role="tablist"
        aria-label={t('displayPreview.previewDeviceAria')}
        className="flex gap-1 rounded-2xl bg-[var(--surface-2)] p-[5px]"
      >
        {tabs.map(({ key, label }) => {
          const selected = tab === key;
          const badge = tabBadge(deviceKind, key, locale);
          return (
            <button
              key={key}
              type="button"
              role="tab"
              id={`display-tab-${key}`}
              aria-selected={selected}
              aria-controls={`display-preview-${key}`}
              onClick={() => setTab(key)}
              className={`flex flex-1 flex-wrap items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-sm font-bold transition ${
                selected
                  ? 'bg-[var(--tab-active-bg)] text-[var(--accent)] shadow-sm'
                  : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
              }`}
            >
              {label}
              {badge && (
                <span
                  className={`rounded-full px-1.5 py-px text-[9.5px] font-bold leading-[1.5] ${
                    selected ? 'bg-[var(--accent)] text-white' : 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  }`}
                >
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {tab === 'mobile' ? (
        <div
          role="tabpanel"
          id="display-preview-mobile"
          aria-labelledby="display-tab-mobile"
          className="mt-4 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-4">
            <div className="text-sm font-semibold">{t('displayPreview.gridColumns')}</div>
            <PillGroup
              options={mobileOptions}
              value={settings.gridColumnsMobile}
              onSelect={(n) => updateSettings({ gridColumnsMobile: n })}
              ariaLabel={t('displayPreview.mobileColumnsAria')}
            />
          </div>
          <div aria-hidden inert className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-3 py-3">
            <MobileGridPreview columns={settings.gridColumnsMobile} archives={previewArchives} loading={isLoading} />
          </div>
        </div>
      ) : (
        <div
          role="tabpanel"
          id="display-preview-desktop"
          aria-labelledby="display-tab-desktop"
          className="mt-4 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-4">
            <div className="text-sm font-semibold">{t('displayPreview.gridColumns')}</div>
            <PillGroup
              options={desktopOptions}
              value={settings.gridColumnsDesktop}
              onSelect={(n) => updateSettings({ gridColumnsDesktop: n })}
              ariaLabel={t('displayPreview.desktopColumnsAria')}
            />
          </div>
          <p className="text-[11px] leading-relaxed text-[var(--fg-muted)]">
            {t('displayPreview.tabletNote')}
          </p>
          <div aria-hidden inert className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-3 py-3">
            <DesktopGridPreview columns={settings.gridColumnsDesktop} archives={previewArchives} loading={isLoading} />
          </div>
        </div>
      )}

      <div className="mt-5 border-t border-[var(--border)] pt-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold">{t('displayPreview.shelfThumbSize')}</div>
            <div className="text-xs text-[var(--fg-muted)]">{t('displayPreview.shelfThumbSizeDesc')}</div>
          </div>
          <PillGroup
            options={shelfOptions}
            value={settings.shelfThumbSize}
            onSelect={(size) => updateSettings({ shelfThumbSize: size })}
            ariaLabel={t('displayPreview.shelfThumbSize')}
          />
        </div>
        <div aria-hidden inert className="mt-2.5 rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-3 py-3">
          <HorizontalArchiveShelf
            title={t('shelf.newArrivals')}
            archives={shelfArchives}
            loading={isLoading}
            widthClassOverride={shelfWidthClass}
            preview
            onOpen={NOOP}
            onDetails={NOOP}
            emptySlot={
              <>
                {Array.from({ length: 6 }).map((_, i) => (
                  <div
                    key={i}
                    className={`${shelfWidthClass} flex aspect-[2/3] shrink-0 snap-start items-center justify-center rounded-xl bg-[var(--surface-2)] transition-[width] duration-200 sm:rounded-2xl`}
                  >
                    <BookOpen className="h-5 w-5 text-[var(--fg-muted)] opacity-40" aria-hidden />
                  </div>
                ))}
              </>
            }
          />
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-[var(--fg-muted)]">
          {tab === 'mobile' ? t('displayPreview.tabWidthNoteMobile') : t('displayPreview.tabWidthNoteDesktop')}
        </p>
      </div>
    </div>
  );
}
