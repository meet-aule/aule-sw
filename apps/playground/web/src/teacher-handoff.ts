// The agent is the only participant allowed to advertise an invitation.
// A new page (or a rejoin) must never inherit a previous yes.
import type { Room } from "livekit-client";
import { words } from "./first-steps.ts";

export const TEACHER = "aule.teacher";
const NOTICE = /^(pending|active):([a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12})$/;

type Host = {
  element(id: string): HTMLElement;
  language(): string;
  eligible(): boolean;
  microphone(room: Room): Promise<() => void>;
  change(status: "teacher" | "returning" | "idle"): void;
  message(key: string): void;
};

type Invitation = {
  room: Room;
  agent: string;
  call: string;
  accepted: boolean;
  ending: boolean;
  release?: () => void;
};

function answer({ room, agent, call }: Invitation, action: "accept" | "leave") {
  return room.localParticipant.performRpc({
    destinationIdentity: agent,
    method: "teacher_handoff",
    payload: JSON.stringify({ action, call }),
    responseTimeout: 9000,
  });
}

export function setupHandoff(host: Host) {
  const $ = host.element;
  const modal = $("teacher-invite") as HTMLDialogElement;
  const accept = $("teacher-accept") as HTMLButtonElement;
  const leave = $("teacher-return") as HTMLButtonElement;
  let current: Invitation | undefined;
  let timer = 0;
  let active = false;

  function say(element: HTMLElement, key: string) {
    element.lang = host.language();
    element.textContent = words(key, element.lang);
  }

  function close() {
    clearTimeout(timer);
    if (modal.open) modal.close();
  }

  function reset() {
    const was = current;
    current = undefined;
    close();
    if (was && (active || was.accepted || was.ending)) {
      active = false;
      $("teacher-banner").hidden = true;
      host.change("idle");
    }
    was?.release?.();
  }

  function banner(ending: boolean) {
    close();
    say($("teacher-label"), ending ? "teacher_stopping" : "teacher_active");
    say(leave, "teacher_return");
    leave.disabled = ending;
    $("teacher-banner").hidden = false;
    host.change(ending ? "returning" : "teacher");
  }

  async function decline() {
    const offer = current;
    if (!offer || offer.ending) return;
    close();
    if (active || offer.accepted) {
      // Keep the mic closed until the agent acknowledges the return.
      offer.ending = true;
      active = false;
      banner(true);
    } else {
      current = undefined;
    }
    try {
      if (await answer(offer, "leave") !== "ok") throw new Error("leave");
      if (offer === current) reset();
    } catch {
      if (offer !== current) return;
      offer.ending = false;
      leave.disabled = false;
      host.message("teacher_retry");
    }
  }

  async function agree() {
    const offer = current;
    if (!offer || offer.ending || accept.disabled || offer.accepted) return;
    accept.disabled = true;
    $("teacher-error").textContent = "";
    say(accept, "teacher_joining");
    try {
      const release = await host.microphone(offer.room);
      // Permission can arrive after a decline, expiry, navigation or disconnect.
      if (offer !== current) return release();
      offer.release = release;
    } catch {
      if (offer === current) {
        say($("teacher-error"), "teacher_microphone");
        say(accept, "teacher_accept");
        accept.disabled = false;
      }
      return;
    }
    offer.accepted = true;
    try {
      if (await answer(offer, "accept") !== "ok") throw new Error("accept");
    } catch {
      if (offer !== current || active || offer.ending) return;
      host.message("teacher_failed");
      void decline();
    }
  }

  function update(room: Room, agent: string, value: string | undefined) {
    const match = value?.match(NOTICE);
    if (!match) {
      if (current) reset();
      return;
    }
    const call = match[2]!;
    if (room !== current?.room || agent !== current.agent || current.call !== call) {
      reset();
      current = { room, agent, call, accepted: false, ending: false };
      if (match[1] === "active") {
        current.accepted = true;
        void decline();
        return;
      }
      if (!host.eligible() || typeof modal.showModal !== "function") {
        void decline();
        return;
      }
      say($("teacher-question"), "teacher_question");
      say($("teacher-permission"), "teacher_permission");
      say($("teacher-delay"), "teacher_delay");
      say($("teacher-choice"), "teacher_choice");
      $("teacher-error").textContent = "";
      say($("teacher-decline"), "teacher_decline");
      say(accept, "teacher_accept");
      accept.disabled = false;
      modal.showModal();
      $("teacher-question").focus();
      timer = window.setTimeout(() => void decline(), 40_000);
    }
    if (match[1] === "active" && !active && !current.ending) {
      if (!current.accepted) {
        current.accepted = true;
        void decline();
        return;
      }
      active = true;
      banner(false);
      $("talk").focus();
    }
  }

  accept.addEventListener("click", () => void agree());
  $("teacher-decline").addEventListener("click", () => void decline());
  modal.addEventListener("cancel", event => {
    event.preventDefault();
    void decline();
  });
  leave.addEventListener("click", () => void decline());

  return {
    update, reset,
    get pending() { return modal.open === true; },
    get active() { return active; },
    get turn() { return active ? current?.call ?? "" : ""; },
    get changing() { return !!current?.accepted && !active; },
    disconnect() {
      if (current) {
        void answer(current, "leave").catch(() => {});
        reset();
      }
    },
  };
}
