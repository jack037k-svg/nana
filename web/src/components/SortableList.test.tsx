// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PointerSensor } from '@dnd-kit/react';
import { SortableList, SORTABLE_SENSORS } from './SortableList';

interface SampleItem {
  id: string;
  label: string;
}

const sampleItems: SampleItem[] = [
  { id: 'alpha', label: 'Alpha' },
  { id: 'beta', label: 'Beta' },
  { id: 'gamma', label: 'Gamma' },
];

describe('SortableList', () => {
  it('renders all items in order, wires drag handle refs, and marks swipe-ignore', () => {
    const onReorder = vi.fn();
    const attachedHandles: string[] = [];

    const { container } = render(
      <SortableList
        items={sampleItems}
        getId={(item) => item.id}
        onReorder={onReorder}
        className="space-y-1"
        renderItem={(item, _index, handleProps) => (
          <div>
            <button
              type="button"
              data-testid={`handle-${item.id}`}
              className="touch-none"
              ref={(el) => {
                handleProps.ref(el);
                if (el) attachedHandles.push(item.id);
              }}
            >
              ::
            </button>
            <span>{item.label}</span>
          </div>
        )}
      />
    );

    expect(screen.getByText('Alpha')).toBeTruthy();
    expect(screen.getByText('Beta')).toBeTruthy();
    expect(screen.getByText('Gamma')).toBeTruthy();
    expect(attachedHandles).toEqual(['alpha', 'beta', 'gamma']);
    expect(screen.getByTestId('handle-alpha').className).toContain('touch-none');
    expect(container.querySelector('[data-base-ui-swipe-ignore]')).toBeTruthy();
    expect(onReorder).not.toHaveBeenCalled();
  });

  it('activates touch drag immediately on dedicated handles without 250ms delay', () => {
    const pointerConfig = SORTABLE_SENSORS[0] as ReturnType<typeof PointerSensor.configure>;
    const constraintsFn = pointerConfig.options?.activationConstraints;
    expect(typeof constraintsFn).toBe('function');

    const handle = document.createElement('button');
    const icon = document.createElement('span');
    handle.appendChild(icon);
    const element = document.createElement('div');
    element.appendChild(handle);

    const source = { handle, element } as unknown as Parameters<
      Extract<typeof constraintsFn, (...args: never[]) => unknown>
    >[1];
    const touchEvent = { pointerType: 'touch', target: icon } as unknown as PointerEvent;

    if (typeof constraintsFn === 'function') {
      expect(constraintsFn(touchEvent, source)).toBeUndefined();
      // Outside the handle, default touch constraints remain active.
      const outsideEvent = { pointerType: 'touch', target: element } as unknown as PointerEvent;
      expect(constraintsFn(outsideEvent, source)).toBeDefined();
    }
  });
});
