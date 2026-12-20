import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '@/i18n';

interface ModalSheetProps {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  maxWidthClass?: string;
  zIndexClass?: string;
  bodyClassName?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

export function ModalSheet({
  open,
  onClose,
  title,
  maxWidthClass = 'max-w-lg',
  zIndexClass = 'z-50',
  bodyClassName = 'space-y-4 overflow-y-auto p-5',
  footer,
  children,
}: ModalSheetProps) {
  const { t } = useI18n();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className={`fixed inset-0 ${zIndexClass} flex items-end justify-center sm:items-center sm:p-4`}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="fixed inset-0 bg-[var(--overlay)] backdrop-blur-xs"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        className={`relative z-10 flex max-h-[calc(var(--app-height)*0.9)] w-full ${maxWidthClass} flex-col overflow-hidden rounded-t-3xl bg-[var(--bg)] text-[var(--fg)] shadow-2xl sm:rounded-3xl`}
      >
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
          <h2 className="flex min-w-0 items-center gap-2 truncate text-base font-bold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-full p-1.5 text-[var(--fg-muted)] transition hover:bg-[var(--surface-2)]"
            aria-label={t('common.close')}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className={bodyClassName}>{children}</div>

        {footer}
      </div>
    </div>
  );
}
