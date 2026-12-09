import { useLayoutEffect, useRef } from "preact/hooks";
import { useOnShow } from "./hooks.ts";
import { onAccount } from "./screens.ts";

/** Forget private form values when returning home or signing out. */
export function useFamilyReset(reset: () => void) {
  const latest = useRef(reset);
  latest.current = reset;
  useOnShow("home", reset);
  useLayoutEffect(() => onAccount(account => { if (!account.signed_in) latest.current(); }), []);
}
