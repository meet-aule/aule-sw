// What every page of the console shares: finding its elements, drawing a
// value as text, asking the console's API, and «Salir». A signed-out answer
// sends the page to the sign-in, a fixed address; nothing here takes an
// address from the request.

export const $ = (id) => document.getElementById(id);

/** A table cell that holds a value as text. */
export function cell(text, className) {
  const element = document.createElement("td");
  element.textContent = text ?? "";
  if (className) element.className = className;
  return element;
}

/** Says something in a message line, or hides it when there is nothing to say. */
export function say(text, id = "message") {
  $(id).textContent = text;
  $(id).hidden = !text;
}

// Signed out, or not on the team: the sign-in page, a fixed address.
function signedOut(response) {
  if (response.status !== 401 && response.status !== 403) return false;
  location.replace("/signin");
  return true;
}

/** What an API route answers. A failure is an error named signed_out, not_found or failed. */
export async function get(path) {
  const response = await fetch(path);
  if (signedOut(response)) throw new Error("signed_out");
  if (response.status === 404) throw new Error("not_found");
  if (!response.ok) throw new Error("failed");
  return response.json();
}

/**
 * A write to the API, as JSON; the browser adds the page's Origin, which the
 * console checks. A failure is an error named signed_out, sign_in_again (a
 * passkey wants a recent sign-in) or failed, which carries the answer's
 * status: a refusal (400), or a conflict the route names (409, such as a
 * family that pays), is not an outage.
 */
export async function post(path, body) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (signedOut(response)) throw new Error("signed_out");
  if (response.status === 409) {
    const answer = await response.json().catch(() => ({}));
    if (answer?.error === "sign_in_again") throw new Error("sign_in_again");
  }
  if (!response.ok) {
    const failed = new Error("failed");
    failed.status = response.status;
    throw failed;
  }
  return response.json();
}

/** A family's id as the platform writes it: only this goes into a link or an API path. */
export const FAMILY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A link to a family's page with its name as text, or the name alone when the id is not a family's. */
export function familyLink(id, name) {
  const text = name || "(sin nombre)";
  if (typeof id !== "string" || !FAMILY_ID.test(id)) return document.createTextNode(text);
  const link = document.createElement("a");
  link.href = `/family?id=${id}`;
  link.textContent = text;
  return link;
}

/**
 * A family's name as a dialog can hold it: one short line between quotes. A
 * family names itself at sign-up, so a line break, a control or direction
 * character, or a long run of words could otherwise make the dialog ask
 * something else.
 */
export function dialogName(name) {
  const line = String(name ?? "")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const letters = [...line];
  const short = letters.length > 40 ? `${letters.slice(0, 40).join("").trimEnd()}…` : line;
  return `«${short || "sin nombre"}»`;
}

/** «Salir» in the header: the console's session ends, and its platform session with it. */
export function signOutButton() {
  const button = $("signout");
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      await fetch("/api/signout", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    } finally {
      location.replace("/signin");
    }
  });
}
