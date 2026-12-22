// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ModalSheet } from './ModalSheet';
import { ConfirmModal } from './ConfirmModal';

describe('ModalSheet & ConfirmModal', () => {
  afterEach(() => {
    document.body.style.overflow = '';
  });

  it('closes only the topmost modal on Escape and ref-counts body scroll lock', () => {
    const closeBottom = vi.fn();
    const closeTop = vi.fn();

    const { rerender } = render(
      <>
        <ModalSheet open onClose={closeBottom} title="Bottom">
          <div>bottom</div>
        </ModalSheet>
        <ModalSheet open onClose={closeTop} title="Top">
          <div>top</div>
        </ModalSheet>
      </>
    );

    expect(document.body.style.overflow).toBe('hidden');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(closeTop).toHaveBeenCalledTimes(1);
    expect(closeBottom).not.toHaveBeenCalled();

    rerender(
      <>
        <ModalSheet open onClose={closeBottom} title="Bottom">
          <div>bottom</div>
        </ModalSheet>
        <ModalSheet open={false} onClose={closeTop} title="Top">
          <div>top</div>
        </ModalSheet>
      </>
    );

    // Bottom modal is still open, so body scroll remains locked.
    expect(document.body.style.overflow).toBe('hidden');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(closeBottom).toHaveBeenCalledTimes(1);

    rerender(
      <>
        <ModalSheet open={false} onClose={closeBottom} title="Bottom">
          <div>bottom</div>
        </ModalSheet>
        <ModalSheet open={false} onClose={closeTop} title="Top">
          <div>top</div>
        </ModalSheet>
      </>
    );

    expect(document.body.style.overflow).toBe('');
  });

  it('wires ConfirmModal confirm and cancel buttons', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmModal
        open
        title="Reset Settings"
        message="Are you sure?"
        confirmLabel="Confirm Reset"
        cancelLabel="Keep"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Confirm Reset' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
