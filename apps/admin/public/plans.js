// «Planes»: the closed beta's plans, each with its price, its hours a month
// and its sessions a week, made and changed here. The form shows soles and
// hours; the platform keeps cents and minutes (labels.js converts both ways,
// and is tested). A plan is never deleted: it is turned off.

import { $, cell, get, post, say, signOutButton } from "./common.js";
import { hours, price, readTier, tierFields } from "./labels.js";

// Each field of the form, by the name readTier gives a mistake.
const INPUTS = {
  name: $("tier-name"),
  id: $("tier-id"),
  price: $("tier-price"),
  hours: $("tier-hours"),
  sessions: $("tier-sessions"),
  position: $("tier-position"),
};
const HINTS = {
  name: "tier-name-hint",
  id: "tier-id-hint",
  price: "tier-price-hint",
  hours: "tier-hours-hint",
  sessions: "tier-sessions-hint",
  position: "tier-position-hint",
};

let tiers = [];
// The plan being changed, or null for a new one.
let editing = null;
let saving = false;

/**
 * One field marked wrong with its mistake said under the form, or every
 * field cleared. The mistake is in the field's description only while it
 * shows: a description is read out even when hidden.
 */
function mark(field, text = "") {
  for (const [name, input] of Object.entries(INPUTS)) {
    const wrong = name === field;
    input.setAttribute("aria-invalid", wrong ? "true" : "false");
    input.setAttribute("aria-describedby", wrong ? `${HINTS[name]} tier-error` : HINTS[name]);
  }
  say(text, "tier-error");
}

const noCap = (value, shown) => (value === null || value === undefined ? "Sin tope" : shown(value));

function row(tier) {
  const line = document.createElement("tr");
  const actions = document.createElement("td");
  const edit = document.createElement("button");
  edit.type = "button";
  edit.textContent = "Editar";
  // Every row's button says «Editar»: its name says which plan.
  edit.setAttribute("aria-label", `Editar ${tier.name ?? tier.id}`);
  edit.addEventListener("click", () => openForm(tier));
  actions.append(edit);
  line.append(
    cell(String(tier.position ?? "")),
    cell(tier.name),
    cell(tier.id, "code"),
    cell(price(tier.price_cents, tier.currency)),
    cell(noCap(tier.minutes_per_month, hours)),
    cell(noCap(tier.sessions_per_week, String)),
    cell(tier.active === false ? "Inactivo" : "Activo"),
    actions,
  );
  return line;
}

async function load() {
  $("retry").hidden = true;
  try {
    const answer = await get("/api/tiers");
    tiers = (Array.isArray(answer?.tiers) ? answer.tiers : [])
      .filter((tier) => typeof tier?.id === "string")
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    $("tiers").replaceChildren(...tiers.map(row));
    $("empty").hidden = tiers.length > 0;
    say("");
  } catch (error) {
    if (error.message === "signed_out") return;
    $("retry").hidden = false;
    say("No se pudieron cargar los planes.");
  }
}

/** The form for a plan, or for a new one; a plan's code stays as it was made. */
function openForm(tier = null) {
  editing = tier;
  const values = tierFields(tier);
  for (const [name, input] of Object.entries(INPUTS)) input.value = values[name];
  // A new plan goes after the others.
  if (!tier) INPUTS.position.value = String(tiers.reduce((most, { position }) => Math.max(most, Number.isInteger(position) ? position + 1 : 0), 0));
  $("tier-active").checked = values.active;
  INPUTS.id.readOnly = Boolean(tier);
  $("tier-title").textContent = tier ? `Editar ${tier.name ?? tier.id}` : "Nuevo plan";
  mark("");
  say("", "status");
  $("tier-section").hidden = false;
  INPUTS.name.focus();
}

function closeForm() {
  editing = null;
  $("tier-section").hidden = true;
  mark("");
}

async function save(event) {
  event.preventDefault();
  if (saving) return;
  const read = readTier(
    { ...Object.fromEntries(Object.entries(INPUTS).map(([name, input]) => [name, input.value])), active: $("tier-active").checked },
    editing?.currency || "PEN",
  );
  if (read.error) {
    mark(read.field, read.error);
    return INPUTS[read.field].focus();
  }
  // A new plan with a code that is taken would change that plan instead.
  if (!editing && tiers.some(({ id }) => id === read.tier.id)) {
    mark("id", "Ya hay un plan con ese código. Cámbialo, o edita ese plan en la lista.");
    return INPUTS.id.focus();
  }
  saving = true;
  $("tier-save").disabled = true;
  say("Guardando…", "status");
  try {
    await post(`/api/tiers/${encodeURIComponent(read.tier.id)}/save`, read.tier);
    closeForm();
    say(`Plan «${read.tier.name}» guardado.`, "status");
    await load();
    $("new-tier").focus();
  } catch (error) {
    if (error.message === "signed_out") return;
    say("", "status");
    say(error.status === 400 ? "El servidor no aceptó este plan. Revisa los valores." : "No se pudo guardar el plan. Inténtalo otra vez.", "tier-error");
  } finally {
    saving = false;
    $("tier-save").disabled = false;
  }
}

signOutButton();
$("new-tier").addEventListener("click", () => openForm());
$("tier-form").addEventListener("submit", save);
// A mistake is cleared as soon as it is being fixed, and said again only on «Guardar plan».
$("tier-form").addEventListener("input", () => mark(""));
$("tier-cancel").addEventListener("click", () => {
  closeForm();
  $("new-tier").focus();
});
$("retry").addEventListener("click", load);
load();
