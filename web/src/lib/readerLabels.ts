import type { MessageKey } from '@/i18n';
import type { FitMode, ReadingMode, VerticalAutoScrollMode, VerticalTapDirection } from '@/stores/settings';

export const READING_MODE_OPTIONS: readonly {
  value: ReadingMode;
  shortLabelKey: MessageKey;
  longLabelKey: MessageKey;
}[] = [
  {
    value: 'single-rtl',
    shortLabelKey: 'readerSettings.modeSingleRtlShort',
    longLabelKey: 'readerSettings.modeSingleRtlLong',
  },
  {
    value: 'single-ltr',
    shortLabelKey: 'readerSettings.modeSingleLtrShort',
    longLabelKey: 'readerSettings.modeSingleLtrLong',
  },
  {
    value: 'spread-rtl',
    shortLabelKey: 'readerSettings.modeSpreadRtlShort',
    longLabelKey: 'readerSettings.modeSpreadRtlLong',
  },
  {
    value: 'spread-ltr',
    shortLabelKey: 'readerSettings.modeSpreadLtrShort',
    longLabelKey: 'readerSettings.modeSpreadLtrLong',
  },
  {
    value: 'vertical',
    shortLabelKey: 'readerSettings.modeVerticalShort',
    longLabelKey: 'readerSettings.modeVerticalLong',
  },
  {
    value: 'vertical-gapless',
    shortLabelKey: 'readerSettings.modeVerticalGaplessShort',
    longLabelKey: 'readerSettings.modeVerticalGaplessLong',
  },
];

export const VERTICAL_AUTO_SCROLL_MODE_OPTIONS: readonly {
  value: VerticalAutoScrollMode;
  labelKey: MessageKey;
}[] = [
  { value: 'page', labelKey: 'readerSettings.autoScrollPage' },
  { value: 'continuous', labelKey: 'readerSettings.autoScrollContinuous' },
];

export const VERTICAL_TAP_DIRECTION_OPTIONS: readonly {
  value: VerticalTapDirection;
  labelKey: MessageKey;
}[] = [
  { value: 'horizontal', labelKey: 'readerSettings.tapHorizontal' },
  { value: 'vertical', labelKey: 'readerSettings.tapVertical' },
];

export const FIT_MODE_OPTIONS: readonly { value: FitMode; labelKey: MessageKey }[] = [
  { value: 'contain', labelKey: 'readerSettings.fitContain' },
  { value: 'height', labelKey: 'readerSettings.fitHeight' },
  { value: 'width', labelKey: 'readerSettings.fitWidth' },
];
