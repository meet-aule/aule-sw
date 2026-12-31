// The page's service worker, for one thing: to say that a class is about to
// start in a browser where the family asked for it (web/src/class-notices.ts).
// It answers no request of the page's and keeps no file of it.
//
// The push that wakes it is empty, and the words are these: they show on a
// locked screen, so they name nobody.
const WORDS = {
  es: { title: "Hoy hay clase con Aule", body: "Empieza pronto." },
  en: { title: "There is a class with Aule today", body: "It starts soon." },
};
const language = new URL(self.location.href).searchParams.get("lang") === "en" ? "en" : "es";

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("push", (event) => {
  const { title, body } = WORDS[language];
  event.waitUntil(self.registration.showNotification(title, { body, lang: language, icon: "icon-192.png", tag: "class" }));
});

/** The page where it is already open, or a new one. */
async function open() {
  const { scope } = self.registration;
  const pages = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const page = pages.find(({ url }) => url.startsWith(scope));
  return page ? page.focus() : self.clients.openWindow(scope);
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(open());
});
