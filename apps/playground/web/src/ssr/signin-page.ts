// signin-page.ts as the build's prerender sees it (vite.config.ts): the sign-in
// as it starts, with no page, no request and nothing kept.
import { wordsIn } from "../i18n.js";
import { createSignIn } from "../signin.ts";

const nothing = () => {};

export const entryText = (key: string, values?: Record<string, unknown>) => wordsIn("es", `entry.${key}`, values) as string;
export const call = () => new Promise<unknown>(nothing);
export const say = nothing;
export const recall = () => null;
export const remember = nothing;
export const returning = () => false;

export const signIn = createSignIn({
  call,
  say,
  go: nothing,
  setAccount: nothing,
  focus: nothing,
  language: () => "es",
  entryText,
  clean: (raw: string) => raw,
  returning: nothing,
  later: nothing,
});
