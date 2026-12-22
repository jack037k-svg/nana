import { useState } from 'react';
import { useI18n } from '@/i18n';
import { updateSettings, useSettings } from '@/stores/settings';
import {
  composeReadingMode,
  decomposeReadingMode,
  type PrimaryReadingMode,
  type ReadingDirection,
} from './readerModeParts';
import { ReaderDisplaySettingsTab } from './ReaderDisplaySettingsTab';
import { ReaderOtherSettingsTab } from './ReaderOtherSettingsTab';

type SettingsTab = 'display' | 'other';

interface ReaderSettingsPanelProps {
  previewUrls: readonly string[];
  className?: string;
}

export function ReaderSettingsPanel({ previewUrls, className = '' }: ReaderSettingsPanelProps) {
  const settings = useSettings();
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<SettingsTab>('display');
  const [lastDirection, setLastDirection] = useState<ReadingDirection>(() =>
    settings.readingMode === 'single-rtl' || settings.readingMode === 'spread-rtl' ? 'rtl' : 'ltr'
  );

  const effectiveDirection: ReadingDirection =
    settings.readingMode === 'single-rtl' || settings.readingMode === 'spread-rtl'
      ? 'rtl'
      : settings.readingMode === 'single-ltr' || settings.readingMode === 'spread-ltr'
        ? 'ltr'
        : lastDirection;

  const parts = decomposeReadingMode(settings.readingMode, effectiveDirection);

  const handlePrimaryChange = (nextPrimary: PrimaryReadingMode) => {
    if (parts.primary === nextPrimary) return;
    if (settings.readingMode === 'single-rtl' || settings.readingMode === 'spread-rtl') {
      setLastDirection('rtl');
    } else if (settings.readingMode === 'single-ltr' || settings.readingMode === 'spread-ltr') {
      setLastDirection('ltr');
    }
    updateSettings({
      readingMode: composeReadingMode({ ...parts, primary: nextPrimary }),
    });
  };

  const handleDirectionChange = (nextDir: ReadingDirection) => {
    setLastDirection(nextDir);
    updateSettings({
      readingMode: composeReadingMode({ ...parts, direction: nextDir }),
    });
  };

  const handleVerticalGapChange = (gapless: boolean) => {
    updateSettings({
      readingMode: composeReadingMode({ ...parts, primary: 'vertical', verticalGapless: gapless }),
    });
  };

  return (
    <div className={`space-y-3 ${className}`}>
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
        <ReaderDisplaySettingsTab
          settings={settings}
          parts={parts}
          previewUrls={previewUrls}
          onPrimaryChange={handlePrimaryChange}
          onDirectionChange={handleDirectionChange}
          onVerticalGapChange={handleVerticalGapChange}
        />
      ) : (
        <ReaderOtherSettingsTab settings={settings} parts={parts} />
      )}
    </div>
  );
}
