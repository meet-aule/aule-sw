import type { ComponentType } from "preact";
import { ROOTS } from "../roots.tsx";
import { DeviceLobby } from "../screens/DeviceLobby/DeviceLobby.tsx";
import { LiveSession } from "../screens/LiveSession/LiveSession.tsx";

// The lobby and session retain their media elements and hydrate only interactive controls.
export const components: Readonly<Record<string, ComponentType>> = { ...ROOTS, a05: DeviceLobby, session: LiveSession };
