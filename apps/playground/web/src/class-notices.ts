// The browser says when a class is about to start (FIGMA.md D98), where the guardian asked for it: each
// browser has a switch of its own, beside the mail's. The platform is given the address the browser's push
// service made for this page and wakes it with an empty push; push.js has the words.

import { call } from "./api.ts";
import { language } from "./i18n.ts";
import { getAccount } from "./screens.ts";

/** Whether this browser can, and the platform does. On an iPhone, only from its home screen. */
export const canNotify = () =>
  Boolean(getAccount().web_push_key) && "serviceWorker" in navigator && "PushManager" in globalThis && "Notification" in globalThis;

/** The service worker, with its words in the page's language. */
async function worker() {
  await navigator.serviceWorker.register(`push.js?lang=${language()}`);
  return navigator.serviceWorker.ready;
}

const tell = (endpoint: string, on: boolean) => call("api/account/browser", { endpoint, on });

const subscribed = async () => (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();

/**
 * Whether this browser is told of the classes. One that is gives its address again: the platform may have
 * let it go, or have it as that of whoever was signed in here before.
 */
export async function notified() {
  if (Notification.permission !== "granted") return false;
  const subscription = await subscribed();
  if (!subscription) return false;
  await worker();
  await tell(subscription.endpoint, true);
  return true;
}

/** Asks the browser's leave, in the tap itself as Safari wants it. False where the guardian or the browser says no. */
export async function notify() {
  if (await Notification.requestPermission() !== "granted") return false;
  const { pushManager } = await worker();
  // One made with another key is of no use to the platform, and the browser would keep it.
  await (await pushManager.getSubscription())?.unsubscribe();
  const { endpoint } = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: getAccount().web_push_key });
  await tell(endpoint, true);
  return true;
}

/** This browser is told no more: the switch turned off, or the guardian signing out. */
export async function stopNotifying() {
  if (!canNotify()) return;
  const subscription = await subscribed();
  if (!subscription) return;
  // The browser first: with its address gone, a platform that was not reached finds nobody there.
  await subscription.unsubscribe();
  await tell(subscription.endpoint, false);
}
