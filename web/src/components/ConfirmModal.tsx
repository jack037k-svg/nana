import { AlertDialog } from '@base-ui/react/alert-dialog';
import { LoaderCircle, X } from 'lucide-react';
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

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && !busy) {
      onCancel();
    }
  };

  return (
    <AlertDialog.Root open={open} onOpenChange={handleOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="sheet-backdrop fixed inset-0 z-[60] backdrop-blur-xs" />
        <AlertDialog.Viewport className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center sm:p-4">
          <AlertDialog.Popup className="dialog-center-popup relative flex max-h-[calc(var(--app-height)*0.9)] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-[var(--bg)] text-[var(--fg)] shadow-2xl outline-none sm:rounded-3xl">
            <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
              <AlertDialog.Title className="flex min-w-0 items-center gap-2 truncate text-base font-bold">
                {title}
              </AlertDialog.Title>
              <AlertDialog.Close
                disabled={busy}
                className="shrink-0 rounded-full p-1.5 text-[var(--fg-muted)] transition hover:bg-[var(--surface-2)] disabled:opacity-40"
                aria-label={t('common.close')}
              >
                <X className="h-5 w-5" />
              </AlertDialog.Close>
            </div>

            <div className="space-y-4 overflow-y-auto p-5">
              <AlertDialog.Description className="text-sm leading-relaxed text-[var(--fg)]">
                {message}
              </AlertDialog.Description>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] bg-[var(--surface)] px-5 py-3.5 pb-safe-3">
              <AlertDialog.Close
                disabled={busy}
                className="rounded-full bg-[var(--surface-2)] px-4 py-2 text-xs font-semibold transition hover:bg-[var(--surface-3)] disabled:opacity-50"
              >
                {cancelLabel ?? t('common.cancel')}
              </AlertDialog.Close>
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
          </AlertDialog.Popup>
        </AlertDialog.Viewport>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
