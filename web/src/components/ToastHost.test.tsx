// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JobsProvider } from '@/stores/jobs';
import { dismissToast, notify, toastManager } from '@/stores/toast';
import { ToastHost } from './ToastHost';

function renderToastHost(initialEntry = '/') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <JobsProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <ToastHost />
        </MemoryRouter>
      </JobsProvider>
    </QueryClientProvider>
  );
}

describe('ToastHost', () => {
  afterEach(() => {
    act(() => {
      toastManager.close();
    });
  });

  it('displays and dismisses notifications with optional action button', async () => {
    const onAction = vi.fn();
    renderToastHost('/');

    let toastId = '';
    act(() => {
      toastId = notify('Saved changes', 'success', {
        durationMs: 0,
        action: { label: 'Undo', onClick: onAction },
      });
    });

    expect(screen.getByText('Saved changes')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onAction).toHaveBeenCalledTimes(1);

    act(() => {
      dismissToast(toastId);
    });
    await waitFor(() => {
      expect(screen.queryByText('Saved changes')).toBeNull();
    });
  });

  it('switches viewport position to top on reader routes', () => {
    renderToastHost('/read/sample-id');
    const viewport = screen.getByRole('region');
    expect(viewport.className).toContain('top-[');
    expect(viewport.className).not.toContain('bottom-[');
  });
});
