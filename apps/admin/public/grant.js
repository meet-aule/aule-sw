// What the team does to a family's plan and its place in the closed beta, the
// same on «Familias» and on a family's page: «Regalar plan» in the page's
// dialog (days, the beta's plan, why), «Quitar», and «Aceptar en la beta» and
// «Quitar de la beta», each asked first. Both pages hold the grant's dialog.

import { $, dialogName, get, post, say } from "./common.js";
import { TIER_ID } from "./labels.js";

const MAX_DAYS = 366;
const path = (id, action) => `/api/families/${encodeURIComponent(id)}/${action}`;

// The family the dialog is open for, and what to do once its plan is granted.
let granting = null;
let sending = false;
// Only the answer to the latest ask for the plans fills the choice.
let askedTiers = 0;

/**
 * The days' mistake said under the dialog's buttons and the field marked, or
 * both cleared. The error is in the field's description only while it shows:
 * a description is read out even when hidden.
 */
function wrong(text) {
  say(text, "grant-error");
  $("grant-days").setAttribute("aria-invalid", text ? "true" : "false");
  $("grant-days").setAttribute("aria-describedby", text ? "grant-days-hint grant-error" : "grant-days-hint");
}

// The tier a grant gives when none is named (the platform's plans::DEFAULT_TIER).
const DEFAULT_TIER = "paid";

/**
 * The beta's plans that can be granted, the active ones, in their order, with
 * the platform's own default chosen. With none, or a platform that does not
 * say, the choice is hidden and the platform grants its default.
 */
async function showTiers() {
  const mine = ++askedTiers;
  $("grant-tier-field").hidden = true;
  $("grant-tier").replaceChildren();
  let tiers = [];
  try {
    const answer = await get("/api/tiers");
    tiers = Array.isArray(answer?.tiers) ? answer.tiers : [];
  } catch (error) {
    if (error.message === "signed_out") return;
  }
  if (mine !== askedTiers) return;
  const onSale = tiers
    .filter((tier) => tier?.active === true && typeof tier.id === "string" && TIER_ID.test(tier.id))
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  $("grant-tier").append(...onSale.map((tier) => option(tier.id, typeof tier.name === "string" && tier.name ? tier.name : tier.id)));
  $("grant-tier").value = onSale.some(({ id }) => id === DEFAULT_TIER) ? DEFAULT_TIER : (onSale[0]?.id ?? "");
  $("grant-tier-field").hidden = onSale.length === 0;
}

function option(value, text) {
  const made = document.createElement("option");
  made.value = value;
  made.textContent = text;
  return made;
}

// Nobody can pay in the app yet, so the pilot's numbers count a plan granted
// after a family's first 7 days as paid; the dialog says so before granting one.
/** «Regalar plan»: opens the dialog for this family; `done` runs once the plan is granted. */
export function grant(family, done) {
  granting = { family, done };
  $("grant-family").textContent = `Para ${dialogName(family.name)}.`;
  $("grant-days").value = "30";
  $("grant-note").value = "";
  wrong("");
  wire($("grant-dialog"));
  $("grant-dialog").showModal();
  return showTiers();
}

/** «Regalar plan» in the dialog: whole days from 1 to 366, then the plan is granted and the dialog closes. */
async function send(event) {
  // «Cancelar» closes the dialog by itself (method="dialog").
  if (event.submitter?.value === "cancel") return;
  event.preventDefault();
  if (!granting || sending) return;
  const typed = $("grant-days").value.trim();
  const days = /^\d{1,3}$/.test(typed) ? Number(typed) : NaN;
  if (!(days >= 1 && days <= MAX_DAYS)) {
    wrong(`Escribe los días, un número entero de 1 a ${MAX_DAYS}.`);
    return $("grant-days").focus();
  }
  const tier = $("grant-tier-field").hidden ? "" : $("grant-tier").value;
  const { family, done } = granting;
  sending = true;
  $("grant-save").disabled = true;
  try {
    await post(path(family.id, "grant"), { days, note: $("grant-note").value, ...(tier ? { tier_id: tier } : {}) });
    $("grant-dialog").close();
    say("");
    await done();
  } catch (error) {
    if (error.message === "signed_out") return;
    const refused = error.status === 400;
    say(refused ? "El servidor no aceptó este regalo. Revisa los días y el plan." : "No se pudo regalar el plan. Inténtalo otra vez.", "grant-error");
  } finally {
    sending = false;
    $("grant-save").disabled = false;
  }
}

// The dialogs whose form is listened to: each is wired the first time it opens,
// not when this module loads, so the module is the same for every page that imports it.
const wired = new WeakSet();

function wire(dialog) {
  if (wired.has(dialog)) return;
  wired.add(dialog);
  $("grant-form").addEventListener("submit", send);
  // A mistake is cleared as soon as it is being fixed, and said again only on «Regalar plan».
  $("grant-days").addEventListener("input", () => wrong(""));
  dialog.addEventListener("close", () => {
    granting = null;
  });
}

/** Asks first, writes, then calls `done`; a failure is said in the page's message line, a conflict in its own words. */
async function confirmed(question, action, family, failed, done, conflict = failed) {
  if (!window.confirm(question)) return;
  try {
    await post(path(family.id, action), {});
    say("");
    await done();
  } catch (error) {
    if (error.message !== "signed_out") say(error.status === 409 ? conflict : failed);
  }
}

/** «Quitar»: ends a granted plan once confirmed, then calls `done`. */
export const ungrant = (family, done) =>
  confirmed(`¿Quitar el plan regalado a ${dialogName(family.name)}?`, "ungrant", family, "No se pudo quitar el plan. Inténtalo otra vez.", done);

/** «Aceptar en la beta»: the family leaves the waiting list and can start sessions on its plan. */
export const acceptBeta = (family, done) =>
  confirmed(
    `¿Aceptar a ${dialogName(family.name)} en la beta?\n\nSale de la lista de espera y puede empezar sesiones con su plan.`,
    "beta",
    family,
    "No se pudo aceptar a la familia en la beta. Inténtalo otra vez.",
    done,
  );

/** «Quitar de la beta»: the family goes back to the waiting list. */
export const removeBeta = (family, done) =>
  confirmed(
    `¿Quitar a ${dialogName(family.name)} de la beta?\n\nMientras la beta esté cerrada, vuelve a la lista de espera desde su próxima sesión.`,
    "unbeta",
    family,
    "No se pudo quitar a la familia de la beta. Inténtalo otra vez.",
    done,
    "Esta familia paga un plan: no se puede quitar de la beta mientras lo pague.",
  );

/** Whether the platform says where a family stands in the beta: an older one does not, and then no button is offered. */
export const knowsBeta = (family) => Boolean(family) && Object.hasOwn(family, "beta_accepted_at");

function button(text, quiet, act) {
  const made = document.createElement("button");
  made.type = "button";
  made.textContent = text;
  if (quiet) made.className = "quiet";
  made.addEventListener("click", act);
  return made;
}

/**
 * A table row's «Regalar plan», «Quitar» on a granted plan, and the beta's
 * button: «Aceptar en la beta» for a family waiting, «Quitar de la beta» for
 * one let in. `family` carries its standing and its beta_accepted_at.
 */
export function familyButtons(family, done) {
  const actions = document.createElement("td");
  actions.append(button("Regalar plan", false, () => grant(family, done)));
  if (family.standing?.plan === "granted") actions.append(button("Quitar", true, () => ungrant(family, done)));
  if (knowsBeta(family)) {
    actions.append(
      family.beta_accepted_at
        ? button("Quitar de la beta", true, () => removeBeta(family, done))
        : button("Aceptar en la beta", false, () => acceptBeta(family, done)),
    );
  }
  return actions;
}
