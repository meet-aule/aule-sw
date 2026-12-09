import styles from "../../Playground.module.css";
import { useRef } from "preact/hooks";

type Props = { latest?(): void; send?(text: string): boolean };

export function Conversation({ latest, send }: Props) {
  const field = useRef<HTMLInputElement>(null);
  return (
    <section className="session-chat" aria-labelledby="chat-title">
      <header className={styles.chatHeading}>
        <h3 id="chat-title">Conversación</h3>
        <button type="button" className="chat-latest" id="chat-latest" hidden onClick={latest}>Ir al último mensaje</button>
      </header>
      <div className={styles.chatHistory}>
        <ol id="transcript" aria-label="Conversación" aria-live="polite" tabIndex={0}></ol>
        <p className="chat-empty" id="chat-empty">Aún no hay mensajes.</p>
      </div>
      <form id="type" className="type" autoComplete="off" onSubmit={event => {
        event.preventDefault();
        const input = field.current;
        const text = input?.value.trim();
        if (input && text && send?.(text)) input.value = "";
      }}>
        <input id="typed" ref={field} type="text" maxLength={500} aria-label="Mensaje para Aule" placeholder="Escríbele a Aule…" enterKeyHint="send" />
        <button type="submit" className="compact" id="type-send">Enviar</button>
      </form>
    </section>
  );
}
