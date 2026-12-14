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
import NoSleep from 'nosleep.js';

function canUseNativeWakeLock(): boolean {
  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    return false;
  }
  return typeof navigator !== 'undefined' && 'wakeLock' in navigator && Boolean(navigator.wakeLock);
}

export class ReaderWakeLock {
  private sentinel: WakeLockSentinel | null = null;
  private wakePending = false;
  private noSleep: NoSleep | null = null;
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
        sentinel.addEventListener?.('release', () => {
          if (this.sentinel === sentinel) {
            this.sentinel = null;
          }
        });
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

  private syncNoSleep(force = false) {
    if (!this.noSleep) {
      try {
        this.noSleep = new NoSleep();
      } catch {
        this.noSleep = null;
      }
    }
    if (!this.noSleep || (this.noSleep.isEnabled && !force)) return;
    this.noSleep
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

  private releaseSentinel() {
    const sentinel = this.sentinel;
    this.sentinel = null;
    if (sentinel) {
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
