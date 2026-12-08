import { useLayoutEffect, useRef } from "preact/hooks";
import { useOnShow } from "../../hooks.ts";
import { onAccount } from "../../screens.js";

/** Private answers are forgotten when the interview ends or the family signs out. */
export function useInterviewReset(reset: () => void) {
  const latest = useRef(reset);
  latest.current = reset;
  useOnShow("home", reset);
  useLayoutEffect(() => onAccount(account => { if (!account.signed_in) latest.current(); }), []);
}
