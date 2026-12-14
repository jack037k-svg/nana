import { SegmentedControl } from '@/components/SegmentedControl';
import { ToggleRow } from '@/components/ToggleRow';
import { useI18n } from '@/i18n';
import { VERTICAL_TAP_DIRECTION_OPTIONS } from '@/lib/readerLabels';
import { updateSettings, type NanaSettings } from '@/stores/settings';
import type { ReaderModeParts } from './readerModeParts';
import { TapPreview } from './ReaderSettingsPreviews';

const PRELOAD_AHEAD_OPTIONS = [2, 3, 4, 6, 8] as const;

interface ReaderOtherSettingsTabProps {
  settings: NanaSettings;
  parts: ReaderModeParts;
}

export function ReaderOtherSettingsTab({ settings, parts }: ReaderOtherSettingsTabProps) {
  const { t, formatCount } = useI18n();
  const isVertical = parts.primary === 'vertical';

  return (
    <div className="space-y-3">
      {/* CARD: Tap to turn pages */}
      <div className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
        <TapPreview
          primary={parts.primary}
          direction={parts.direction}
          tapTurnEnabled={settings.tapTurnEnabled}
          verticalTapDirection={settings.verticalTapDirection}
        />

        <div className="pt-0.5">
          <ToggleRow
            compact
            label={t('readerSettings.tapTurn')}
            desc={t('readerSettings.tapTurnDesc')}
            checked={settings.tapTurnEnabled}
            onChange={(next) => updateSettings({ tapTurnEnabled: next })}
          />
        </div>

        {isVertical && settings.tapTurnEnabled && (
          <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
            <span className="text-xs font-semibold">{t('readerSettings.tapZone')}</span>
            <SegmentedControl
              size="xs"
              value={settings.verticalTapDirection}
              onChange={(next) => updateSettings({ verticalTapDirection: next })}
              options={VERTICAL_TAP_DIRECTION_OPTIONS.map((opt) => ({
                value: opt.value,
                label: t(opt.labelKey),
              }))}
            />
          </div>
        )}
      </div>

      {/* CARD: Advanced */}
      <div className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
        <div className="text-xs font-bold text-[var(--fg-muted)]">{t('readerSettings.advancedHeading')}</div>

        <ToggleRow
          compact
          label={t('readerSettings.autoSingleWide')}
          desc={t('readerSettings.autoSingleWideDesc')}
          checked={settings.autoSingleWidePage}
          onChange={(next) => updateSettings({ autoSingleWidePage: next })}
        />

        <div className="border-t border-[var(--border)] pt-3">
          <ToggleRow
            compact
            label={t('readerSettings.keepScreenAwake')}
            desc={t('readerSettings.keepScreenAwakeDesc')}
            checked={settings.keepScreenAwake}
            onChange={(next) => updateSettings({ keepScreenAwake: next })}
          />
        </div>

        <div className="border-t border-[var(--border)] pt-3">
          <ToggleRow
            compact
            label={t('readerSettings.autoFullscreen')}
            desc={t('readerSettings.autoFullscreenDesc')}
            checked={settings.autoFullscreen}
            onChange={(next) => updateSettings({ autoFullscreen: next })}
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
  );
}
