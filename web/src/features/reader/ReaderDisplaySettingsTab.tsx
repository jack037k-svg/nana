import { SegmentedControl } from '@/components/SegmentedControl';
import { ToggleRow } from '@/components/ToggleRow';
import { useI18n, type MessageKey } from '@/i18n';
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

        {isContinuousAutoScroll ? (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold">{t('readerSettings.scrollSpeed')}</span>
              <span className="font-bold tabular-nums text-[var(--accent)]">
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
              <span className="font-bold tabular-nums text-[var(--accent)]">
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
  );
}
