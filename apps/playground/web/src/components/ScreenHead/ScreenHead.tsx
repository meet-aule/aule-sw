// Figma: Encabezado/Base 160:1348 (Atrás=Sí 160:1349, Atrás=No 160:1352), with
// Aule's logo, and the progress header under it (Barra de progreso/Base
// 160:1415): screens.js draws its parts, or the plain line outside the onboarding.
// A screen beside the family's sidebar leaves the logo to it (`wordmark` false).
import type { Say } from "../../hooks.ts";

export function ScreenHead({ t, back = false, progress = "plain", wordmark = true }: { t: Say; back?: boolean; progress?: "plain" | "steps"; wordmark?: boolean }) {
  return (
    <header className="screen-head">
      <div className="head-row">
        {wordmark && <p className="wordmark"><img src="aule-logo.svg" alt="Aule" width="81" height="40" /></p>}
        {back && (
          <button type="button" className="link back" data-back="">
            <span aria-hidden="true">←</span>{" "}<span data-i18n="common.back">{t("common.back")}</span>
          </button>
        )}
      </div>
      {progress === "plain"
        ? <ol className="progress plain" aria-hidden="true"></ol>
        : <ol className="progress" aria-label={t("progress.label")} data-i18n-attr="aria-label:progress.label"></ol>}
    </header>
  );
}
