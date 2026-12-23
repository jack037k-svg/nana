// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { createRawJsonStorage } from './rawJsonStorage';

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

describe('createRawJsonStorage (happy-dom)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('persists raw JSON without Zustand wrapper and notifies React subscribers', () => {
    const useSampleStore = create<SampleState>()(
      persist(() => ({ count: 0, label: 'default' }), {
        name: 'nana.test.local',
        storage: createRawJsonStorage({
          kind: 'local',
          deserialize: parseSample,
        }),
      })
    );

    const { result } = renderHook(() => useSampleStore());
    expect(result.current).toEqual({ count: 0, label: 'default' });

    act(() => {
      useSampleStore.setState((prev) => ({ ...prev, count: prev.count + 2, label: 'updated' }), true);
    });

    expect(result.current).toEqual({ count: 2, label: 'updated' });
    expect(JSON.parse(window.localStorage.getItem('nana.test.local') ?? '{}')).toEqual({
      count: 2,
      label: 'updated',
    });
  });

  it('persists to sessionStorage when configured', () => {
    const storage = createRawJsonStorage<SampleState>({
      kind: 'session',
      deserialize: parseSample,
    });

    storage.setItem('nana.test.session', { state: { count: 5, label: 'session' }, version: 0 });
    expect(JSON.parse(window.sessionStorage.getItem('nana.test.session') ?? '{}')).toEqual({
      count: 5,
      label: 'session',
    });
    expect(window.localStorage.getItem('nana.test.session')).toBeNull();
  });

  it('returns null on corrupted JSON and swallows quota errors on write', () => {
    window.localStorage.setItem('nana.test.corrupt', '{not valid json');
    const storage = createRawJsonStorage<SampleState>({
      kind: 'local',
      deserialize: parseSample,
    });

    expect(storage.getItem('nana.test.corrupt')).toBeNull();

    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
    expect(() =>
      storage.setItem('nana.test.quota', { state: { count: 1, label: 'x' }, version: 0 })
    ).not.toThrow();
  });
});
