// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ModalSheet } from './ModalSheet';
import { ConfirmModal } from './ConfirmModal';

describe('ModalSheet & ConfirmModal', () => {
  it('closes only the topmost modal on Escape', () => {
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

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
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

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(closeBottom).toHaveBeenCalledTimes(1);
  });

  it('prevents Escape dismissal when closeDisabled is true', () => {
    const onClose = vi.fn();
    render(
      <ModalSheet open closeDisabled onClose={onClose} title="Locked">
        <div>locked</div>
      </ModalSheet>
    );

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('renders ConfirmModal as alertdialog and wires confirm/cancel buttons', () => {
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

    expect(screen.getByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Reset' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
