/* whiteboard-ai player/widgets/runtime.js @ 67d574c.
MIT License

Copyright (c) 2026 Whiteboard AI Tutor contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
// The upstream reconciler runs in immediate mode. Only authored widget expansions
// reach this adapter. Playback state is local to the mounted session surface.
export function widgetPlayer(layer, expand) {
  const objs = new Map();
  function build(spec) {
    const g = document.createElementNS("http://www.w3.org/2000/svg", spec.type);
    for (const [key, value] of Object.entries(spec.attrs)) g.setAttribute(key, value);
    g.textContent = spec.text ?? "";
    layer.append(g);
    return { g, spec };
  }

  // syncWidget's enter/update/remove path from the v1.1 player, scoped to one
  // widget. The session has no lesson playback timeline or animation callbacks.
  return function syncWidget(params) {
    const seen = new Set();
    for (const raw of expand(params)) {
      const op = { ...raw, id: "garden." + raw.id };
      seen.add(op.id);
      const cur = objs.get(op.id);
      if (!cur) {
        objs.set(op.id, build(op));
      } else if (JSON.stringify(cur.spec) !== JSON.stringify(op)) {
        const next = build(op);
        layer.insertBefore(next.g, cur.g);
        cur.g.remove();
        objs.set(op.id, next);
      }
    }
    for (const [id, obj] of objs) {
      if (!seen.has(id)) {
        obj.g.remove();
        objs.delete(id);
      }
    }
  };
}
