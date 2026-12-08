// A small store that a screen drawn by Preact reads (useStore) and the page's
// own code sets: what a screen shows is its state, never the DOM's.
import { useLayoutEffect, useState } from "preact/hooks";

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

/** Start with the value in the HTML, then subscribe and catch up to the live value before paint. */
export function useSnapshot<T>(subscribe: (notify: () => void) => () => void, read: () => T, initial: T): T {
  const [value, setValue] = useState(initial);
  useLayoutEffect(() => {
    const update = () => setValue(() => read());
    const stop = subscribe(update);
    update();
    return stop;
  }, [subscribe, read]);
  return value;
}

/** The store's state, drawn again when it changes; its first state while the page hydrates. */
export function useStore<T>(of: Store<T>): T {
  return useSnapshot(of.subscribe, of.get, of.initial);
}
