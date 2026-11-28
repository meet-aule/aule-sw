import { widgetPlayer } from "./widget-player.js";

function gardenOps({ width, height }) {
  const cell = 22, left = 24, top = 12;
  const ops = [];
  for (let row = 0; row < width; row++) {
    for (let col = 0; col < height; col++) {
      ops.push({ id: row + "-" + col, type: "rect", attrs: {
        x: left + col * cell, y: top + row * cell, width: cell, height: cell,
        fill: "#ede0ca", stroke: "#ab6749", "stroke-width": 1,
      } });
    }
  }
  ops.push({ id: "length", type: "text", attrs: {
    x: left + height * cell / 2, y: top + width * cell + 17, "text-anchor": "middle",
  }, text: height + " m" });
  ops.push({ id: "width", type: "text", attrs: {
    x: left + height * cell + 6, y: top + width * cell / 2 + 5,
  }, text: width + " m" });
  return ops;
}

export function gardenBoard($, language, changed) {
  const panel = $("garden"), toggle = $("garden-toggle"), slider = $("garden-width");
  const draw = widgetPlayer($("garden-layer"), gardenOps);
  let fence = 20, prediction = null;
  const choose = (es, en) => language() === "en" ? en : es;
  function scene() {
    if (panel.hidden) return null;
    const width = Number(slider.value);
    return { kind: "garden", width, height: fence / 2 - width, fence, prediction };
  }
  function render() {
    const state = scene();
    if (!state) return;
    const { width, height } = state;
    const base = fence / 2 - 2;
    draw(state);
    $("garden-task").textContent = choose(
      `Tienes ${fence} m de cerca. El primer huerto mide 2 × ${base} m. Mueve el ancho para diseñar otro.`,
      `You have ${fence} m of fence. The first garden is 2 × ${base} m. Move the width to design another.`);
    $("garden-size").textContent = `${width} × ${height} m`;
    $("garden-question").textContent = choose("¿Cuál tiene más espacio para sembrar?", "Which has more planting space?");
    const options = $("garden-options");
    if (!options.childElementCount) {
      for (const [value, es, en] of [["first","El primero","The first"],["current","Mi diseño","My design"],["equal","Son iguales","Equal space"]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "compact";
        button.textContent = choose(es, en);
        button.onclick = () => { prediction = value; render(); };
        button.dataset.choice = value;
        options.append(button);
      }
    }
    for (const button of options.children) {
      button.disabled = width === 2;
      button.setAttribute("aria-pressed", String(prediction === button.dataset.choice));
    }
    const area = width * height, original = base * 2;
    const correct = area > original ? "current" : area < original ? "first" : "equal";
    $("garden-feedback").textContent = prediction
      ? (prediction === correct ? choose("¡Así es! ", "That's right! ") : choose("Compara los cuadrados. ", "Compare the squares. ")) +
        choose(`Primer huerto: ${original} m². Tu diseño: ${area} m².`, `First garden: ${original} m². Your design: ${area} m².`)
      : "";
    $("garden-next").hidden = !prediction;
    $("garden-next").textContent = fence === 20 ? choose("Probar con 24 m", "Try 24 m") : choose("Volver a 20 m", "Try 20 m again");
    changed();
  }
  function close() {
    panel.hidden = true;
    prediction = null;
    fence = 20;
    slider.value = 2;
    for (const id of ["garden-feedback", "garden-size", "garden-task", "garden-question"]) $(id).textContent = "";
    toggle.setAttribute("aria-expanded", "false");
    toggle.dataset.i18n = "session.garden_open";
    toggle.textContent = choose("Abrir pizarra · Huerto", "Open board · Garden");
    $("garden-options").replaceChildren();
    changed();
  }
  function start(metres) {
    fence = metres;
    prediction = null;
    slider.max = fence / 4;
    slider.value = 2;
    render();
  }
  toggle.onclick = () => {
    if (!panel.hidden) { close(); return; }
    panel.hidden = false;
    toggle.setAttribute("aria-expanded", "true");
    toggle.dataset.i18n = "session.garden_close";
    toggle.textContent = choose("Cerrar pizarra del huerto", "Close garden board");
    start(20);
    slider.focus();
  };
  slider.oninput = () => { prediction = null; render(); };
  $("garden-next").onclick = () => { start(fence === 20 ? 24 : 20); slider.focus(); };
  return { scene, close };
}
