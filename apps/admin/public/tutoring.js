import { $, get, post, say, signOutButton } from "./common.js";

const path = "/api/settings/primary-pace";
const planned = $("planned");
const extra = $("extra");
const form = $("pace-form");
const save = $("save");
let current;
let saving = false;

function values() {
  return {
    planned_minutes: planned.value.trim() === "" ? NaN : Number(planned.value),
    extra_minutes: extra.value.trim() === "" ? NaN : Number(extra.value),
  };
}

function valid(pair, ceiling) {
  return Number.isSafeInteger(pair?.planned_minutes) && pair.planned_minutes >= 1
    && Number.isSafeInteger(pair.extra_minutes) && pair.extra_minutes >= 0
    && Number.isSafeInteger(ceiling) && pair.planned_minutes + pair.extra_minutes <= ceiling;
}

function showPolicy(policy) {
  if (!valid(policy, policy?.ceiling_minutes)) throw new Error("invalid_policy");
  current = policy;
  $("retry").hidden = true;
  planned.value = String(policy.planned_minutes);
  extra.value = String(policy.extra_minutes);
  planned.max = String(policy.ceiling_minutes);
  extra.max = String(policy.ceiling_minutes - 1);
  $("ceiling").textContent = `La duración prevista y la prórroga pueden sumar hasta ${policy.ceiling_minutes} min.`;
  save.disabled = true;
  form.hidden = false;
}

function edit() {
  const pair = values();
  const allowed = valid(pair, current.ceiling_minutes);
  say(allowed ? "" : `Usa minutos enteros, con al menos 1 de duración prevista y hasta ${current.ceiling_minutes} en total.`);
  say("", "status");
  save.disabled = !allowed || (pair.planned_minutes === current.planned_minutes && pair.extra_minutes === current.extra_minutes);
}

async function load() {
  $("retry").hidden = true;
  say("Cargando los ajustes…", "status");
  say("");
  try {
    showPolicy(await get(path));
    say("", "status");
  } catch (error) {
    if (error.message === "signed_out") return;
    form.hidden = true;
    $("retry").hidden = false;
    say("", "status");
    say("No se pudieron cargar los ajustes de primaria.");
  }
}

form.addEventListener("input", edit);
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!current || saving || save.disabled) return;
  const pair = values();
  if (!valid(pair, current.ceiling_minutes)) return edit();
  saving = true;
  planned.disabled = extra.disabled = save.disabled = true;
  say("");
  say("Guardando…", "status");
  try {
    showPolicy(await post(`${path}/save`, pair));
    say("Cambios guardados para las próximas tutorías.", "status");
  } catch (error) {
    if (error.message === "signed_out") return;
    say("", "status");
    say(error.status === 400 ? "El servidor rechazó estos valores. Vuelve a cargar los ajustes para consultar el límite actual." : "No se pudo confirmar el guardado. Vuelve a intentarlo.");
    $("retry").hidden = error.status !== 400;
    save.disabled = false;
  } finally {
    saving = false;
    planned.disabled = extra.disabled = false;
  }
});

$("retry").addEventListener("click", () => { form.hidden = true; return load(); });
signOutButton();
load();
