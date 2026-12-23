import type React from 'react';
import { DragDropProvider, KeyboardSensor, PointerSensor } from '@dnd-kit/react';
import { RestrictToVerticalAxis } from '@dnd-kit/abstract/modifiers';
import { isSortableOperation, useSortable } from '@dnd-kit/react/sortable';

export interface SortableHandleProps {
  ref: (element: Element | null) => void;
  isDragging: boolean;
}

export interface SortableListProps<T> {
  items: readonly T[];
  getId: (item: T) => string;
  onReorder: (fromIndex: number, toIndex: number) => void;
  renderItem: (item: T, index: number, handleProps: SortableHandleProps) => React.ReactNode;
  className?: string;
}

const SORTABLE_MODIFIERS = [RestrictToVerticalAxis];

export const SORTABLE_SENSORS = [
  PointerSensor.configure({
    activationConstraints(event, source) {
      const target = event.target;
      const handle = source.handle;
      if (target instanceof Element && handle && (handle === target || handle.contains(target))) {
        // Dedicated drag handles carry `touch-none`, so start dragging immediately
        // for mouse, touch, and pen instead of waiting for @dnd-kit's 250ms touch delay.
        return undefined;
      }
      const fallback = PointerSensor.defaults.activationConstraints;
      return typeof fallback === 'function' ? fallback(event, source) : fallback;
    },
  }),
  KeyboardSensor,
];

function SortableItemRow<T>({
  id,
  index,
  item,
  renderItem,
}: {
  id: string;
  index: number;
  item: T;
  renderItem: (item: T, index: number, handleProps: SortableHandleProps) => React.ReactNode;
}) {
  const { ref, handleRef, isDragging } = useSortable({ id, index });

  return (
    <div
      ref={ref}
      data-dragging={isDragging ? '' : undefined}
      data-base-ui-swipe-ignore=""
      className={isDragging ? 'relative z-10' : undefined}
    >
      {renderItem(item, index, { ref: handleRef, isDragging })}
    </div>
  );
}

/**
 * 1D vertical sortable list backed by @dnd-kit/react with dedicated drag handle support.
 * Callers should attach `handleProps.ref` to a handle element carrying `touch-none` so
 * touch dragging starts immediately without competing with scrolling on mobile viewports.
 */
export function SortableList<T>({
  items,
  getId,
  onReorder,
  renderItem,
  className,
}: SortableListProps<T>) {
  return (
    <DragDropProvider
      sensors={SORTABLE_SENSORS}
      modifiers={SORTABLE_MODIFIERS}
      onDragEnd={(event) => {
        if (event.canceled) return;
        if (!isSortableOperation(event.operation)) return;
        const { source } = event.operation;
        if (!source) return;
        const fromIndex = source.initialIndex;
        const toIndex = source.index;
        if (fromIndex !== toIndex) {
          onReorder(fromIndex, toIndex);
        }
      }}
    >
      <div className={className} data-base-ui-swipe-ignore="">
        {items.map((item, index) => {
          const id = getId(item);
          return (
            <SortableItemRow
              key={id}
              id={id}
              index={index}
              item={item}
              renderItem={renderItem}
            />
          );
        })}
      </div>
    </DragDropProvider>
  );
}
