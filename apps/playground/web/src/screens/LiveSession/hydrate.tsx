import { hydrate } from "preact";
import { Conversation } from "./Conversation.tsx";

export function mountConversation(host: HTMLElement, latest: () => void, send: (text: string) => Promise<boolean>) {
  hydrate(<Conversation latest={latest} send={send} />, host);
}
