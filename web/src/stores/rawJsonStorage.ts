import type { PersistStorage, StorageValue } from 'zustand/middleware';

export function getWebStorage(kind: 'local' | 'session'): Storage | null {
  const key = kind === 'session' ? 'sessionStorage' : 'localStorage';
  try {
    if (typeof window !== 'undefined') {
      const target = window[key];
      return typeof target !== 'undefined' && typeof target.getItem === 'function' ? target : null;
    }
    const desc = Object.getOwnPropertyDescriptor(globalThis, key);
    if (desc && 'value' in desc && desc.value) {
      const candidate = desc.value as Storage;
      return typeof candidate.getItem === 'function' ? candidate : null;
    }
    return null;
  } catch {
    return null;
  }
}

export interface RawJsonStorageOptions<T> {
  kind?: 'local' | 'session';
  deserialize: (raw: unknown) => T;
  serialize?: (state: T) => unknown;
}

/**
 * Zustand PersistStorage adapter that reads and writes plain raw JSON values
 * (without Zustand's `{ state, version }` wrapper) to keep full backward
 * compatibility with existing browser localStorage keys.
 */
export function createRawJsonStorage<T>(options: RawJsonStorageOptions<T>): PersistStorage<T> {
  const { kind = 'local', deserialize, serialize } = options;

  return {
    getItem(name: string): StorageValue<T> | null {
      try {
        const backend = getWebStorage(kind);
        if (!backend) return null;
        const raw = backend.getItem(name);
        if (!raw) return null;
        const parsed: unknown = JSON.parse(raw);
        return { state: deserialize(parsed), version: 0 };
      } catch {
        return null;
      }
    },
    setItem(name: string, value: StorageValue<T>): void {
      try {
        const backend = getWebStorage(kind);
        if (!backend) return;
        const payload = serialize ? serialize(value.state) : value.state;
        backend.setItem(name, JSON.stringify(payload));
      } catch {
        // Ignore storage quota or private-browsing errors
      }
    },
    removeItem(name: string): void {
      try {
        const backend = getWebStorage(kind);
        if (!backend) return;
        backend.removeItem(name);
      } catch {
        // Ignore storage errors
      }
    },
  };
}
