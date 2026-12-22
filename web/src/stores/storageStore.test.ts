// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { createStorageStore } from './storageStore';

interface SampleState {
  count: number;
  label: string;
}

function parseSample(raw: unknown): SampleState {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const rec = raw as Record<string, unknown>;
    if (typeof rec.count === 'number' && typeof rec.label === 'string') {
      return { count: rec.count, label: rec.label };
    }
  }
  return { count: 0, label: 'default' };
}

describe('createStorageStore (happy-dom)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('persists updates to localStorage and notifies React subscribers', () => {
    const store = createStorageStore({
      key: 'nana.test.local',
      deserialize: parseSample,
      storage: 'local',
    });

    const { result } = renderHook(() => store.useStore());
    expect(result.current).toEqual({ count: 0, label: 'default' });

    act(() => {
      store.update((prev) => ({ ...prev, count: prev.count + 2, label: 'updated' }));
    });

    expect(result.current).toEqual({ count: 2, label: 'updated' });
    expect(JSON.parse(window.localStorage.getItem('nana.test.local') ?? '{}')).toEqual({
      count: 2,
      label: 'updated',
    });
  });

  it('persists to sessionStorage when configured', () => {
    const store = createStorageStore({
      key: 'nana.test.session',
      deserialize: parseSample,
      storage: 'session',
    });

    store.set({ count: 5, label: 'session' });
    expect(JSON.parse(window.sessionStorage.getItem('nana.test.session') ?? '{}')).toEqual({
      count: 5,
      label: 'session',
    });
    expect(window.localStorage.getItem('nana.test.session')).toBeNull();
  });

  it('falls back to default value on corrupted JSON', () => {
    window.localStorage.setItem('nana.test.corrupt', '{not valid json');
    const store = createStorageStore({
      key: 'nana.test.corrupt',
      deserialize: parseSample,
      storage: 'local',
    });

    expect(store.get()).toEqual({ count: 0, label: 'default' });
  });
});
