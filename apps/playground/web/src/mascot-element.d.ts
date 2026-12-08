import type { HTMLAttributes } from "preact";
declare module "preact" {
  namespace JSX {
    interface IntrinsicElements {
      "wobnimo-mascot": HTMLAttributes<HTMLElement> & { character: string; state: string; floor: string };
    }
  }
}
