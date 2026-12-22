import { useSyncExternalStore } from 'react';

export interface StorageStore<T> {
  get: () => T;
  set: (next: T) => void;
  update: (updater: (prev: T) => T) => void;
  subscribe: (listener: () => void) => () => void;
  emit: () => void;
  useStore: () => T;
}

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

export function createStorageStore<T>(options: {
  key: string;
  deserialize: (raw: unknown) => T;
  storage?: 'local' | 'session';
  onChange?: (next: T) => void;
}): StorageStore<T> {
  const { key, deserialize, storage = 'local', onChange } = options;

  function getBackend(): Storage | null {
    return getWebStorage(storage);
  }

  function load(): T {
    try {
      const backend = getBackend();
      if (!backend) return deserialize(undefined);
      const raw = backend.getItem(key);
      if (!raw) return deserialize(undefined);
      return deserialize(JSON.parse(raw));
    } catch {
      return deserialize(undefined);
    }
  }

  let current: T = load();
  const listeners = new Set<() => void>();

  const emit = () => {
    listeners.forEach((l) => l());
  };

  const set = (next: T) => {
    current = next;
    try {
      const backend = getBackend();
      if (backend) {
        backend.setItem(key, JSON.stringify(next));
      }
    } catch {
      // Ignore storage quota or private-browsing errors
    }
    onChange?.(next);
    emit();
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const get = () => current;

  return {
    get,
    set,
    update: (updater) => set(updater(current)),
    subscribe,
    emit,
    useStore: () => useSyncExternalStore(subscribe, get),
  };
}
