import React from 'react';

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: React.ReactNode;
  ariaLabel?: string;
}

export function SegmentedControl<T extends string | number>({
  options,
  value,
  onChange,
  size = 'sm',
  fullWidth = false,
  className = '',
  ariaLabel,
}: {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
  size?: 'xs' | 'sm';
  fullWidth?: boolean;
  className?: string;
  ariaLabel?: string;
}) {
  const padding = size === 'xs' ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-xs';
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`${fullWidth ? 'flex w-full' : 'inline-flex flex-wrap'} gap-1 rounded-full bg-[var(--surface-2)] p-1 ${className}`}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            aria-pressed={active}
            aria-label={opt.ariaLabel}
            onClick={() => onChange(opt.value)}
            className={`${fullWidth ? 'flex-1 text-center' : ''} inline-flex items-center justify-center gap-1 rounded-full ${padding} font-semibold transition ${
              active
                ? 'bg-[var(--accent)] text-white shadow-xs'
                : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
