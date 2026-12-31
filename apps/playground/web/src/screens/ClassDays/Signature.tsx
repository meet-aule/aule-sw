import { boundsOf, pathOf, type Signature as Signed } from "../../signature.ts";

/** A student's signature as they left it: their lines, or their name in the page's handwriting. */
export function Signature({ of: signature, name }: { of: Signed; name: string }) {
  if ("typed" in signature) return <span className="signature" aria-hidden="true">{name}</span>;
  if (!signature.strokes.length) return null;
  return (
    <svg className="signature" viewBox={boundsOf(signature.strokes)} aria-hidden="true" focusable="false">
      <path d={pathOf(signature.strokes)} />
    </svg>
  );
}
