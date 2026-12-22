import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '@/i18n';

const openModalStack: symbol[] = [];
let savedBodyOverflow: string | null = null;

function pushModal(token: symbol) {
  if (openModalStack.length === 0 && typeof document !== 'undefined') {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  openModalStack.push(token);
}

function popModal(token: symbol) {
  const idx = openModalStack.lastIndexOf(token);
  if (idx >= 0) {
    openModalStack.splice(idx, 1);
  }
  if (openModalStack.length === 0 && typeof document !== 'undefined' && savedBodyOverflow !== null) {
    document.body.style.overflow = savedBodyOverflow;
    savedBodyOverflow = null;
  }
}

interface ModalSheetProps {
  open: boolean;
  onClose: () => void;
  closeDisabled?: boolean;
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
  closeDisabled = false,
  title,
  maxWidthClass = 'max-w-lg',
  zIndexClass = 'z-50',
  bodyClassName = 'space-y-4 overflow-y-auto p-5',
  footer,
  children,
}: ModalSheetProps) {
  const { t } = useI18n();
  const tokenRef = useRef<symbol | null>(null);
  const closeRef = useRef({ onClose, closeDisabled });

  useEffect(() => {
    closeRef.current = { onClose, closeDisabled };
  }, [onClose, closeDisabled]);

  useEffect(() => {
    if (!open) return;
    const token = Symbol('modal-sheet');
    tokenRef.current = token;
    pushModal(token);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (openModalStack[openModalStack.length - 1] !== token) return;
      e.stopPropagation();
      if (!closeRef.current.closeDisabled) {
        closeRef.current.onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      popModal(token);
      if (tokenRef.current === token) tokenRef.current = null;
    };
  }, [open]);

  if (!open) return null;

  const handleClose = () => {
    if (!closeDisabled) onClose();
  };

  return (
    <div
      className={`fixed inset-0 ${zIndexClass} flex items-end justify-center sm:items-center sm:p-4`}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="fixed inset-0 bg-[var(--overlay)] backdrop-blur-xs"
        onClick={handleClose}
        aria-hidden="true"
      />
      <div
        className={`relative z-10 flex max-h-[calc(var(--app-height)*0.9)] w-full ${maxWidthClass} flex-col overflow-hidden rounded-t-3xl bg-[var(--bg)] text-[var(--fg)] shadow-2xl sm:rounded-3xl`}
      >
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
          <h2 className="flex min-w-0 items-center gap-2 truncate text-base font-bold">{title}</h2>
          <button
            type="button"
            disabled={closeDisabled}
            onClick={handleClose}
            className="shrink-0 rounded-full p-1.5 text-[var(--fg-muted)] transition hover:bg-[var(--surface-2)] disabled:opacity-40"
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
