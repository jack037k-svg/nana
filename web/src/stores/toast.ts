import { Toast } from '@base-ui/react/toast';

export interface ToastAction {
  label: string;
  onClick: () => void | Promise<void>;
}

export interface ToastItem {
  id: string;
  message: string;
  tone: 'info' | 'success' | 'error';
  action?: ToastAction;
}

export interface NotifyOptions {
  action?: ToastAction;
  durationMs?: number;
}

export interface ToastData {
  tone: 'info' | 'success' | 'error';
  action?: ToastAction;
}

export const toastManager = Toast.createToastManager<ToastData>();

export function notify(
  message: string,
  tone: ToastItem['tone'] = 'info',
  options?: NotifyOptions
): string {
  const timeout = options?.durationMs ?? (options?.action ? 6000 : 4500);
  return toastManager.add({
    title: message,
    type: tone,
    timeout,
    data: { tone, action: options?.action },
  });
}

export function dismissToast(id: string): void {
  toastManager.close(id);
}
