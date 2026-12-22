import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { SegmentedControl } from '@/components/SegmentedControl';
import { ToggleRow } from '@/components/ToggleRow';
import { useI18n, type MessageKey } from '@/i18n';
import {
  AUTO_SCROLL_INTERVAL_CONFIG,
  AUTO_SCROLL_SPEED_CONFIG,
  AUTO_SCROLL_SPEED_LABEL_KEYS,
  DEFAULT_AUTO_SCROLL_INTERVAL_PRESETS,
  DEFAULT_AUTO_SCROLL_SPEED_PRESETS,
  arePresetsEqual,
  updateAutoScrollPresetSlot,
  type AutoScrollPresetIndex,
} from '@/lib/autoScrollPresets';
import { FIT_MODE_OPTIONS, VERTICAL_AUTO_SCROLL_MODE_OPTIONS } from '@/lib/readerLabels';
import { updateSettings, type NanaSettings } from '@/stores/settings';
import type { PrimaryReadingMode, ReadingDirection, ReaderModeParts } from './readerModeParts';
import { AutoScrollPreview, FitPreview, ModePreview } from './ReaderSettingsPreviews';

const PRIMARY_MODE_OPTIONS: readonly { value: PrimaryReadingMode; labelKey: MessageKey }[] = [
  { value: 'single', labelKey: 'readerSettings.modeSingle' },
  { value: 'spread', labelKey: 'readerSettings.modeSpread' },
  { value: 'vertical', labelKey: 'readerSettings.modeVertical' },
];

const DIRECTION_OPTIONS: readonly { value: ReadingDirection; labelKey: MessageKey }[] = [
  { value: 'rtl', labelKey: 'readerSettings.directionRtl' },
  { value: 'ltr', labelKey: 'readerSettings.directionLtr' },
];

interface ReaderDisplaySettingsTabProps {
  settings: NanaSettings;
  parts: ReaderModeParts;
  previewUrls: readonly string[];
  onPrimaryChange: (next: PrimaryReadingMode) => void;
  onDirectionChange: (next: ReadingDirection) => void;
  onVerticalGapChange: (gapless: boolean) => void;
}

export function ReaderDisplaySettingsTab({
  settings,
  parts,
  previewUrls,
  onPrimaryChange,
  onDirectionChange,
  onVerticalGapChange,
}: ReaderDisplaySettingsTabProps) {
  const { t, formatCount } = useI18n();
  const isVertical = parts.primary === 'vertical';
  const isSpread = parts.primary === 'spread';
  const isContinuousAutoScroll = isVertical && settings.autoScrollVerticalMode === 'continuous';
  const [selectedIntervalIndex, setSelectedIntervalIndex] = useState<AutoScrollPresetIndex>(
    () => settings.autoScrollIntervalPresetIndex
  );
  const [selectedSpeedIndex, setSelectedSpeedIndex] = useState<AutoScrollPresetIndex>(
    () => settings.autoScrollVerticalSpeedPresetIndex
  );

  const isCustomized = isContinuousAutoScroll
    ? !arePresetsEqual(settings.autoScrollVerticalSpeedPresets, DEFAULT_AUTO_SCROLL_SPEED_PRESETS)
    : !arePresetsEqual(settings.autoScrollIntervalPresets, DEFAULT_AUTO_SCROLL_INTERVAL_PRESETS);

  const activeIndex = isContinuousAutoScroll ? selectedSpeedIndex : selectedIntervalIndex;
  const activeConfig = isContinuousAutoScroll ? AUTO_SCROLL_SPEED_CONFIG : AUTO_SCROLL_INTERVAL_CONFIG;
  const activePresets = isContinuousAutoScroll
    ? settings.autoScrollVerticalSpeedPresets
    : settings.autoScrollIntervalPresets;
  const activeValue = activePresets[activeIndex];
  const activeSlotLabel = isContinuousAutoScroll
    ? t(AUTO_SCROLL_SPEED_LABEL_KEYS[activeIndex])
    : t('readerSettings.autoScrollSlot', { index: activeIndex + 1 });
  const activeSliderLabel = isContinuousAutoScroll
    ? t('readerSettings.autoScrollSlotSpeed', { slot: activeSlotLabel })
    : t('readerSettings.autoScrollSlotInterval', { slot: activeSlotLabel });
  const formatAutoScrollValue = (value: number) =>
    isContinuousAutoScroll ? `${value} px/s` : formatCount('second', value);

  const handleResetPresets = () => {
    if (isContinuousAutoScroll) {
      updateSettings({ autoScrollVerticalSpeedPresets: [...DEFAULT_AUTO_SCROLL_SPEED_PRESETS] });
    } else {
      updateSettings({ autoScrollIntervalPresets: [...DEFAULT_AUTO_SCROLL_INTERVAL_PRESETS] });
    }
  };

  const handleSliderChange = (nextValue: number) => {
    if (isContinuousAutoScroll) {
      updateSettings({
        autoScrollVerticalSpeedPresets: updateAutoScrollPresetSlot(
          settings.autoScrollVerticalSpeedPresets,
          selectedSpeedIndex,
          nextValue,
          AUTO_SCROLL_SPEED_CONFIG
        ),
      });
    } else {
      updateSettings({
        autoScrollIntervalPresets: updateAutoScrollPresetSlot(
          settings.autoScrollIntervalPresets,
          selectedIntervalIndex,
          nextValue,
          AUTO_SCROLL_INTERVAL_CONFIG
        ),
      });
    }
  };

  return (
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
                onClick={() => onPrimaryChange(opt.value)}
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
              <SegmentedControl
                size="xs"
                value={parts.direction}
                onChange={onDirectionChange}
                options={DIRECTION_OPTIONS.map((opt) => ({ value: opt.value, label: t(opt.labelKey) }))}
              />
            </div>
          )}

          {isSpread && (
            <ToggleRow
              compact
              label={t('readerSettings.coverOffset')}
              desc={t('readerSettings.coverOffsetDesc')}
              checked={settings.spreadCoverOffset}
              onChange={(next) => updateSettings({ spreadCoverOffset: next })}
            />
          )}

          {isVertical && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-semibold">{t('readerSettings.pageGap')}</span>
              <SegmentedControl
                size="xs"
                value={parts.verticalGapless ? 'off' : 'on'}
                onChange={(v) => onVerticalGapChange(v === 'off')}
                options={[
                  { value: 'on', label: t('readerSettings.gapOn') },
                  { value: 'off', label: t('readerSettings.gapOff') },
                ]}
              />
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
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-bold text-[var(--fg-muted)]">{t('readerSettings.autoScrollHeading')}</div>
          {isCustomized && (
            <button
              type="button"
              onClick={handleResetPresets}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-semibold text-[var(--fg-muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
            >
              <RotateCcw className="h-3 w-3" />
              <span>{t('common.reset')}</span>
            </button>
          )}
        </div>
        <AutoScrollPreview
          primary={parts.primary}
          direction={parts.direction}
          spreadCoverOffset={settings.spreadCoverOffset}
          verticalGapless={parts.verticalGapless}
          autoScrollVerticalMode={settings.autoScrollVerticalMode}
          intervalPresets={settings.autoScrollIntervalPresets}
          selectedIntervalIndex={selectedIntervalIndex}
          onSelectIntervalIndex={setSelectedIntervalIndex}
          verticalSpeedPresets={settings.autoScrollVerticalSpeedPresets}
          selectedSpeedIndex={selectedSpeedIndex}
          onSelectSpeedIndex={setSelectedSpeedIndex}
          previewUrls={previewUrls}
        />

        {isVertical && (
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold">{t('readerSettings.autoScrollMode')}</span>
            <SegmentedControl
              size="xs"
              value={settings.autoScrollVerticalMode}
              onChange={(next) => updateSettings({ autoScrollVerticalMode: next })}
              options={VERTICAL_AUTO_SCROLL_MODE_OPTIONS.map((opt) => ({
                value: opt.value,
                label: t(opt.labelKey),
              }))}
            />
          </div>
        )}

        <div className="space-y-2">
          <div className="text-xs font-semibold">
            {isContinuousAutoScroll ? t('readerSettings.scrollSpeed') : t('readerSettings.pageInterval')}
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {activePresets.map((value, idx) => {
              const index = idx as AutoScrollPresetIndex;
              const active = index === activeIndex;
              const slotLabel = isContinuousAutoScroll
                ? t(AUTO_SCROLL_SPEED_LABEL_KEYS[index])
                : t('readerSettings.autoScrollSlot', { index: index + 1 });
              return (
                <button
                  key={index}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    isContinuousAutoScroll ? setSelectedSpeedIndex(index) : setSelectedIntervalIndex(index)
                  }
                  className={`flex flex-col items-center justify-center rounded-xl border px-2 py-2 transition ${
                    active
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--fg)] hover:bg-[var(--surface-3)]'
                  }`}
                >
                  <span className="text-[10px] font-semibold leading-tight opacity-80">{slotLabel}</span>
                  <span className="text-xs font-extrabold leading-tight tabular-nums">
                    {formatAutoScrollValue(value)}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="space-y-1.5 rounded-xl bg-[var(--surface-2)] p-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold">{activeSliderLabel}</span>
              <span className="font-bold tabular-nums text-[var(--accent)]">
                {formatAutoScrollValue(activeValue)}
              </span>
            </div>
            <input
              type="range"
              min={activeConfig.min}
              max={activeConfig.max}
              step={activeConfig.step}
              value={activeValue}
              aria-label={activeSliderLabel}
              onChange={(e) => handleSliderChange(Number(e.target.value))}
              className="w-full accent-[var(--accent)]"
            />
            <div className="flex items-center justify-between text-[10px] font-semibold tabular-nums text-[var(--fg-muted)]">
              <span>{formatAutoScrollValue(activeConfig.min)}</span>
              <span>{formatAutoScrollValue(activeConfig.max)}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
