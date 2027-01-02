// Literal paths let the server fingerprint the files in the browser bundle.
// The recorded text is independent of the translations so a change needs a new take.
export const CLIPS = {
  about: {
    words: "voice.about",
    es: { file: "voice/es/about.mp3", text: "Cuéntame, ¿cómo es? ¿Qué le entusiasma y qué le cuesta?" },
    en: { file: "voice/en/about.mp3", text: "Tell me, what are they like? What excites them, and what do they find hard?" },
    fr: { file: "voice/fr/about.mp3", text: "Racontez-moi : comment est votre enfant ? Qu'est-ce qui l'enthousiasme, et qu'est-ce qui lui est difficile ?" },
  },
  hopes: {
    words: "voice.hopes",
    es: { file: "voice/es/hopes.mp3", text: "¿Qué te gustaría que pase con Aule? No hay respuesta correcta." },
    en: { file: "voice/en/hopes.mp3", text: "What would you like to happen with Aule? There is no right answer." },
    fr: { file: "voice/fr/hopes.mp3", text: "Qu'aimeriez-vous qu'il se passe avec Aule ? Il n'y a pas de bonne réponse." },
  },
  care: {
    words: "voice.care",
    es: { file: "voice/es/care.mp3", text: "¿Hay algo que deba cuidar cuando conversemos? Evitaré el tema, y no diré que me lo contaste." },
    en: { file: "voice/en/care.mp3", text: "Is there anything I should be careful with when we talk? I'll steer clear of it, and I won't say you told me." },
    fr: { file: "voice/fr/care.mp3", text: "Y a-t-il un sujet auquel je dois faire attention ? Je l'éviterai, et je ne dirai pas que vous m'en avez parlé." },
  },
  thanks: {
    words: "voice.thanks",
    es: { file: "voice/es/thanks.mp3", text: "¡Gracias! Con esto preparo sus clases." },
    en: { file: "voice/en/thanks.mp3", text: "Thank you! This helps me plan their lessons." },
    fr: { file: "voice/fr/thanks.mp3", text: "Merci ! Cela m'aide à préparer ses cours." },
  },
} as const;

export type Clip = keyof typeof CLIPS;

// What the page says in a session when the tutor is not heard (reply-watch.ts), in the languages
// of a session. Its words are on the screen too: in the conversation, and on Aule's card.
export const SESSION_CLIPS = {
  again: {
    es: { file: "voice/es/again.mp3", text: "Se me cortó la voz. ¿Me lo repites?" },
    en: { file: "voice/en/again.mp3", text: "I lost my voice for a second. Can you say that again?" },
  },
  silent: {
    es: { file: "voice/es/silent.mp3", text: "No logro responderte, y no es tu culpa. Toca el botón para intentar otra vez." },
    en: { file: "voice/en/silent.mp3", text: "I can't answer you, and it's not your fault. Tap the button to try again." },
  },
} as const;

export type SessionClip = keyof typeof SESSION_CLIPS;
