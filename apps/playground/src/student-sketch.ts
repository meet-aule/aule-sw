// Match an existing, consented preference to a drawing. Never forward memory
// text, identifiers, transcripts or free-form labels to the family home.
import type { Student } from "../web/src/contracts/student.ts";

type Sketch = NonNullable<Student["sketch"]>;
const topics: Record<Sketch, RegExp> = {
  fútbol: /\b(futbol|soccer|football)\b/,
  vóley: /\b(voley|voleibol|volleyball)\b/,
  baile: /\b(baile|bailar|danza|ballet|dance|dancing)\b/,
  música: /\b(musica|cantar|guitarra|piano|canciones|music|singing|guitar|songs)\b/,
  dibujo: /\b(dibujar|dibujos?|pintar|pintura|drawing|painting)\b/,
  videojuegos: /\b(videojuegos?|video games?|gaming)\b/,
  animales: /\b(animales|gatos?|gatitos?|perros?|perritos?|animals|cats?|dogs?|puppies|kittens?)\b/,
  dinosaurios: /\b(dinosaurios?|dinos?|dinosaurs?|t[ -]?rex|tiranosaurios?)\b/,
  "el espacio": /\b(espacio|planetas?|astronomia|astronautas?|space|planets?|astronomy|astronauts?)\b/,
  cocina: /\b(cocina|cocinar|reposteria|cooking|baking)\b/,
  cuentos: /\b(cuentos?|libros?|leer|historias|stories|books?|reading)\b/,
  inventos: /\b(inventos?|inventar|robots?|robotica|inventions?|robotics)\b/,
};

export function rememberedSketch(memories: unknown): Sketch | undefined {
  if (!Array.isArray(memories)) return;
  // The platform returns the most recent observations first. A newer preference
  // that is unclear or negative should not revive an old drawing.
  const latest = memories.find(item => item?.kind === "preference" && item.related_to == null);
  if (typeof latest?.content !== "string") return;
  const words = latest.content.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (/\b(no|nunca|nada|odia|detesta|menos|sin|not|never|dislikes?|hates?|without|doesn['’]?t|don['’]?t)\b/.test(words)) return;
  return (Object.keys(topics) as Sketch[]).find(key => topics[key].test(words));
}
