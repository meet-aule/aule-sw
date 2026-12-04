// A family's page: its adults, its children with what each kind of consent
// says now, its plan with the trial, the month's hours and every plan it has
// had, its place in the closed beta, the provider
// that recognizes its speech, its sessions and the notices it was sent. Never
// what was said: the platform does not send it. The family is the one in the
// page's address, checked to be a family's id before anything is asked.

import { $, FAMILY_ID, cell, get, post, say, signOutButton } from "./common.js";
import { acceptBeta, grant, knowsBeta, removeBeta, ungrant } from "./grant.js";
import {
  CONSENTS,
  HEARINGS,
  LANGUAGES,
  NONE,
  NOTICES,
  PLANS,
  age,
  betaText,
  consentText,
  day,
  dayTime,
  dayYear,
  ending,
  grantedBy,
  hoursText,
  label,
  length,
  mode,
  noticesBy,
  planDays,
  planText,
  serverHearing,
  trialText,
  way,
} from "./labels.js";

const PAGE = 20;
const id = new URLSearchParams(location.search).get("id") ?? "";

const line = (...cells) => {
  const row = document.createElement("tr");
  row.append(...cells);
  return row;
};

/** A list a page at a time: its rows drawn by `draw`, and its «Más» button while there are more. */
function paged(path, list, body, button, draw) {
  let next = null;
  let asking = false;
  async function more(first = false) {
    if (asking) return;
    asking = true;
    $(button).disabled = true;
    try {
      const params = new URLSearchParams({ limit: String(PAGE) });
      if (!first && next) params.set("before", next);
      const answer = await get(`${path}?${params}`);
      const rows = Array.isArray(answer[list]) ? answer[list].map(draw) : [];
      if (first) $(body).replaceChildren(...rows);
      else $(body).append(...rows);
      next = typeof answer.next === "string" ? answer.next : null;
      $(button).hidden = next === null;
    } catch (error) {
      if (error.message !== "signed_out") say("No se pudo cargar todo. Recarga la página.");
    } finally {
      asking = false;
      $(button).disabled = false;
    }
  }
  $(button).addEventListener("click", () => more());
  return more;
}

// The choices on the page, each a radio button with the provider it stands
// for: "" is the server's own, which is no choice.
let hearings = [];

/**
 * The provider that recognizes the family's speech: the server's own first,
 * then each one the platform says a family can be given, with the one in
 * force marked. A platform that says nothing of it leaves the block hidden.
 */
function showHearing(hearing) {
  const known = Array.isArray(hearing?.choices);
  $("hearing-block").hidden = !known;
  if (!known) return;
  const chosen = typeof hearing.choice === "string" ? hearing.choice : "";
  const names = hearing.choices.filter((name) => typeof name === "string" && name);
  hearings = [["", serverHearing(hearing.default)], ...names.map((name) => [name, label(HEARINGS, name)])].map(([value, text], index) => {
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "hearing";
    input.id = `hearing-${index}`;
    input.value = value;
    input.checked = value === chosen;
    const words = document.createElement("label");
    words.htmlFor = input.id;
    words.textContent = text;
    const choice = document.createElement("div");
    choice.className = "choice";
    choice.append(input, words);
    return { input, choice };
  });
  $("hearing-options").replaceChildren(...hearings.map(({ choice }) => choice));
}

let saving = false;

/** «Guardar cambios»: the marked provider goes to this family, and the page shows what the platform kept. */
async function saveHearing(event) {
  event.preventDefault();
  const marked = hearings.find(({ input }) => input.checked);
  if (saving || !marked) return;
  saving = true;
  $("hearing-save").disabled = true;
  say("", "hearing-done");
  say("", "hearing-error");
  try {
    showHearing(await post(`/api/families/${id}/hearing`, { hearing: marked.input.value || null }));
    say("Guardado. Vale desde la próxima sesión de esta familia.", "hearing-done");
  } catch (error) {
    if (error.message !== "signed_out") {
      const refused = error.status === 400;
      say(refused ? "El servidor no acepta ese proveedor. Recarga la página." : "No se pudo guardar el reconocimiento de voz. Inténtalo otra vez.", "hearing-error");
    }
  } finally {
    saving = false;
    $("hearing-save").disabled = false;
  }
}

function show(family) {
  $("family-name").textContent = family.name;
  const facts = [family.source ? `Enlace: ${family.source}` : "Sin enlace", `Se registró el ${dayYear(family.created_at)}`];
  $("family-facts").textContent = facts.join(" · ");
  $("guardians").replaceChildren(
    ...(family.guardians ?? []).map((guardian) =>
      line(cell(guardian.name), cell(guardian.email), cell(label(LANGUAGES, guardian.language)), cell(noticesBy(guardian)), cell(day(guardian.created_at))),
    ),
  );
  $("children").replaceChildren(
    ...(family.children ?? []).map((child) =>
      line(
        cell(child.nickname),
        cell(age(child.age)),
        cell(child.grade ?? NONE),
        ...Object.keys(CONSENTS).map((purpose) => cell(consentText(child.consent?.[purpose]))),
        cell(day(child.created_at)),
      ),
    ),
  );
  $("plan").textContent = planText(family.standing);
  $("trial").textContent = trialText(family.trial);
  $("ungrant").hidden = family.standing?.plan !== "granted";
  const hours = hoursText(family.standing);
  $("hours").textContent = `Horas en los últimos 30 días: ${hours}.`;
  $("hours").hidden = hours === NONE;
  $("beta-block").hidden = !knowsBeta(family);
  $("beta").textContent = betaText(family);
  $("beta-accept").hidden = !knowsBeta(family) || Boolean(family.beta_accepted_at);
  $("beta-remove").hidden = !knowsBeta(family) || !family.beta_accepted_at;
  $("plans").replaceChildren(
    ...(family.plans ?? []).map((plan) =>
      line(cell(label(PLANS, plan.plan)), cell(day(plan.starts_at)), cell(day(plan.ends_at)), cell(planDays(plan)), cell(plan.note ?? NONE), cell(grantedBy(plan))),
    ),
  );
  const sessions = family.sessions ?? {};
  const started = sessions.started === 1 ? "1 sesión empezada" : `${sessions.started ?? 0} sesiones empezadas`;
  const last = sessions.last_started_at ? `; la última el ${dayTime(sessions.last_started_at)}` : "";
  const open = sessions.open > 0 ? `; ${sessions.open} abierta${sessions.open === 1 ? "" : "s"} ahora` : "";
  $("sessions-summary").textContent = `${started}${last}${open}.`;
  showHearing(family.hearing);
  $("family").hidden = false;
}

let family = null;

/** The family's page, drawn; false when there is none to draw. */
async function load() {
  try {
    const answer = await get(`/api/families/${id}`);
    show(answer);
    family = { id, name: answer.name };
    return true;
  } catch (error) {
    if (error.message === "not_found") say("Esa familia ya no existe.");
    else if (error.message !== "signed_out") say("No se pudo cargar la familia. Recarga la página.");
    return false;
  }
}

signOutButton();
if (!FAMILY_ID.test(id)) {
  say("Esa familia no existe.");
} else {
  const sessions = paged(`/api/families/${id}/sessions`, "sessions", "sessions", "more-sessions", (session) =>
    line(
      cell(dayTime(session.created_at)),
      cell(session.child),
      cell(length(session.seconds)),
      cell(ending(session)),
      cell(mode(session.engine)),
      cell(way(session.via)),
      // The provider its agent said heard it, at the session's end: none before.
      cell(label(HEARINGS, session.hearing)),
    ),
  );
  const notices = paged(`/api/families/${id}/notices`, "notices", "notices", "more-notices", (notice) =>
    line(cell(dayTime(notice.created_at)), cell(label(NOTICES, notice.kind)), cell(notice.child ?? NONE), cell(dayTime(notice.read_at)), cell(dayTime(notice.emailed_at)), cell(dayTime(notice.pushed_at))),
  );
  // Granting and ending a plan, and letting the family into the beta or out
  // of it, work here as on «Familias»; the page then shows the family as it is.
  $("hearing-form").addEventListener("submit", saveHearing);
  $("grant").addEventListener("click", () => family && grant(family, load));
  $("ungrant").addEventListener("click", () => family && ungrant(family, load));
  $("beta-accept").addEventListener("click", () => family && acceptBeta(family, load));
  $("beta-remove").addEventListener("click", () => family && removeBeta(family, load));
  load().then((found) => found && Promise.all([sessions(true), notices(true)]));
}
