import { useEffect, useReducer } from "preact/hooks";

/** The moment it is drawn, and drawn again when the page is looked at: one left open overnight comes back on another day. */
export function useNow(): Date {
  const [, look] = useReducer((looks: number) => looks + 1, 0);
  useEffect(() => {
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, []);
  return new Date();
}
