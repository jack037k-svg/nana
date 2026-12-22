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

import { IDLE_WAKE_LOCK_MS, ReaderWakeLock, ReaderWakeLockController, resetNoSleepLoaderForTests } from './wakeLock';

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
    removeEventListener: vi.fn(),
  };
}

async function tick() {
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
  }
}

describe('ReaderWakeLock', () => {
  beforeEach(() => {
    mocks.instances.length = 0;
    mocks.failNextEnable = false;
    resetNoSleepLoaderForTests();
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

  it('removes the release event listener when releasing a native sentinel', async () => {
    const { mockDocument } = createMockDocument();
    const sentinel = makeSentinel();
    const request = vi.fn(async () => sentinel);

    vi.stubGlobal('window', { isSecureContext: true });
    vi.stubGlobal('navigator', { wakeLock: { request } });
    vi.stubGlobal('document', mockDocument);

    const lock = new ReaderWakeLock();
    lock.acquire();
    await tick();

    expect(sentinel.addEventListener).toHaveBeenCalledWith('release', expect.any(Function));
    const handler = sentinel.addEventListener.mock.calls[0][1];

    lock.release();
    expect(sentinel.removeEventListener).toHaveBeenCalledWith('release', handler);
  });

  it('does not enable NoSleep if release() is called while dynamic import is in flight', async () => {
    const { mockDocument } = createMockDocument();
    vi.stubGlobal('window', { isSecureContext: false });
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('document', mockDocument);

    const lock = new ReaderWakeLock();
    lock.acquire();
    lock.release();
    await tick();

    expect(lock.isUsingVideoFallback()).toBe(false);
    if (mocks.instances.length > 0) {
      expect(mocks.instances[0].enableCalls).toBe(0);
    }
  });
});

describe('ReaderWakeLockController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function makeFakeLock() {
    return {
      acquire: vi.fn(),
      release: vi.fn(),
    };
  }

  it('acquires immediately when enabled and releases after 5 minutes of inactivity', () => {
    const lock = makeFakeLock();
    const ctrl = new ReaderWakeLockController(lock);

    ctrl.setEnabled(true);
    expect(lock.acquire).toHaveBeenCalledTimes(1);
    expect(lock.release).not.toHaveBeenCalled();

    vi.advanceTimersByTime(IDLE_WAKE_LOCK_MS - 1);
    expect(lock.release).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(lock.release).toHaveBeenCalledTimes(1);
  });

  it('extends the idle window on notifyActivity and re-acquires after expiry', () => {
    const lock = makeFakeLock();
    const ctrl = new ReaderWakeLockController(lock);

    ctrl.setEnabled(true);
    vi.advanceTimersByTime(4 * 60 * 1000);
    ctrl.notifyActivity();
    expect(lock.acquire).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(4 * 60 * 1000);
    expect(lock.release).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1 * 60 * 1000);
    expect(lock.release).toHaveBeenCalledTimes(1);

    // Re-acquires on activity after release
    ctrl.notifyActivity();
    expect(lock.acquire).toHaveBeenCalledTimes(3);

    vi.advanceTimersByTime(IDLE_WAKE_LOCK_MS);
    expect(lock.release).toHaveBeenCalledTimes(2);
  });

  it('keeps lock beyond 5 minutes while auto-scroll is active', () => {
    const lock = makeFakeLock();
    const ctrl = new ReaderWakeLockController(lock);

    ctrl.setEnabled(true);
    ctrl.setAutoScrollActive(true);
    expect(lock.acquire).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(15 * 60 * 1000);
    expect(lock.release).not.toHaveBeenCalled();
  });

  it('releases immediately on 30-minute timeout without starting idle window', () => {
    const lock = makeFakeLock();
    const ctrl = new ReaderWakeLockController(lock);

    ctrl.setEnabled(true);
    ctrl.setAutoScrollActive(true);
    lock.acquire.mockClear();
    lock.release.mockClear();

    ctrl.setAutoScrollActive(false, { reason: 'timeout' });
    expect(lock.acquire).not.toHaveBeenCalled();
    expect(lock.release).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(IDLE_WAKE_LOCK_MS * 2);
    expect(lock.release).toHaveBeenCalledTimes(1);
  });

  it('resets to the 5-minute idle timer when auto-scroll is stopped manually', () => {
    const lock = makeFakeLock();
    const ctrl = new ReaderWakeLockController(lock);

    ctrl.setEnabled(true);
    ctrl.setAutoScrollActive(true);
    lock.acquire.mockClear();
    lock.release.mockClear();

    ctrl.setAutoScrollActive(false, { reason: 'manual' });
    expect(lock.acquire).toHaveBeenCalledTimes(1);
    expect(lock.release).not.toHaveBeenCalled();

    vi.advanceTimersByTime(IDLE_WAKE_LOCK_MS - 1);
    expect(lock.release).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(lock.release).toHaveBeenCalledTimes(1);
  });

  it('releases immediately and clears timers on setEnabled(false) and dispose()', () => {
    const lock = makeFakeLock();
    const ctrl = new ReaderWakeLockController(lock);

    ctrl.setEnabled(true);
    ctrl.setEnabled(false);
    expect(lock.release).toHaveBeenCalledTimes(1);

    ctrl.notifyActivity();
    expect(lock.acquire).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(IDLE_WAKE_LOCK_MS);
    expect(lock.release).toHaveBeenCalledTimes(1);

    ctrl.setEnabled(true);
    expect(lock.acquire).toHaveBeenCalledTimes(2);
    ctrl.dispose();
    expect(lock.release).toHaveBeenCalledTimes(2);

    ctrl.notifyActivity();
    ctrl.setEnabled(true);
    expect(lock.acquire).toHaveBeenCalledTimes(2);
  });
});
