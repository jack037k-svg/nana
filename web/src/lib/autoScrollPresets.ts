import type { MessageKey } from '@/i18n';

export type AutoScrollPresetTuple = [number, number, number];
export type AutoScrollPresetIndex = 0 | 1 | 2;

export interface AutoScrollPresetConfig {
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly minGap: number;
}

export const AUTO_SCROLL_INTERVAL_CONFIG: AutoScrollPresetConfig = {
  min: 1,
  max: 30,
  step: 1,
  minGap: 1,
};

export const AUTO_SCROLL_SPEED_CONFIG: AutoScrollPresetConfig = {
  min: 20,
  max: 240,
  step: 5,
  minGap: 5,
};

export const DEFAULT_AUTO_SCROLL_INTERVAL_PRESETS: AutoScrollPresetTuple = [2, 4, 6];
export const DEFAULT_AUTO_SCROLL_SPEED_PRESETS: AutoScrollPresetTuple = [45, 90, 150];
export const DEFAULT_AUTO_SCROLL_PRESET_INDEX: AutoScrollPresetIndex = 1;

export const AUTO_SCROLL_SPEED_LABEL_KEYS: readonly [MessageKey, MessageKey, MessageKey] = [
  'reader.autoScrollSpeedSlow',
  'reader.autoScrollSpeedMedium',
  'reader.autoScrollSpeedFast',
] as const;

function snapToStep(value: number, config: AutoScrollPresetConfig): number {
  const clamped = Math.min(config.max, Math.max(config.min, value));
  const snapped = config.min + Math.round((clamped - config.min) / config.step) * config.step;
  return Math.min(config.max, Math.max(config.min, snapped));
}

export function normalizeAutoScrollPresets(
  raw: unknown,
  config: AutoScrollPresetConfig,
  fallback: AutoScrollPresetTuple
): AutoScrollPresetTuple {
  if (!Array.isArray(raw) || raw.length !== 3) {
    return [fallback[0], fallback[1], fallback[2]];
  }
  for (const item of raw) {
    if (typeof item !== 'number' || !Number.isFinite(item)) {
      return [fallback[0], fallback[1], fallback[2]];
    }
  }

  const vals: AutoScrollPresetTuple = [
    snapToStep(raw[0] as number, config),
    snapToStep(raw[1] as number, config),
    snapToStep(raw[2] as number, config),
  ];
  vals.sort((a, b) => a - b);

  for (let i = 1; i <= 2; i++) {
    if (vals[i] < vals[i - 1] + config.minGap) {
      vals[i] = vals[i - 1] + config.minGap;
    }
  }
  if (vals[2] > config.max) {
    vals[2] = config.max;
  }
  for (let i = 1; i >= 0; i--) {
    if (vals[i] > vals[i + 1] - config.minGap) {
      vals[i] = vals[i + 1] - config.minGap;
    }
  }

  return [vals[0], vals[1], vals[2]];
}

export function normalizeAutoScrollPresetIndex(
  value: unknown,
  fallback: AutoScrollPresetIndex = DEFAULT_AUTO_SCROLL_PRESET_INDEX
): AutoScrollPresetIndex {
  return value === 0 || value === 1 || value === 2 ? value : fallback;
}

export function findNearestPresetIndex(
  presets: readonly [number, number, number],
  target: number
): AutoScrollPresetIndex {
  let bestIndex: AutoScrollPresetIndex = 0;
  let bestDiff = Math.abs(presets[0] - target);
  for (const idx of [1, 2] as const) {
    const diff = Math.abs(presets[idx] - target);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIndex = idx;
    }
  }
  return bestIndex;
}

export function updateAutoScrollPresetSlot(
  presets: AutoScrollPresetTuple,
  index: AutoScrollPresetIndex,
  rawValue: number,
  config: AutoScrollPresetConfig
): AutoScrollPresetTuple {
  const next = normalizeAutoScrollPresets(presets, config, presets);
  const slotMin = config.min + index * config.minGap;
  const slotMax = config.max - (2 - index) * config.minGap;
  const snapped = snapToStep(rawValue, config);
  next[index] = Math.min(slotMax, Math.max(slotMin, snapped));

  for (let i = index + 1; i <= 2; i++) {
    if (next[i] < next[i - 1] + config.minGap) {
      next[i] = next[i - 1] + config.minGap;
    }
  }
  for (let i = index - 1; i >= 0; i--) {
    if (next[i] > next[i + 1] - config.minGap) {
      next[i] = next[i + 1] - config.minGap;
    }
  }

  return next;
}

export function arePresetsEqual(
  a: readonly [number, number, number],
  b: readonly [number, number, number]
): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}
