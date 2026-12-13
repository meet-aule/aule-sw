// Runs in the browser via Playwright. Return only the state needed by the scorer.
export function readTurn(prompt: string) {
  const rows = [...document.querySelectorAll<HTMLLIElement>('#transcript li')];
  const index = rows.findLastIndex(r => r.dataset.who === 'you' && r.textContent === prompt);
  const answer = index < 0 ? '' : rows.slice(index + 1).filter(r => r.dataset.who === 'tutor')
    .map(r => r.textContent.trim()).join(' ').trim();
  const lines = [];
  for (const [group, svg] of [...document.querySelectorAll<SVGSVGElement>('#board svg')].entries()) {
    for (const t of svg.querySelectorAll('text')) {
      if (!t.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) || !t.getBoundingClientRect().width) continue;
      const i = t.textContent.search(/\S/);
      if (i < 0 || !(t.firstChild instanceof Text) || i >= t.firstChild.length) continue;
      const range = document.createRange();
      range.setStart(t.firstChild, i);
      range.setEnd(t.firstChild, i + 1);
      const glyph = range.getBoundingClientRect();
      if (glyph.width > 0) lines.push({text:t.textContent, x:glyph.x, y:glyph.y, charWidth:glyph.width, group});
    }
  }
  const options = [...document.querySelectorAll('#board-drawing button.choice-option')].filter(
    button => button.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) && button.getBoundingClientRect().width > 0,
  ).map(button => button.textContent.trim());
  return {reply: Boolean(answer), answer, lines, options};
}
