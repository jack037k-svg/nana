// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { PageItem } from '@/api/types';
import { PageThumbStripFrame } from './PageThumbStripFrame';
import { THUMB_GAP, THUMB_PITCH } from './thumbWindow';

function makePages(count: number): PageItem[] {
  return Array.from({ length: count }, (_, idx) => {
    const index = idx + 1;
    return {
      index,
      path: `page_${String(index).padStart(4, '0')}.jpg`,
      url: `/api/v1/archives/demo/page?page=${index}`,
    };
  });
}

describe('PageThumbStripFrame virtualization', () => {
  it('mounts at most 25 thumbnail buttons for a 2000-page archive in LTR mode', () => {
    const pages = makePages(2000);
    const { container } = render(
      <PageThumbStripFrame
        open
        archiveId="demo"
        pages={pages}
        currentPage={1000}
        isPageActive={(idx) => idx === 1000}
        rtl={false}
        renderHeader={({ displayedPage, totalPages }) => (
          <span>
            {displayedPage} / {totalPages}
          </span>
        )}
        onSelectPage={vi.fn()}
        onScrubCommit={vi.fn()}
        onClose={vi.fn()}
      />
    );

    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('button[data-page]'));
    expect(buttons).toHaveLength(25);
    expect(buttons.map((b) => Number(b.dataset.page))).toEqual(
      Array.from({ length: 25 }, (_, i) => 988 + i)
    );

    const track = buttons[0].parentElement as HTMLElement;
    expect(track.style.width).toBe(`${2000 * THUMB_PITCH - THUMB_GAP}px`);
    expect(buttons[0].style.left).toBe(`${987 * THUMB_PITCH}px`);
    expect(buttons[24].style.left).toBe(`${1011 * THUMB_PITCH}px`);
  });

  it('orders mounted buttons descending and positions slots correctly in RTL mode', () => {
    const pages = makePages(2000);
    const { container } = render(
      <PageThumbStripFrame
        open
        archiveId="demo"
        pages={pages}
        currentPage={1000}
        isPageActive={(idx) => idx === 1000}
        rtl
        renderHeader={({ displayedPage, totalPages }) => (
          <span>
            {displayedPage} / {totalPages}
          </span>
        )}
        onSelectPage={vi.fn()}
        onScrubCommit={vi.fn()}
        onClose={vi.fn()}
      />
    );

    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('button[data-page]'));
    expect(buttons).toHaveLength(25);
    expect(buttons.map((b) => Number(b.dataset.page))).toEqual(
      Array.from({ length: 25 }, (_, i) => 1012 - i)
    );
    expect(buttons[0].style.left).toBe(`${(2000 - 1012) * THUMB_PITCH}px`);
    expect(buttons[24].style.left).toBe(`${(2000 - 988) * THUMB_PITCH}px`);
  });

  it('calls onSelectPage when clicking a mounted thumbnail', () => {
    const pages = makePages(2000);
    const onSelectPage = vi.fn();
    render(
      <PageThumbStripFrame
        open
        archiveId="demo"
        pages={pages}
        currentPage={1000}
        isPageActive={(idx) => idx === 1000}
        rtl={false}
        renderHeader={() => <span>header</span>}
        onSelectPage={onSelectPage}
        onScrubCommit={vi.fn()}
        onClose={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '1005' }));
    expect(onSelectPage).toHaveBeenCalledWith(1005);
  });

  it('shifts the mounted window on scrub keyboard navigation while keeping DOM count bounded', () => {
    const pages = makePages(2000);
    const onScrubCommit = vi.fn();
    const { container } = render(
      <PageThumbStripFrame
        open
        archiveId="demo"
        pages={pages}
        currentPage={1000}
        isPageActive={(idx, preview) => idx === (preview ?? 1000)}
        rtl={false}
        renderHeader={({ displayedPage }) => <span>{displayedPage}</span>}
        onSelectPage={vi.fn()}
        onScrubCommit={onScrubCommit}
        onClose={vi.fn()}
      />
    );

    const slider = screen.getByRole('slider');
    fireEvent.keyDown(slider, { key: 'End' });
    fireEvent.keyUp(slider, { key: 'End' });

    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('button[data-page]'));
    expect(buttons.length).toBeLessThanOrEqual(25);
    expect(buttons.map((b) => Number(b.dataset.page))).toEqual(
      Array.from({ length: 13 }, (_, i) => 1988 + i)
    );
    expect(onScrubCommit).toHaveBeenCalledWith(2000);
  });
});
