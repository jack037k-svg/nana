export function computeScrubPageFromClientX(
  clientX: number,
  rectLeft: number,
  rectWidth: number,
  totalPages: number,
  rtl: boolean
): number {
  if (totalPages <= 1 || rectWidth <= 0) return 1;
  const rawRatio = (clientX - rectLeft) / rectWidth;
  const clamped = Math.min(1, Math.max(0, rawRatio));
  const ratio = rtl ? 1 - clamped : clamped;
  return Math.min(totalPages, Math.max(1, Math.round(ratio * (totalPages - 1)) + 1));
}

export function computeScrubPageFromKey(
  key: string,
  currentPage: number,
  totalPages: number,
  rtl: boolean
): number | null {
  if (totalPages <= 1) return null;
  const pageStep = Math.max(1, Math.round(totalPages * 0.1));
  let delta: number;
  switch (key) {
    case 'ArrowRight':
      delta = rtl ? -1 : 1;
      break;
    case 'ArrowLeft':
      delta = rtl ? 1 : -1;
      break;
    case 'ArrowUp':
      delta = 1;
      break;
    case 'ArrowDown':
      delta = -1;
      break;
    case 'PageUp':
      delta = pageStep;
      break;
    case 'PageDown':
      delta = -pageStep;
      break;
    case 'Home':
      return 1;
    case 'End':
      return totalPages;
    default:
      return null;
  }
  return Math.min(totalPages, Math.max(1, currentPage + delta));
}
