// Literal paths let the server fingerprint the files in the browser bundle.
// The recorded text is independent of the translations so a change needs a new take.
export const CLIPS = {
  likes: {
    words: "voice.likes",
    es: { file: "voice/es/likes.mp3", text: "¿Qué le gusta? Elige todo lo que quieras." },
    en: { file: "voice/en/likes.mp3", text: "What do they like? Pick as many as you want." },
    fr: { file: "voice/fr/likes.mp3", text: "Qu'est-ce qui lui plaît ? Choisissez tout ce que vous voulez." },
  },
  expect: {
    words: "voice.expect",
    es: { file: "voice/es/expect.mp3", text: "¿Qué esperas de Aule? Elige hasta dos." },
    en: { file: "voice/en/expect.mp3", text: "What do you want from Aule? Pick up to two." },
    fr: { file: "voice/fr/expect.mp3", text: "Qu'attendez-vous d'Aule ? Choisissez-en jusqu'à deux." },
  },
  tone: {
    words: "voice.tone",
    es: { file: "voice/es/tone.mp3", text: "Ya, ¿y cómo te gustaría que le hable?" },
    en: { file: "voice/en/tone.mp3", text: "And how would you like me to talk to them?" },
    fr: { file: "voice/fr/tone.mp3", text: "Et comment aimeriez-vous que je lui parle ?" },
  },
  thanks: {
    words: "voice.thanks",
    es: { file: "voice/es/thanks.mp3", text: "¡Gracias! Con esto preparo sus clases." },
    en: { file: "voice/en/thanks.mp3", text: "Thank you! This helps me plan their lessons." },
    fr: { file: "voice/fr/thanks.mp3", text: "Merci ! Cela m'aide à préparer ses cours." },
  },
} as const;

export type Clip = keyof typeof CLIPS;
