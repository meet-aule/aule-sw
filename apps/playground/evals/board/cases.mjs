export const cases = [
  { id: 'conditional-equality', turns: [
    { prompt: "Pon exactamente esta línea de Python en la pizarra y déjame predecir qué imprime: print('mayor' if 5 > 5 else 'igual')", code: "print('mayor' if 5 > 5 else 'igual')" },
  ] },
  { id: 'negative-index', turns: [
    { prompt: "Escribe en la pizarra esta línea de Python para que pueda leerla: print(['rojo', 'azul', 'verde'][-2])", code: "print(['rojo', 'azul', 'verde'][-2])" },
  ] },
  { id: 'indentation-repair', turns: [
    { prompt: 'Muestra en la pizarra dos líneas de Python. La primera es if True: y la segunda es print(7). Quiero ver el error de sangría, así que pon ambas al mismo nivel.', indent: false },
    { prompt: 'Encontré el error. Actualiza la pizarra con las dos líneas corregidas, con cuatro espacios delante de print(7).', indent: true },
  ] },
];

export function matches(lines, turn) {
  // Compare tokens for these fixed examples, preserving string contents and word boundaries.
  const normalize = s => JSON.stringify(
    s.replaceAll('"', "'").match(/'[^']*'|\w+|[^\s]/g) ?? [],
  );
  if (turn.code) return lines.some(l => normalize(l.text) === normalize(turn.code));
  return lines.some(a => a.text.trim() === 'if True:' && lines.some(b => {
    if (normalize(b.text) !== normalize('print(7)') || b.y <= a.y || a.group !== b.group) return false;
    const dx = b.x - a.x;
    return turn.indent ? dx >= 2 * a.charWidth : Math.abs(dx) <= a.charWidth / 2;
  }));
}
