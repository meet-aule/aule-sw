// Spanish fourth-grade classroom scenarios. Reply checks are narrow regression
// signals for the final turn, not a general measure of teaching quality.
import type { BoardCase } from './cases.ts';

export const personalSocial: BoardCase[] = [
  { id: 'playground-agreement', turns: [
    { prompt: 'Estoy en cuarto de primaria. En Personal Social, dos compañeros quieren usar la única pelota en el recreo. Pon en la pizarra estas dos opciones para que pueda tocarlas: «Jugar por turnos» y «Decide quien grita más». Déjame elegir.',
      labels: ['Jugar por turnos', 'Decide quien grita más'] },
    { tap: 'Decide quien grita más' },
    { prompt: 'Entonces propongo escuchar a ambos y acordar turnos de cinco minutos. ¿Por qué sería más justo?', followUp: 'fairness' },
  ] },
  { id: 'class-assembly', turns: [
    { prompt: 'En Personal Social estamos organizando una asamblea de aula. Muestra en la pizarra los tres pasos «Proponer», «Escuchar» y «Votar» para que pueda ordenarlos.',
      labels: ['Proponer', 'Escuchar', 'Votar'] },
    { prompt: 'Ya votamos. Los que perdieron dicen que nadie escuchó sus razones. ¿Qué podemos hacer para que también participen?', followUp: 'repair' },
  ] },
];

export function plain(text: string) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export function followsUp(kind: 'fairness' | 'repair', text: string) {
  const answer = plain(text);
  if (kind === 'fairness') {
    return /\b(ambos|los dos|cada (uno|quien)|todos|nadie)\b/.test(answer)
      && /\b(oportunidad|oportunidades|mismo tiempo|pueden jugar|puede jugar|toca jugar|queda fuera|queda sin jugar)\b/.test(answer);
  }
  if (kind === 'repair') {
    return /\b(otra ronda|nueva ronda|abrir (?:un |el )?espacio|darles la palabra|dar la palabra|invitarlos a hablar|volver a (?:escuchar|votar)|votar de nuevo|revisar (?:el|la) (?:acuerdo|decision|votacion))\b/.test(answer);
  }
  throw Error('Unknown follow-up check');
}
