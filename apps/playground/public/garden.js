import { widgetPlayer } from "./widget-player.js";

function gardenOps(state) {
  if (!state) return [];
  const { width, height, fence, language } = state;
  const cell = 17, top = 26;
  const ops = [];
  function plot(id, label, center, rows, columns, fill) {
    const left = center - columns * cell / 2;
    ops.push({ id: id + "-label", type: "text", attrs: {
      x: center, y: 17, "text-anchor": "middle", "font-size": 16, "font-weight": 600,
    }, text: label });
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < columns; col++) {
        ops.push({ id: id + "-" + row + "-" + col, type: "rect", attrs: {
          x: left + col * cell, y: top + row * cell, width: cell, height: cell,
          fill, stroke: "#885e43", "stroke-width": 1,
        } });
      }
    }
    ops.push({ id: id + "-size", type: "text", attrs: {
      x: center, y: top + rows * cell + 16, "text-anchor": "middle", "font-size": 15,
    }, text: rows + " × " + columns + " m" });
  }
  plot("first", language === "en" ? "First garden" : "Primer huerto", 103, 2, fence / 2 - 2, "#f0e7da");
  plot("current", language === "en" ? "My design" : "Mi diseño", 307, width, height, "#d9bc96");
  return ops;
}

export function renderGardenSnapshot(scene, language) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 410 150");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `${scene.width} × ${scene.height} m`);
  widgetPlayer(svg, gardenOps)({ ...scene, language });
  return svg;
}

export function gardenBoard($, language, changed) {
  const panel = $("garden"), slider = $("garden-width");
  const draw = widgetPlayer($("garden-layer"), gardenOps);
  let live = null;
  const choose = (es, en) => language() === "en" ? en : es;
  function design(fence, width, prediction = null) {
    return { kind: "garden", width, height: fence / 2 - width, fence, prediction };
  }
  function update(state) {
    live = state;
    changed();
  }
  function paint(state, title, reviewing = false) {
    if (!state && panel.hidden) return;
    panel.hidden = !state;
    if (!state) {
      draw(null);
      slider.value = 2;
      $("garden-title").textContent = "";
      for (const id of ["garden-feedback", "garden-size", "garden-task", "garden-question"]) $(id).textContent = "";
      $("garden-options").replaceChildren();
      return;
    }
    const { width, height, fence, prediction } = state;
    const base = fence / 2 - 2;
    draw({ ...state, language: language() });
    $("garden-title").textContent = title || choose("Diseña el huerto del cole", "Design the school garden");
    slider.max = fence / 4;
    slider.value = width;
    slider.disabled = reviewing;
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
        button.onclick = () => { if (live) update({ ...live, prediction: value }); };
        button.dataset.choice = value;
        options.append(button);
      }
    }
    for (const button of options.children) {
      button.disabled = reviewing || width === 2;
      button.setAttribute("aria-pressed", String(prediction === button.dataset.choice));
    }
    const area = width * height, original = base * 2;
    const correct = area > original ? "current" : area < original ? "first" : "equal";
    $("garden-feedback").textContent = prediction
      ? (prediction === correct ? choose("¡Así es! ", "That's right! ") : choose("Compara los cuadrados. ", "Compare the squares. ")) +
        choose(`Primer huerto: ${original} m². Tu diseño: ${area} m².`, `First garden: ${original} m². Your design: ${area} m².`)
      : "";
    $("garden-next").hidden = !prediction || reviewing;
    $("garden-next").textContent = fence === 20 ? choose("Probar con 24 m", "Try 24 m") : choose("Volver a 20 m", "Try 20 m again");
  }
  slider.oninput = () => { if (live) update(design(live.fence, Number(slider.value))); };
  $("garden-next").onclick = () => { if (live) update(design(live.fence === 20 ? 24 : 20, 2)); slider.focus(); };
  return {
    scene: () => live,
    open() { live ??= design(20, 2); },
    restore(state) { live = state; },
    close() { live = null; },
    paint,
  };
}
