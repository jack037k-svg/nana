/**
 * Screen Wake Lock manager (native Wake Lock API + NoSleep.js fallback).
 *
 * - Primary: Screen Wake Lock API (navigator.wakeLock.request('screen')) in Secure Contexts
 *   (HTTPS / localhost). A rejected request does NOT fall back (matching the reference
 *   keep-awake helper); the next sync()/user gesture retries the native request.
 * - Fallback: NoSleep.js (tiny looping video, never attached full-screen) when the native API
 *   is unavailable (e.g. HTTP LAN non-secure context, older iOS Safari). The NoSleep instance is
 *   constructed lazily in this branch only, so it always takes its video path.
 *
 * The caller drives lifetime via acquire()/release(): acquire when playback starts,
 * release on every stop path (manual stop, 30-minute auto-stop, reader unmount).
 */
type NoSleepConstructor = typeof import('nosleep.js').default;
type NoSleepInstance = InstanceType<NoSleepConstructor>;

let noSleepCtorPromise: Promise<NoSleepConstructor | null> | null = null;

function loadNoSleepCtor(): Promise<NoSleepConstructor | null> {
  if (!noSleepCtorPromise) {
    noSleepCtorPromise = import('nosleep.js')
      .then((m) => m.default ?? null)
      .catch(() => {
        noSleepCtorPromise = null;
        return null;
      });
  }
  return noSleepCtorPromise;
}

/** @internal Exposed for tests to clear cached dynamic import state if needed. */
export function resetNoSleepLoaderForTests() {
  noSleepCtorPromise = null;
}

function canUseNativeWakeLock(): boolean {
  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    return false;
  }
  return typeof navigator !== 'undefined' && 'wakeLock' in navigator && Boolean(navigator.wakeLock);
}

export class ReaderWakeLock {
  private sentinel: WakeLockSentinel | null = null;
  private sentinelReleaseHandler: (() => void) | null = null;
  private wakePending = false;
  private noSleep: NoSleepInstance | null = null;
  private noSleepLoading = false;
  private desired = false;
  private retryOnGestureAttached = false;

  private readonly handleVisibility = () => {
    if (!this.desired || typeof document === 'undefined' || document.visibilityState !== 'visible') {
      return;
    }
    // Browsers release the native lock while hidden; drop the stale sentinel and re-sync.
    // Forcing also re-enables the NoSleep video, which the OS may have paused while hidden.
    this.sentinel = null;
    this.sync(true);
  };

  private readonly handleUserGestureRetry = () => {
    if (!this.desired) {
      this.detachGestureRetry();
      return;
    }
    this.sync();
  };

  private attachGestureRetry() {
    if (this.retryOnGestureAttached || typeof document === 'undefined') return;
    this.retryOnGestureAttached = true;
    document.addEventListener('pointerdown', this.handleUserGestureRetry, true);
    document.addEventListener('touchstart', this.handleUserGestureRetry, true);
    document.addEventListener('click', this.handleUserGestureRetry, true);
    document.addEventListener('keydown', this.handleUserGestureRetry, true);
  }

  private detachGestureRetry() {
    if (!this.retryOnGestureAttached || typeof document === 'undefined') return;
    this.retryOnGestureAttached = false;
    document.removeEventListener('pointerdown', this.handleUserGestureRetry, true);
    document.removeEventListener('touchstart', this.handleUserGestureRetry, true);
    document.removeEventListener('click', this.handleUserGestureRetry, true);
    document.removeEventListener('keydown', this.handleUserGestureRetry, true);
  }

  /**
   * Requests the wake lock. Safe to call repeatedly and outside a user gesture;
   * if playback is blocked (autoplay policy), the next user gesture retries.
   * Call from the play/gesture handler when possible so fallback playback
   * can start synchronously inside the gesture.
   */
  acquire() {
    const wasDesired = this.desired;
    this.desired = true;

    if (!wasDesired && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibility);
    }

    this.sync();
  }

  release() {
    this.desired = false;
    this.detachGestureRetry();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibility);
    }
    this.releaseSentinel();
    this.disableNoSleep();
  }

  isUsingVideoFallback(): boolean {
    return this.noSleep?.isEnabled ?? false;
  }

  private sync(force = false) {
    if (!this.desired) return;
    if (canUseNativeWakeLock()) {
      this.syncNative();
    } else {
      this.syncNoSleep(force);
    }
  }

  private syncNative() {
    if (this.sentinel || this.wakePending) return;
    this.wakePending = true;
    navigator.wakeLock
      .request('screen')
      .then((sentinel) => {
        this.wakePending = false;
        if (!this.desired) {
          // Stopped while the request was in flight: release immediately
          // instead of storing a stale lock.
          sentinel.release().catch(() => {});
          return;
        }
        this.sentinel = sentinel;
        const onRelease = () => {
          if (this.sentinel === sentinel) {
            this.sentinel = null;
            this.sentinelReleaseHandler = null;
          }
        };
        this.sentinelReleaseHandler = onRelease;
        sentinel.addEventListener?.('release', onRelease);
        this.disableNoSleep();
        this.detachGestureRetry();
      })
      .catch(() => {
        this.wakePending = false;
        // No fallback on native rejection; retry on the next sync()/gesture.
        if (this.desired) {
          this.attachGestureRetry();
        }
      });
  }

  private enableNoSleepInstance(instance: NoSleepInstance, force: boolean) {
    if (!this.desired || (instance.isEnabled && !force)) return;
    instance
      .enable()
      .then(() => {
        if (!this.desired) {
          this.disableNoSleep();
          return;
        }
        this.detachGestureRetry();
      })
      .catch(() => {
        // Autoplay blocked (called outside a user gesture); retry on next interaction.
        if (this.desired) {
          this.attachGestureRetry();
        }
      });
  }

  private syncNoSleep(force = false) {
    if (this.noSleep) {
      this.enableNoSleepInstance(this.noSleep, force);
      return;
    }
    if (this.noSleepLoading) return;
    this.noSleepLoading = true;
    void loadNoSleepCtor().then((NoSleepCtor) => {
      this.noSleepLoading = false;
      if (!NoSleepCtor) {
        if (this.desired) this.attachGestureRetry();
        return;
      }
      if (!this.noSleep) {
        try {
          this.noSleep = new NoSleepCtor();
        } catch {
          this.noSleep = null;
          return;
        }
      }
      if (!this.desired) {
        this.disableNoSleep();
        return;
      }
      this.enableNoSleepInstance(this.noSleep, force);
    });
  }

  private releaseSentinel() {
    const sentinel = this.sentinel;
    const handler = this.sentinelReleaseHandler;
    this.sentinel = null;
    this.sentinelReleaseHandler = null;
    if (sentinel) {
      if (handler) {
        sentinel.removeEventListener?.('release', handler);
      }
      sentinel.release().catch(() => {});
    }
  }

  private disableNoSleep() {
    if (this.noSleep?.isEnabled) {
      try {
        this.noSleep.disable();
      } catch {
        // Ignore: disabling is best-effort.
      }
    }
  }
}

export const IDLE_WAKE_LOCK_MS = 5 * 60 * 1000; // 5 minutes
export const AUTO_SCROLL_MAX_MS = 30 * 60 * 1000; // 30 minutes

export class ReaderWakeLockController {
  private readonly lock: Pick<ReaderWakeLock, 'acquire' | 'release'>;
  private readonly idleMs: number;
  private enabled = false;
  private autoScrollActive = false;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(
    lock: Pick<ReaderWakeLock, 'acquire' | 'release'> = new ReaderWakeLock(),
    idleMs = IDLE_WAKE_LOCK_MS
  ) {
    this.lock = lock;
    this.idleMs = idleMs;
  }

  setEnabled(enabled: boolean) {
    if (this.disposed) return;
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    if (!enabled) {
      this.clearIdleTimer();
      this.lock.release();
      return;
    }
    if (this.autoScrollActive) {
      this.clearIdleTimer();
      this.lock.acquire();
    } else {
      this.startIdleWindow();
    }
  }

  notifyActivity() {
    if (this.disposed || !this.enabled) return;
    if (this.autoScrollActive) {
      this.lock.acquire();
      return;
    }
    this.startIdleWindow();
  }

  setAutoScrollActive(active: boolean, opts?: { reason?: 'manual' | 'timeout' }) {
    if (this.disposed) return;
    this.autoScrollActive = active;
    if (active) {
      this.clearIdleTimer();
      if (this.enabled) {
        this.lock.acquire();
      }
      return;
    }
    if (opts?.reason === 'timeout') {
      this.clearIdleTimer();
      this.lock.release();
      return;
    }
    if (this.enabled) {
      this.startIdleWindow();
    } else {
      this.clearIdleTimer();
      this.lock.release();
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.clearIdleTimer();
    this.lock.release();
  }

  private startIdleWindow() {
    this.clearIdleTimer();
    this.lock.acquire();
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (!this.disposed && !this.autoScrollActive) {
        this.lock.release();
      }
    }, this.idleMs);
  }

  private clearIdleTimer() {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }
}
