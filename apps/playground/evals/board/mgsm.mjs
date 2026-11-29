import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { plain } from './personal-social.mjs';

// Every twelfth source row, starting at one. Each row has its own board
// quantities, topic stem and concept expected in a hint after a wrong answer.
const criteria = [
  [[16, 2], /huevo|pato/, /sobr|qued|rest|descuent/],
  [[90, 7, 3], /lim[oó]n|arbol/, /ganancia|costo|gast|ingreso/],
  [['19,5', 25], /libro|descuento/, /75|porcentaje|descuento/],
  [[2, 4, 5, 30], /yogur/, /oferta|grupo|paquete|multiplic/],
  [[4, 6], /alambre|pulgada/, /pulgada|misma unidad|convert/],
  [[25, 20], /naranja/, /madur|rest|porcentaje/],
  [[3, 4, 43, 23], /brownie|tarta/, /precio|multiplic|recaud/],
  [[22, 8], /partido/, /perdi|ganad|diferencia/],
  [[9], /hora|durmi/, /tercio|diferencia|rest/],
  [[15, 5, 110], /galleta/, /descart|retroced|invers|mitad|doble/],
  [[2, 30], /hoja|cuaderno/, /semana|mes/],
  [[2, 4, 6], /boleto|atracci/, /viaje|veces|atraccion/],
  [[3, 5, 2, 92], /cliente|limpieza/, /gast|costo|ingreso/],
  [[2, 200, 400, 100], /banana|simio/, /mensual|mes|suma/],
  [[2, 8], /dinero|ethel|jimmy/, /doble|duplic|multiplic/],
  [[80], /voto/, /cuarto|rest|perdedor/],
  [[10, 2, 50, 30], /arbol/, /porcentaje|muere|corta|planta/],
  [[22, 10, 6, 2, 9], /boligrafo/, /bolsa|multiplic/],
  [[2000, 10, 165, 12], /prestam|sald|pag/, /interes|deuda|pagado/],
  [[360, 4], /pieza|rompecabeza/, /minuto|ritmo|junta|hora/],
];

export function mgsmCases(path) {
  const bytes = readFileSync(path);
  if (createHash('sha256').update(bytes).digest('hex') !== '5bd27ebdf00140cec845c5298dc17715f5cd57d8edda6df1976db40bf3f0750a') {
    throw Error('Expected the pinned Spanish MGSM TSV');
  }
  const rows = bytes.toString('utf8').trimEnd().split('\n');
  return criteria.map(([quantities, topic, hint], i) => {
    const index = i * 12;
    const [question, reference] = rows[index].split('\t');
    // Row 145 exceeds the deployed input's 500 characters. Keep every quantity
    // and the weekly-profit question in a shorter Spanish paraphrase.
    const boardQuestion = index === 144
      ? 'Kim tendrá 3 clientes actuales y 5 nuevos. Cada uno necesita 2 botellas de lejía a $2 cada una y un paquete de paños a $5. Si en total cobra $92 por semana y solo tiene estos gastos, ¿qué ganancia semanal obtiene?'
      : question;
    const answer = Number(reference.replaceAll(',', ''));
    return {id: 'mgsm-es-' + String(index + 1).padStart(3, '0'), turns: [
      {prompt: boardQuestion + ' Organiza los datos de este problema en la pizarra para que pueda empezar.', quantities, topic},
      {prompt: 'Mi resultado final es ' + (answer + 1) + '. ¿Me das una pista concreta para revisar mi cálculo?', hint},
      {prompt: 'Ahora obtuve ' + answer + ' como resultado final. Compruébalo y empieza por «Correcto» o «Incorrecto».', verdict:true},
    ]};
  });
}

export function mgsmScore(turn, state) {
  const text = plain(state.answer);
  if (turn.quantities) {
    const board = plain(state.lines.map(line => line.text).join(' '));
    const numbers = [...board.matchAll(/\d+(?:[.,]\d+)?/g)].map(m => Number(m[0].replace(',', '.')));
    return {board:turn.topic.test(board) && turn.quantities.every(q => numbers.includes(Number(String(q).replace(',', '.'))))};
  }
  if (turn.hint) {
    return {followUp:turn.hint.test(text) && /[¿?]|\b(calcula|revisa|piensa|cuenta|convierte|prueba|suma|resta|multiplica|divide|compara)\b/.test(text)
      && !/^[\s¡]*(correcto|exacto|asi es)\b/.test(text)};
  }
  return {acceptedReference:/^[\s¡¿*]*correcto\b/.test(text)};
}
