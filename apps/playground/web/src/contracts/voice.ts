// Literal paths let the server fingerprint the files in the browser bundle.
// The recorded text is independent of the translations so a change needs a new take.
export const CLIPS = {
  thanks: {
    words: "voice.thanks",
    es: { file: "voice/es/thanks.mp3", text: "¡Gracias! Con esto preparo sus clases." },
    en: { file: "voice/en/thanks.mp3", text: "Thank you! This helps me plan their lessons." },
    fr: { file: "voice/fr/thanks.mp3", text: "Merci ! Cela m'aide à préparer ses cours." },
  },
} as const;

export type Clip = keyof typeof CLIPS;
