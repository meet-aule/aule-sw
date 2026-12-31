import { hydrate, type ComponentChildren } from "preact";
import styles from "../../Playground.module.css";
import { words } from "../../first-steps.ts";
import { onShow } from "../../screens.ts";
import { store, useStore } from "../../store.ts";

// A student's choice follows the scenery from the microphone to the lesson and home.
const motion = store({ paused: false, language: "es" });

function MotionButton({ language }: { language?: string }) {
  const state = useStore(motion);
  const { paused } = state;
  const lang = language ?? state.language;
  const action = words(paused ? "resume_scenery" : "pause_scenery", lang);
  return (
    <button type="button" className={styles.sceneryMotion} lang={lang}
            title={action} aria-label={action} onClick={() => motion.set({ paused: !paused })}>
      <svg viewBox="0 0 14 14" width="28" height="28" shapeRendering="crispEdges" aria-hidden="true" focusable="false">
        <path fill="#fffdf5" d="M4 0h6v1h2v1h1v2h1v6h-1v2h-1v1h-2v1H4v-1H2v-1H1v-2H0V4h1V2h1V1h2z" />
        <path fill="currentColor" d={paused ? "M5 3h1v1h2v1h1v1h2v2H9v1H8v1H6v1H5z" : "M4 4h2v6H4zM8 4h2v6H8z"} />
      </svg>
    </button>
  );
}

// The lobby and live session hydrate just their controls. The farewell mounts as a whole.
export function mountSceneryControls(sessionLanguage: () => string) {
  for (const host of document.querySelectorAll("[data-scenery-control]")) {
    hydrate(<MotionButton />, host);
  }
  const nameControl = () => motion.set({ language: sessionLanguage() });
  onShow("a05", nameControl);
  onShow("session", nameControl);
  motion.subscribe(() => document.documentElement.toggleAttribute("data-still-scenery", motion.get().paused));
}

type Props = {
  className: string;
  viewBox: string;
  align?: "xMidYMin" | "xMidYMax";
  language?: string;
  children: ComponentChildren;
};

export function Scenery({ className, viewBox, align = "xMidYMax", language, children }: Props) {
  return (
    <>
      <span data-scenery-control=""><MotionButton language={language} /></span>
      <svg className={className} aria-hidden="true" focusable="false" viewBox={viewBox}
           preserveAspectRatio={`${align} slice`} shapeRendering="crispEdges">
        {children}
      </svg>
    </>
  );
}

/** Two frames per bird, with a longer glide between wingbeats. */
function Bird() {
  return (
    <g className="scenery-bird">
      <path d="M0 0h4v2h3v2h2V2h3V0h4v2h-3v2h-3v2H6V4H3V2H0z" />
      <path d="M0 5h3V3h3V2h4v1h3v2h3v2h-4V5H9v1H7V5H4v2H0z" />
    </g>
  );
}

export function Birds() {
  return (
    <g className="scenery-flock">
      <Bird />
      <g transform="translate(19 -4) scale(.7)"><Bird /></g>
    </g>
  );
}
