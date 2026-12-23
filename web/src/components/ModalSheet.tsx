import React from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { Drawer } from '@base-ui/react/drawer';
import { X } from 'lucide-react';
import { useI18n } from '@/i18n';
import { useIsSmDesktop } from '@/lib/breakpoints';

interface ModalSheetProps {
  open: boolean;
  onClose: () => void;
  onOpenChangeComplete?: (open: boolean) => void;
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
  onOpenChangeComplete,
  closeDisabled = false,
  title,
  maxWidthClass = 'max-w-lg',
  zIndexClass = 'z-50',
  bodyClassName = 'space-y-4 overflow-y-auto overscroll-contain p-5',
  footer,
  children,
}: ModalSheetProps) {
  const { t } = useI18n();
  const isSmDesktop = useIsSmDesktop();

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && !closeDisabled) {
      onClose();
    }
  };

  if (isSmDesktop) {
    return (
      <Dialog.Root
        open={open}
        onOpenChange={handleOpenChange}
        onOpenChangeComplete={onOpenChangeComplete}
        disablePointerDismissal={closeDisabled}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className={`sheet-backdrop fixed inset-0 ${zIndexClass} backdrop-blur-xs`} />
          <Dialog.Viewport
            className={`fixed inset-0 ${zIndexClass} flex items-center justify-center p-4`}
          >
            <Dialog.Popup
              className={`dialog-center-popup relative flex max-h-[calc(var(--app-height)*0.9)] w-full ${maxWidthClass} flex-col overflow-hidden rounded-3xl bg-[var(--bg)] text-[var(--fg)] shadow-2xl outline-none`}
            >
              <div className="flex shrink-0 items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
                <Dialog.Title className="flex min-w-0 items-center gap-2 truncate text-base font-bold">
                  {title}
                </Dialog.Title>
                <Dialog.Close
                  disabled={closeDisabled}
                  className="shrink-0 rounded-full p-1.5 text-[var(--fg-muted)] transition hover:bg-[var(--surface-2)] disabled:opacity-40"
                  aria-label={t('common.close')}
                >
                  <X className="h-5 w-5" />
                </Dialog.Close>
              </div>

              <div className={bodyClassName}>{children}</div>

              {footer}
            </Dialog.Popup>
          </Dialog.Viewport>
        </Dialog.Portal>
      </Dialog.Root>
    );
  }

  return (
    <Drawer.Root
      open={open}
      onOpenChange={handleOpenChange}
      onOpenChangeComplete={onOpenChangeComplete}
      swipeDirection="down"
      disablePointerDismissal={closeDisabled}
    >
      <Drawer.Portal>
        <Drawer.Backdrop className={`sheet-backdrop fixed inset-0 ${zIndexClass} backdrop-blur-xs`} />
        <Drawer.Viewport className={`fixed inset-0 ${zIndexClass} flex items-end justify-center`}>
          <Drawer.Popup
            data-base-ui-swipe-ignore={closeDisabled ? '' : undefined}
            className={`drawer-bottom-popup relative flex max-h-[calc(var(--app-height)*0.9+3rem)] w-full ${maxWidthClass} flex-col overflow-hidden rounded-t-3xl bg-[var(--bg)] text-[var(--fg)] shadow-2xl outline-none`}
          >
            <div className="flex min-h-0 flex-1 flex-col">
              {!closeDisabled && (
                <div className="flex shrink-0 justify-center pt-2 pb-0.5">
                  <div className="h-1 w-9 rounded-full bg-[var(--fg-muted)]/30" aria-hidden="true" />
                </div>
              )}

              <div className="flex shrink-0 items-center justify-between border-b border-[var(--border)] px-5 py-3">
                <Drawer.Title className="flex min-w-0 items-center gap-2 truncate text-base font-bold">
                  {title}
                </Drawer.Title>
                <Drawer.Close
                  disabled={closeDisabled}
                  className="shrink-0 rounded-full p-1.5 text-[var(--fg-muted)] transition hover:bg-[var(--surface-2)] disabled:opacity-40"
                  aria-label={t('common.close')}
                >
                  <X className="h-5 w-5" />
                </Drawer.Close>
              </div>

              <Drawer.Content className="flex min-h-0 flex-1 flex-col">
                <div className={bodyClassName}>{children}</div>
                {footer}
              </Drawer.Content>
            </div>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
