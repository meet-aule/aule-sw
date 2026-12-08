// A small store that a screen drawn by React reads (useStore) and the page's
// own code sets: what a screen shows is its state, never the DOM's.
import { useSyncExternalStore } from "react";

export type Store<T> = {
  /** The state the page's markup was written with (prerender.tsx), which hydration reads. */
  readonly initial: T;
  get(): T;
  set(changes: Partial<T>): void;
  subscribe(listener: () => void): () => void;
};

export function store<T extends object>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    initial,
    get: () => state,
    set(changes) {
      state = { ...state, ...changes };
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** The store's state, drawn again when it changes; its first state while the page hydrates. */
export function useStore<T>(of: Store<T>): T {
  return useSyncExternalStore(of.subscribe, of.get, () => of.initial);
}
