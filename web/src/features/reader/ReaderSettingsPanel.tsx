import { useEffect, useRef, useState } from 'react';
import { useI18n, type MessageKey } from '@/i18n';
import {
  FIT_MODE_OPTIONS,
  VERTICAL_AUTO_SCROLL_MODE_OPTIONS,
  VERTICAL_TAP_DIRECTION_OPTIONS,
} from '@/lib/readerLabels';
import { updateSettings, useSettings } from '@/stores/settings';
import {
  composeReadingMode,
  decomposeReadingMode,
  type PrimaryReadingMode,
  type ReadingDirection,
} from './readerModeParts';
import { AutoScrollPreview, FitPreview, ModePreview, TapPreview } from './ReaderSettingsPreviews';

type SettingsTab = 'display' | 'other';

const PRIMARY_MODE_OPTIONS: readonly { value: PrimaryReadingMode; labelKey: MessageKey }[] = [
  { value: 'single', labelKey: 'readerSettings.modeSingle' },
  { value: 'spread', labelKey: 'readerSettings.modeSpread' },
  { value: 'vertical', labelKey: 'readerSettings.modeVertical' },
];

const DIRECTION_OPTIONS: readonly { value: ReadingDirection; labelKey: MessageKey }[] = [
  { value: 'rtl', labelKey: 'readerSettings.directionRtl' },
  { value: 'ltr', labelKey: 'readerSettings.directionLtr' },
];

const PRELOAD_AHEAD_OPTIONS = [2, 3, 4, 6, 8] as const;

function CompactSwitch({
  checked,
  onChange,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200 ${
        checked ? 'bg-[var(--accent)]' : 'bg-[var(--surface-3)]'
      }`}
    >
      <span
        className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all duration-200 ${
          checked ? 'left-[22px]' : 'left-0.5'
        }`}
      />
    </button>
  );
}

interface ReaderSettingsPanelProps {
  previewUrls: readonly string[];
  className?: string;
}

export function ReaderSettingsPanel({ previewUrls, className = '' }: ReaderSettingsPanelProps) {
  const settings = useSettings();
  const { t, formatCount } = useI18n();
  const [activeTab, setActiveTab] = useState<SettingsTab>('display');
  const lastDirectionRef = useRef<ReadingDirection>(
    settings.readingMode === 'single-rtl' || settings.readingMode === 'spread-rtl' ? 'rtl' : 'ltr'
  );

  useEffect(() => {
    if (settings.readingMode === 'single-rtl' || settings.readingMode === 'spread-rtl') {
      lastDirectionRef.current = 'rtl';
    } else if (settings.readingMode === 'single-ltr' || settings.readingMode === 'spread-ltr') {
      lastDirectionRef.current = 'ltr';
    }
  }, [settings.readingMode]);

  const parts = decomposeReadingMode(settings.readingMode, lastDirectionRef.current);
  const isVertical = parts.primary === 'vertical';
  const isSpread = parts.primary === 'spread';
  const isContinuousAutoScroll = isVertical && settings.autoScrollVerticalMode === 'continuous';

  const handlePrimaryChange = (nextPrimary: PrimaryReadingMode) => {
    if (parts.primary === nextPrimary) return;
    updateSettings({
      readingMode: composeReadingMode({
        ...parts,
        primary: nextPrimary,
      }),
    });
  };

  const handleDirectionChange = (nextDir: ReadingDirection) => {
    lastDirectionRef.current = nextDir;
    updateSettings({
      readingMode: composeReadingMode({
        ...parts,
        direction: nextDir,
      }),
    });
  };

  const handleVerticalGapChange = (gapless: boolean) => {
    updateSettings({
      readingMode: composeReadingMode({
        ...parts,
        primary: 'vertical',
        verticalGapless: gapless,
      }),
    });
  };

  return (
    <div className={`space-y-3 ${className}`}>
      {/* Top 2 Tabs: Display / Other */}
      <div className="grid grid-cols-2 gap-1 rounded-2xl bg-[var(--surface-2)] p-1" role="tablist">
        {(
          [
            { id: 'display', labelKey: 'readerSettings.tabDisplay' },
            { id: 'other', labelKey: 'readerSettings.tabOther' },
          ] as const
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-xl py-2 text-xs font-bold transition ${
                active
                  ? 'bg-[var(--tab-active-bg)] text-[var(--accent)] shadow-xs'
                  : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
              }`}
            >
              {t(tab.labelKey)}
            </button>
          );
        })}
      </div>

      {activeTab === 'display' ? (
        <div className="space-y-3">
          {/* CARD: Reading mode */}
          <div className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
            <div className="grid grid-cols-3 gap-1 rounded-2xl bg-[var(--surface-2)] p-1" role="tablist">
              {PRIMARY_MODE_OPTIONS.map((opt) => {
                const active = parts.primary === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => handlePrimaryChange(opt.value)}
                    className={`rounded-xl py-2 text-xs font-bold transition ${
                      active
                        ? 'bg-[var(--tab-active-bg)] text-[var(--accent)] shadow-xs'
                        : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
                    }`}
                  >
                    {t(opt.labelKey)}
                  </button>
                );
              })}
            </div>

            <ModePreview
              primary={parts.primary}
              direction={parts.direction}
              spreadCoverOffset={settings.spreadCoverOffset}
              verticalGapless={parts.verticalGapless}
              previewUrls={previewUrls}
            />

            <div className="space-y-3 pt-0.5">
              {!isVertical && (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold">{t('readerSettings.direction')}</span>
                  <div className="flex rounded-xl bg-[var(--surface-2)] p-0.5 text-xs font-bold">
                    {DIRECTION_OPTIONS.map((opt) => {
                      const active = parts.direction === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => handleDirectionChange(opt.value)}
                          className={`rounded-lg px-3 py-1.5 transition ${
                            active ? 'bg-[var(--accent)] text-white' : 'text-[var(--fg-muted)]'
                          }`}
                        >
                          {t(opt.labelKey)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {isSpread && (
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold">{t('readerSettings.coverOffset')}</div>
                    <div className="text-xs text-[var(--fg-muted)]">{t('readerSettings.coverOffsetDesc')}</div>
                  </div>
                  <CompactSwitch
                    checked={settings.spreadCoverOffset}
                    onChange={(next) => updateSettings({ spreadCoverOffset: next })}
                    ariaLabel={t('readerSettings.coverOffset')}
                  />
                </div>
              )}

              {isVertical && (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold">{t('readerSettings.pageGap')}</span>
                  <div className="flex rounded-xl bg-[var(--surface-2)] p-0.5 text-xs font-bold">
                    <button
                      type="button"
                      onClick={() => handleVerticalGapChange(false)}
                      className={`rounded-lg px-3.5 py-1.5 transition ${
                        !parts.verticalGapless ? 'bg-[var(--accent)] text-white' : 'text-[var(--fg-muted)]'
                      }`}
                    >
                      {t('readerSettings.gapOn')}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleVerticalGapChange(true)}
                      className={`rounded-lg px-3.5 py-1.5 transition ${
                        parts.verticalGapless ? 'bg-[var(--accent)] text-white' : 'text-[var(--fg-muted)]'
                      }`}
                    >
                      {t('readerSettings.gapOff')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* CARD: Image fit */}
          <div className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
            <div className="text-xs font-bold text-[var(--fg-muted)]">{t('readerSettings.fitHeading')}</div>

            <FitPreview fitMode={settings.fitMode} previewUrls={previewUrls} />

            <div className="grid grid-cols-3 gap-1.5">
              {FIT_MODE_OPTIONS.map((opt) => {
                const active = settings.fitMode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => updateSettings({ fitMode: opt.value })}
                    className={`rounded-xl px-2 py-2 text-xs font-bold transition ${
                      active
                        ? 'bg-[var(--accent)] text-white'
                        : 'bg-[var(--surface-2)] text-[var(--fg)] hover:bg-[var(--surface-3)]'
                    }`}
                  >
                    {t(opt.labelKey)}
                  </button>
                );
              })}
            </div>
          </div>

          {/* CARD: Auto-scroll */}
          <div className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
            <div className="text-xs font-bold text-[var(--fg-muted)]">{t('readerSettings.autoScrollHeading')}</div>

            <AutoScrollPreview
              primary={parts.primary}
              direction={parts.direction}
              spreadCoverOffset={settings.spreadCoverOffset}
              verticalGapless={parts.verticalGapless}
              autoScrollVerticalMode={settings.autoScrollVerticalMode}
              autoScrollIntervalSec={settings.autoScrollIntervalSec}
              autoScrollVerticalSpeed={settings.autoScrollVerticalSpeed}
              previewUrls={previewUrls}
            />

            {isVertical && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-semibold">{t('readerSettings.autoScrollMode')}</span>
                <div className="flex rounded-xl bg-[var(--surface-2)] p-0.5 text-xs font-bold">
                  {VERTICAL_AUTO_SCROLL_MODE_OPTIONS.map((opt) => {
                    const active = settings.autoScrollVerticalMode === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => updateSettings({ autoScrollVerticalMode: opt.value })}
                        className={`rounded-lg px-3 py-1.5 transition ${
                          active ? 'bg-[var(--accent)] text-white' : 'text-[var(--fg-muted)]'
                        }`}
                      >
                        {t(opt.labelKey)}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {isContinuousAutoScroll ? (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold">{t('readerSettings.scrollSpeed')}</span>
                  <span className="font-bold text-[var(--accent)] tabular-nums">
                    {settings.autoScrollVerticalSpeed} px/s
                  </span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={240}
                  step={10}
                  value={settings.autoScrollVerticalSpeed}
                  onChange={(e) => updateSettings({ autoScrollVerticalSpeed: Number(e.target.value) })}
                  className="w-full accent-[var(--accent)]"
                />
              </div>
            ) : (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold">{t('readerSettings.pageInterval')}</span>
                  <span className="font-bold text-[var(--accent)] tabular-nums">
                    {formatCount('second', settings.autoScrollIntervalSec)}
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={30}
                  step={1}
                  value={settings.autoScrollIntervalSec}
                  onChange={(e) => updateSettings({ autoScrollIntervalSec: Number(e.target.value) })}
                  className="w-full accent-[var(--accent)]"
                />
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {/* CARD: Tap to turn pages */}
          <div className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
            <TapPreview
              primary={parts.primary}
              direction={parts.direction}
              tapTurnEnabled={settings.tapTurnEnabled}
              verticalTapDirection={settings.verticalTapDirection}
            />

            <div className="flex items-center justify-between gap-3 pt-0.5">
              <div>
                <div className="text-xs font-semibold">{t('readerSettings.tapTurn')}</div>
                <div className="text-xs text-[var(--fg-muted)]">{t('readerSettings.tapTurnDesc')}</div>
              </div>
              <CompactSwitch
                checked={settings.tapTurnEnabled}
                onChange={(next) => updateSettings({ tapTurnEnabled: next })}
                ariaLabel={t('readerSettings.tapTurn')}
              />
            </div>

            {isVertical && settings.tapTurnEnabled && (
              <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
                <span className="text-xs font-semibold">{t('readerSettings.tapZone')}</span>
                <div className="flex rounded-xl bg-[var(--surface-2)] p-0.5 text-xs font-bold">
                  {VERTICAL_TAP_DIRECTION_OPTIONS.map((opt) => {
                    const active = settings.verticalTapDirection === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => updateSettings({ verticalTapDirection: opt.value })}
                        className={`rounded-lg px-3 py-1.5 transition ${
                          active ? 'bg-[var(--accent)] text-white' : 'text-[var(--fg-muted)]'
                        }`}
                      >
                        {t(opt.labelKey)}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* CARD: Advanced */}
          <div className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
            <div className="text-xs font-bold text-[var(--fg-muted)]">{t('readerSettings.advancedHeading')}</div>

            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold">{t('readerSettings.autoSingleWide')}</div>
                <div className="text-xs text-[var(--fg-muted)]">{t('readerSettings.autoSingleWideDesc')}</div>
              </div>
              <CompactSwitch
                checked={settings.autoSingleWidePage}
                onChange={(next) => updateSettings({ autoSingleWidePage: next })}
                ariaLabel={t('readerSettings.autoSingleWide')}
              />
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
              <div>
                <div className="text-xs font-semibold">{t('readerSettings.keepScreenAwake')}</div>
                <div className="text-xs text-[var(--fg-muted)]">{t('readerSettings.keepScreenAwakeDesc')}</div>
              </div>
              <CompactSwitch
                checked={settings.keepScreenAwake}
                onChange={(next) => updateSettings({ keepScreenAwake: next })}
                ariaLabel={t('readerSettings.keepScreenAwake')}
              />
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
              <div>
                <div className="text-xs font-semibold">{t('readerSettings.autoFullscreen')}</div>
                <div className="text-xs text-[var(--fg-muted)]">{t('readerSettings.autoFullscreenDesc')}</div>
              </div>
              <CompactSwitch
                checked={settings.autoFullscreen}
                onChange={(next) => updateSettings({ autoFullscreen: next })}
                ariaLabel={t('readerSettings.autoFullscreen')}
              />
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
              <span className="text-xs font-semibold">{t('readerSettings.preloadAhead')}</span>
              <select
                value={settings.preloadAhead}
                onChange={(e) => updateSettings({ preloadAhead: Number(e.target.value) })}
                aria-label={t('readerSettings.preloadAhead')}
                className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-xs font-semibold text-[var(--fg)]"
              >
                {PRELOAD_AHEAD_OPTIONS.map((n) => (
                  <option key={n} value={n}>
                    {formatCount('page', n)}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
