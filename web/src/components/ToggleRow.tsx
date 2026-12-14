export function ToggleRow({
  label,
  desc,
  checked,
  onChange,
  compact = false,
}: {
  label: string;
  desc?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  compact?: boolean;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3">
      <div className="min-w-0">
        <div className={compact ? 'text-[13px] font-semibold' : 'text-sm font-semibold'}>{label}</div>
        {desc && (
          <div className={compact ? 'text-[11px] text-[var(--fg-muted)]' : 'text-xs text-[var(--fg-muted)]'}>
            {desc}
          </div>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative shrink-0 rounded-full transition ${
          compact ? 'h-6 w-10' : 'h-7 w-12'
        } ${checked ? 'bg-[var(--accent)]' : 'bg-[var(--surface-3)]'}`}
      >
        <span
          className={`absolute rounded-full bg-white shadow-xs transition ${
            compact
              ? `top-0.5 h-5 w-5 ${checked ? 'left-4.5' : 'left-0.5'}`
              : `top-1 h-5 w-5 ${checked ? 'left-6' : 'left-1'}`
          }`}
        />
      </button>
    </label>
  );
}
