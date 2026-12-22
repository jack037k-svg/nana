import { LoaderCircle } from 'lucide-react';
import { ModalSheet } from '@/components/ModalSheet';
import { useI18n } from '@/i18n';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel,
  tone = 'danger',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  const { t } = useI18n();

  return (
    <ModalSheet
      open={open}
      onClose={onCancel}
      closeDisabled={busy}
      title={<span>{title}</span>}
      maxWidthClass="max-w-md"
      zIndexClass="z-[60]"
      footer={
        <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] bg-[var(--surface)] px-5 py-3.5 pb-safe-3">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-full bg-[var(--surface-2)] px-4 py-2 text-xs font-semibold transition hover:bg-[var(--surface-3)] disabled:opacity-50"
          >
            {cancelLabel ?? t('common.cancel')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-bold text-white transition disabled:opacity-50 ${
              tone === 'danger'
                ? 'bg-rose-500 hover:bg-rose-600'
                : 'bg-[var(--accent)] hover:opacity-90'
            }`}
          >
            {busy && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
            <span>{confirmLabel}</span>
          </button>
        </div>
      }
    >
      <p className="text-sm leading-relaxed text-[var(--fg)]">{message}</p>
    </ModalSheet>
  );
}
