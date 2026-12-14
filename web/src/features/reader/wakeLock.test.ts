import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  interface MockNoSleepInstance {
    isEnabled: boolean;
    enableCalls: number;
    disableCalls: number;
    enable: () => Promise<void>;
    disable: () => void;
  }
  const instances: MockNoSleepInstance[] = [];
  return { instances, failNextEnable: false };
});

vi.mock('nosleep.js', () => {
  class MockNoSleep {
    isEnabled = false;
    enableCalls = 0;
    disableCalls = 0;

    constructor() {
      mocks.instances.push(this);
    }

    enable(): Promise<void> {
      this.enableCalls += 1;
      if (mocks.failNextEnable) {
        mocks.failNextEnable = false;
        return Promise.reject(new Error('NotAllowedError'));
      }
      this.isEnabled = true;
      return Promise.resolve();
    }

    disable(): void {
      this.disableCalls += 1;
      this.isEnabled = false;
    }
  }
  return { default: MockNoSleep };
});

import { ReaderWakeLock } from './wakeLock';

type Listener = (...args: unknown[]) => void;

function createMockDocument() {
  const listeners = new Map<string, Set<Listener>>();
  const mockDocument = {
    visibilityState: 'visible',
    addEventListener: vi.fn((ev: string, fn: Listener) => {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev)!.add(fn);
    }),
    removeEventListener: vi.fn((ev: string, fn: Listener) => {
      listeners.get(ev)?.delete(fn);
    }),
  };
  const dispatch = (ev: string) => {
    for (const fn of Array.from(listeners.get(ev) ?? [])) {
      fn();
    }
  };
  return { mockDocument, dispatch };
}

function makeSentinel() {
  return {
    release: vi.fn(async () => {}),
    addEventListener: vi.fn(),
  };
}

async function tick() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('ReaderWakeLock', () => {
  beforeEach(() => {
    mocks.instances.length = 0;
    mocks.failNextEnable = false;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses the native Wake Lock API in a secure context without constructing NoSleep', async () => {
    const { mockDocument } = createMockDocument();
    const sentinel = makeSentinel();
    const request = vi.fn(async () => sentinel);

    vi.stubGlobal('window', { isSecureContext: true });
    vi.stubGlobal('navigator', { wakeLock: { request } });
    vi.stubGlobal('document', mockDocument);

    const lock = new ReaderWakeLock();
    lock.acquire();
    await tick();

    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('screen');
    expect(mocks.instances).toHaveLength(0);
    expect(lock.isUsingVideoFallback()).toBe(false);

    lock.release();
    expect(sentinel.release).toHaveBeenCalledTimes(1);
  });

  it('falls back to NoSleep in a non-secure context even if navigator.wakeLock exists', async () => {
    const { mockDocument } = createMockDocument();
    const request = vi.fn(async () => makeSentinel());

    vi.stubGlobal('window', { isSecureContext: false });
    vi.stubGlobal('navigator', { wakeLock: { request } });
    vi.stubGlobal('document', mockDocument);

    const lock = new ReaderWakeLock();
    lock.acquire();
    await tick();

    expect(request).not.toHaveBeenCalled();
    expect(mocks.instances).toHaveLength(1);
    expect(mocks.instances[0].enableCalls).toBe(1);
    expect(lock.isUsingVideoFallback()).toBe(true);

    lock.release();
    expect(mocks.instances[0].disableCalls).toBe(1);
    expect(lock.isUsingVideoFallback()).toBe(false);
  });

  it('does not fall back when the native request rejects, and retries on the next gesture', async () => {
    const { mockDocument, dispatch } = createMockDocument();
    const sentinel = makeSentinel();
    const request = vi
      .fn()
      .mockRejectedValueOnce(new Error('NotAllowedError'))
      .mockResolvedValue(sentinel);

    vi.stubGlobal('window', { isSecureContext: true });
    vi.stubGlobal('navigator', { wakeLock: { request } });
    vi.stubGlobal('document', mockDocument);

    const lock = new ReaderWakeLock();
    lock.acquire();
    await tick();

    expect(request).toHaveBeenCalledTimes(1);
    expect(mocks.instances).toHaveLength(0);

    dispatch('click');
    await tick();
    expect(request).toHaveBeenCalledTimes(2);
    expect(sentinel.release).not.toHaveBeenCalled();

    lock.release();
    expect(sentinel.release).toHaveBeenCalledTimes(1);
  });

  it('releases a native lock that resolves after release() was called', async () => {
    const { mockDocument } = createMockDocument();
    const sentinel = makeSentinel();
    const pending: { resolve: ((s: typeof sentinel) => void) | null } = { resolve: null };
    const request = vi.fn(
      () =>
        new Promise<typeof sentinel>((resolve) => {
          pending.resolve = resolve;
        })
    );

    vi.stubGlobal('window', { isSecureContext: true });
    vi.stubGlobal('navigator', { wakeLock: { request } });
    vi.stubGlobal('document', mockDocument);

    const lock = new ReaderWakeLock();
    lock.acquire();
    lock.release();
    pending.resolve?.(sentinel);
    await tick();

    expect(sentinel.release).toHaveBeenCalledTimes(1);
    expect(lock.isUsingVideoFallback()).toBe(false);
  });

  it('retries NoSleep enable on the next gesture when playback is blocked', async () => {
    const { mockDocument, dispatch } = createMockDocument();
    mocks.failNextEnable = true;

    vi.stubGlobal('window', { isSecureContext: false });
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('document', mockDocument);

    const lock = new ReaderWakeLock();
    lock.acquire();
    await tick();

    expect(mocks.instances).toHaveLength(1);
    expect(mocks.instances[0].enableCalls).toBe(1);
    expect(lock.isUsingVideoFallback()).toBe(false);

    dispatch('click');
    await tick();

    expect(mocks.instances[0].enableCalls).toBe(2);
    expect(lock.isUsingVideoFallback()).toBe(true);

    lock.release();
    expect(mocks.instances[0].disableCalls).toBe(1);
  });
});
