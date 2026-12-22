import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CompositionEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import {
  parseSearchQueryToChips,
  serializeSearchQuery,
  type SearchTagChip,
} from '@/lib/searchQuery';

const MAX_PENDING_EMITS = 50;

function isNativeInputComposing(event: Event): boolean {
  return 'isComposing' in event && Boolean((event as InputEvent).isComposing);
}

/**
 * Returns true while an IME composition session is active for a keyboard event.
 * Checks ref state, native `isComposing`, and legacy Safari/WebKit keyCode 229.
 */
export function isImeComposingEvent(
  e: KeyboardEvent,
  isComposingRef: RefObject<boolean>
): boolean {
  return Boolean(isComposingRef.current || e.nativeEvent.isComposing || e.keyCode === 229);
}

/**
 * Manages a local pending-emit queue to distinguish our own async external
 * updates (e.g. React Router `useSearchParams` transitions) from true external
 * changes (back/forward navigation, link clicks, resets).
 */
function useExternalSyncGuard(
  externalValue: string,
  isComposingRef: RefObject<boolean>,
  onExternalSync: (value: string) => void
) {
  const prevExternalRef = useRef(externalValue);
  const pendingEmitsRef = useRef<string[]>([]);
  const lastTargetRef = useRef(externalValue);
  const onExternalSyncRef = useRef(onExternalSync);
  useEffect(() => {
    onExternalSyncRef.current = onExternalSync;
  }, [onExternalSync]);

  useEffect(() => {
    if (externalValue === prevExternalRef.current) return;
    prevExternalRef.current = externalValue;

    const matchIdx = pendingEmitsRef.current.indexOf(externalValue);
    if (matchIdx >= 0) {
      pendingEmitsRef.current = pendingEmitsRef.current.slice(matchIdx + 1);
      return;
    }

    pendingEmitsRef.current = [];
    lastTargetRef.current = externalValue;
    if (!isComposingRef.current) {
      onExternalSyncRef.current(externalValue);
    }
  }, [externalValue, isComposingRef]);

  const recordEmit = useCallback((next: string): boolean => {
    if (next === lastTargetRef.current) return false;
    lastTargetRef.current = next;
    const queue = pendingEmitsRef.current;
    queue.push(next);
    if (queue.length > MAX_PENDING_EMITS) {
      pendingEmitsRef.current = queue.slice(queue.length - MAX_PENDING_EMITS);
    }
    return true;
  }, []);

  return { recordEmit };
}

/**
 * Decouples a controlled `<input>` from asynchronous external state such as
 * URL query parameters so Japanese IME composition is never interrupted or
 * overwritten by stale echoes.
 */
export function useImeSyncedInput(
  externalValue: string,
  onCommit: (next: string) => void
) {
  const [draft, setDraft] = useState(externalValue);
  const isComposingRef = useRef(false);
  const onCommitRef = useRef(onCommit);
  useEffect(() => {
    onCommitRef.current = onCommit;
  }, [onCommit]);

  const { recordEmit } = useExternalSyncGuard(externalValue, isComposingRef, (next) => {
    setDraft(next);
  });

  const emit = useCallback(
    (next: string) => {
      if (recordEmit(next)) {
        onCommitRef.current(next);
      }
    },
    [recordEmit]
  );

  const onChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const next = e.target.value;
      setDraft(next);
      if (!isComposingRef.current && !isNativeInputComposing(e.nativeEvent)) {
        emit(next);
      }
    },
    [emit]
  );

  const onCompositionStart = useCallback(() => {
    isComposingRef.current = true;
  }, []);

  const onCompositionEnd = useCallback(
    (e: CompositionEvent<HTMLInputElement>) => {
      isComposingRef.current = false;
      const next = e.currentTarget.value;
      setDraft(next);
      emit(next);
    },
    [emit]
  );

  const setValue = useCallback(
    (next: string, shouldEmit = true) => {
      setDraft(next);
      if (shouldEmit) {
        emit(next);
      }
    },
    [emit]
  );

  return {
    value: draft,
    isComposingRef,
    onChange,
    onCompositionStart,
    onCompositionEnd,
    setValue,
  };
}

/**
 * Manages hybrid confirmed-tag chips + free-text input synced safely with an
 * external space-separated search query string without breaking IME input.
 */
export function useImeSyncedSearchQuery(
  externalFilter: string,
  onCommit: (nextFilter: string) => void
) {
  const [state, setState] = useState(() => parseSearchQueryToChips(externalFilter));
  const isComposingRef = useRef(false);
  const stateRef = useRef(state);
  const onCommitRef = useRef(onCommit);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  useEffect(() => {
    onCommitRef.current = onCommit;
  }, [onCommit]);

  const { recordEmit } = useExternalSyncGuard(externalFilter, isComposingRef, (next) => {
    const parsed = parseSearchQueryToChips(next);
    stateRef.current = parsed;
    setState(parsed);
  });

  const emitSerialized = useCallback(
    (chips: readonly SearchTagChip[], freeText: string) => {
      const serialized = serializeSearchQuery(chips, freeText);
      if (recordEmit(serialized)) {
        onCommitRef.current(serialized);
      }
      return serialized;
    },
    [recordEmit]
  );

  const applyState = useCallback(
    (nextChips: SearchTagChip[], nextFreeText: string, shouldEmit = true) => {
      const nextState = { chips: nextChips, freeText: nextFreeText };
      stateRef.current = nextState;
      setState(nextState);
      if (shouldEmit) {
        return emitSerialized(nextChips, nextFreeText);
      }
      return serializeSearchQuery(nextChips, nextFreeText);
    },
    [emitSerialized]
  );

  const onInputChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const nextFreeText = e.target.value;
      const currentChips = stateRef.current.chips;
      const shouldEmit = !isComposingRef.current && !isNativeInputComposing(e.nativeEvent);
      applyState(currentChips, nextFreeText, shouldEmit);
    },
    [applyState]
  );

  const onCompositionStart = useCallback(() => {
    isComposingRef.current = true;
  }, []);

  const onCompositionEnd = useCallback(
    (e: CompositionEvent<HTMLInputElement>) => {
      isComposingRef.current = false;
      const nextFreeText = e.currentTarget.value;
      applyState(stateRef.current.chips, nextFreeText, true);
    },
    [applyState]
  );

  const getCurrentSerialized = useCallback(
    () => serializeSearchQuery(stateRef.current.chips, stateRef.current.freeText),
    []
  );

  return {
    chips: state.chips,
    freeText: state.freeText,
    isComposingRef,
    onInputChange,
    onCompositionStart,
    onCompositionEnd,
    applyState,
    getCurrentSerialized,
  };
}
