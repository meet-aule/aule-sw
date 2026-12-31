import styles from "../../Playground.module.css";
import type { TargetedPointerEvent } from "preact";
import { useEffect, useRef } from "preact/hooks";

import { promise } from "../../class-days.ts";
import { draw, leavePromise, sign } from "../../days.ts";
import { useLanguage, useT } from "../../hooks.ts";
import { PAD, UNSIGNED, extended, isSigned, pathOf, pointIn, type Stroke } from "../../signature.ts";
import { useStore } from "../../store.ts";
import { Signature } from "./Signature.tsx";
import { classDays } from "./state.ts";

// Aule's own signature, in the lines of a hand.
const AULE = "M20 84C34 50 42 30 46 26c4 10 8 34 12 58M28 64c12-4 22-5 32-5M72 58c-2 14 0 25 8 25 8 0 11-12 12-24-1 14 0 24 8 24M112 24c-4 26-4 48 2 59M126 72c14 0 20-14 10-16-12-1-16 26 4 26 6 0 10-3 13-7";

const strokesNow = () => {
  const { signature } = classDays.get();
  return "strokes" in signature ? signature.strokes : [];
};

/** Where the student signs: one finger, a pen or the mouse draws, and the page does not scroll under it. */
function Pad({ name }: { name: string }) {
  const t = useT();
  const { signature, busy } = useStore(classDays);
  const pen = useRef<number | null>(null);
  const place = (event: PointerEvent, target: Element) => pointIn(target.getBoundingClientRect(), event.clientX, event.clientY);
  const down = (event: TargetedPointerEvent<HTMLDivElement>) => {
    // A second finger, or the palm, does not draw.
    if (pen.current !== null || !event.isPrimary || event.button !== 0 || busy) return;
    pen.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    const start: Stroke = [place(event, event.currentTarget)];
    draw({ strokes: [...strokesNow(), start] });
  };
  const move = (event: TargetedPointerEvent<HTMLDivElement>) => {
    if (event.pointerId !== pen.current) return;
    // A fast finger moves more often than the page draws: every place it went is part of the line.
    const passed = event.getCoalescedEvents?.() ?? [];
    const target = event.currentTarget;
    draw({ strokes: (passed.length ? passed : [event]).reduce<readonly Stroke[]>((strokes, one) => extended(strokes, place(one, target)), strokesNow()) });
  };
  const up = (event: TargetedPointerEvent<HTMLDivElement>) => {
    if (event.pointerId === pen.current) pen.current = null;
  };
  const typed = "typed" in signature;
  const empty = !typed && !signature.strokes.length;
  return (
    <div className="pad">
      <div className="pad-ink" id="sign-pad" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <svg viewBox={`0 0 ${PAD.width} ${PAD.height}`} aria-hidden="true" focusable="false">
          {!typed && <path d={pathOf(signature.strokes)} />}
        </svg>
      </div>
      {/* Written, the name is said to whoever signs without seeing it. */}
      <p className="pad-typed signature" role="status">{typed && name}</p>
      <small aria-hidden="true">{name}</small>
      {!empty && <button type="button" className="link" id="sign-clear" disabled={busy} onClick={() => {
        draw(UNSIGNED);
        // The button goes with what it cleared: a keyboard goes on from the other way to sign.
        document.getElementById("sign-type")?.focus({ preventScroll: true });
      }}>{t("days.clear")}</button>}
    </div>
  );
}

/** The student's promise, for them to sign, and signed by both (FIGMA.md D95). */
export function SignDays() {
  const t = useT();
  const language = useLanguage();
  const { student, plan, signature, signed, busy } = useStore(classDays);
  const title = useRef<HTMLHeadingElement>(null);
  const name = student?.name ?? "";
  useEffect(() => {
    if (!signed) return;
    title.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [signed]);
  return (
    <div className="frame promise" data-signed={signed || undefined}>
      {/* It stays in the page, hidden until the promise is signed: the session's script dresses it (app.ts). */}
      <div className="sign-face face-box">
        <wobnimo-mascot id="sign-face" character="mochi" state="celebrating" floor="0" aria-hidden="true"></wobnimo-mascot>
      </div>
      <h2 className={signed ? "question-title" : "sr-only"} id="days-sign-title" ref={title} tabIndex={-1}>{t(signed ? "days.deal" : "screen.days-sign")}</h2>
      <div className={styles.promiseSheet}>
        <h3 aria-hidden={!signed || undefined}>{t("days.mine")}</h3>
        <p className="sheet-says">{plan && promise(plan.days, language)}</p>
        {signed ? (
          <div className="sheet-signed">
            <div><Signature of={signature} name={name} /><small>{name}</small></div>
            <div><svg className="signature" viewBox="14 18 134 72" aria-hidden="true" focusable="false"><path d={AULE} /></svg><small>Aule</small></div>
          </div>
        ) : <Pad name={name} />}
      </div>
      <div className="promise-foot">
        <div data-message=""></div>
        {signed ? <button type="button" className="copper-go" id="sign-done" onClick={leavePromise}>{t("days.done")}</button> : <>
          <button type="button" className="copper-go" id="sign-go" disabled={busy || !isSigned(signature)} onClick={() => void sign()}>{t("days.sign")}</button>
          <div className="links">
            <button type="button" className="link" id="sign-type" disabled={busy} onClick={() => draw({ typed: true })}>{t("days.type")}</button>
            <button type="button" className="link" id="sign-later" onClick={leavePromise}>{t("days.not_now")}</button>
          </div>
        </>}
      </div>
    </div>
  );
}
