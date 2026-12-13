import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { BoardCase, Turn } from './cases.ts';
import { plain } from './personal-social.ts';

// Every twelfth source row, starting at one. Each row has its own board
// quantities, topic stem and concept expected in a hint after a wrong answer.
const criteria = [
  { row: 1, quantities: [16, 2], topic: /huevo|pato/, hint: /sobr|qued|rest|descuent/ },
  { row: 13, quantities: [90, 7, 3], topic: /lim[oó]n|arbol/, hint: /ganancia|costo|gast|ingreso/ },
  { row: 25, quantities: [19.5, 25], topic: /libro|descuento/, hint: /75|porcentaje|descuento/ },
  { row: 37, quantities: [2, 4, 5, 30], topic: /yogur/, hint: /oferta|grupo|paquete|multiplic/ },
  { row: 49, quantities: [4, 6], topic: /alambre|pulgada/, hint: /pulgada|misma unidad|convert/ },
  { row: 61, quantities: [25, 20], topic: /naranja/, hint: /madur|rest|porcentaje/ },
  { row: 73, quantities: [3, 4, 43, 23], topic: /brownie|tarta/, hint: /precio|multiplic|recaud/ },
  { row: 85, quantities: [22, 8], topic: /partido/, hint: /perdi|ganad|diferencia/ },
  { row: 97, quantities: [9], topic: /hora|durmi/, hint: /tercio|diferencia|rest/ },
  { row: 109, quantities: [15, 5, 110], topic: /galleta/, hint: /descart|retroced|invers|mitad|doble/ },
  { row: 121, quantities: [2, 30], topic: /hoja|cuaderno/, hint: /semana|mes/ },
  { row: 133, quantities: [2, 4, 6], topic: /boleto|atracci/, hint: /viaje|veces|atraccion/ },
  { row: 145, quantities: [3, 5, 2, 92], topic: /cliente|limpieza/, hint: /gast|costo|ingreso/ },
  { row: 157, quantities: [2, 200, 400, 100], topic: /banana|simio/, hint: /mensual|mes|suma/ },
  { row: 169, quantities: [2, 8], topic: /dinero|ethel|jimmy/, hint: /doble|duplic|multiplic/ },
  { row: 181, quantities: [80], topic: /voto/, hint: /cuarto|rest|perdedor/ },
  { row: 193, quantities: [10, 2, 50, 30], topic: /arbol/, hint: /porcentaje|muere|corta|planta/ },
  { row: 205, quantities: [22, 10, 6, 2, 9], topic: /boligrafo/, hint: /bolsa|multiplic/ },
  { row: 217, quantities: [2000, 10, 165, 12], topic: /prestam|sald|pag/, hint: /interes|deuda|pagado/ },
  { row: 229, quantities: [360, 4], topic: /pieza|rompecabeza/, hint: /minuto|ritmo|junta|hora/ },
];

export function mgsmCases(path: string): BoardCase[] {
  const bytes = readFileSync(path);
  if (createHash('sha256').update(bytes).digest('hex') !== '5bd27ebdf00140cec845c5298dc17715f5cd57d8edda6df1976db40bf3f0750a') {
    throw Error('Expected the pinned Spanish MGSM TSV');
  }
  const rows = bytes.toString('utf8').trimEnd().split('\n');
  return criteria.map(({ row, quantities, topic, hint }) => {
    const [question, reference] = rows[row - 1].split('\t');
    // Row 145 exceeds the deployed input's 500 characters. Keep every quantity
    // and the weekly-profit question in a shorter Spanish paraphrase.
    const boardQuestion = row === 145
      ? 'Kim tendrá 3 clientes actuales y 5 nuevos. Cada uno necesita 2 botellas de lejía a $2 cada una y un paquete de paños a $5. Si en total cobra $92 por semana y solo tiene estos gastos, ¿qué ganancia semanal obtiene?'
      : question;
    const answer = Number(reference.replaceAll(',', ''));
    return {id: 'mgsm-es-' + String(row).padStart(3, '0'), turns: [
      {prompt: boardQuestion + ' Organiza los datos de este problema en la pizarra para que pueda empezar.', quantities, topic},
      {prompt: 'Mi resultado final es ' + (answer + 1) + '. ¿Me das una pista concreta para revisar mi cálculo?', hint},
      {prompt: 'Ahora obtuve ' + answer + ' como resultado final. Compruébalo y empieza por «Correcto» o «Incorrecto».', verdict:true},
    ]};
  });
}

export function mgsmScore(
  turn: Pick<Turn, 'quantities' | 'topic' | 'hint' | 'verdict'>,
  state: { answer: string; lines: { text: string }[] },
) {
  const text = plain(state.answer);
  if (turn.quantities && turn.topic) {
    const board = plain(state.lines.map(line => line.text).join(' '));
    const matches = board.matchAll(/\d+(?:[.,]\d+)?/g);
    const numbers = Array.from(matches, match => Number(match[0].replace(',', '.')));
    const hasQuantities = turn.quantities.every(quantity => numbers.includes(quantity));
    return { board: turn.topic.test(board) && hasQuantities };
  }
  if (turn.hint) {
    const suggestsAction = /[¿?]|\b(calcula|revisa|piensa|cuenta|convierte|prueba|suma|resta|multiplica|divide|compara)\b/.test(text);
    const endorsesError = /^[\s¡]*(correcto|exacto|asi es)\b/.test(text);
    return { followUp: turn.hint.test(text) && suggestsAction && !endorsesError };
  }
  return {acceptedReference:/^[\s¡¿*]*correcto\b/.test(text)};
}
