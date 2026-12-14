import type { MessageKey } from '@/i18n';
import type { FitMode, VerticalAutoScrollMode, VerticalTapDirection } from '@/stores/settings';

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
