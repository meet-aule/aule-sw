// The board gallery's cases (gallery.ts): invented drawings of every kind, the
// ordinary ones and the ones that strain a layout. Add a kind's cases in its own
// block when the kind is added; each case is `{ kind, name, visual }`, with
// `language` ("en") when the case is about how English writes it. All of it is
// synthetic.
import type { Visual } from '../../web/src/board-types.ts';
import { readFileSync } from 'node:fs';
import { MAPS } from '../../test/support/maps.ts';
import { setMaps } from '../../web/src/visuals/maps.ts';

setMaps(MAPS);

const C = <K extends Visual['kind']>(kind: K, name: string, visual: Omit<Visual<K>, 'kind'>, language?: string) =>
  ({ kind, name, visual: { kind, ...visual } as Visual<K>, language });
const example = (name: string): Visual<'contour'> => JSON.parse(readFileSync(new URL(`../../../../contracts/visuals/examples/${name}.json`, import.meta.url), 'utf8'));

export const CASES = [
  // fraction_bars
  C('fraction_bars', 'equivalentes', { title: '¿Cuál es mayor?', fractions: [{ numerator: 1, denominator: 2 }, { numerator: 2, denominator: 4, label: '2/4' }, { numerator: 4, denominator: 8, label: '4/8' }] }),
  C('fraction_bars', 'impropia', { title: 'Siete cuartos', fractions: [{ numerator: 7, denominator: 4, label: '7/4' }] }),
  C('fraction_bars', 'doceavos', { fractions: [{ numerator: 11, denominator: 12, label: '11/12' }, { numerator: 5, denominator: 6, label: '5/6' }, { numerator: 2, denominator: 3, label: '2/3' }, { numerator: 3, denominator: 4, label: '3/4' }] }),

  // fraction_circle
  C('fraction_circle', 'simple', { title: '¿Qué fracción está sombreada?', fractions: [{ numerator: 3, denominator: 8, labelled: false }] }),
  C('fraction_circle', 'comparar', { title: 'Compara', fractions: [{ numerator: 1, denominator: 3, label: '1/3' }, { numerator: 2, denominator: 6, label: '2/6' }] }),
  C('fraction_circle', 'impropia', { fractions: [{ numerator: 5, denominator: 4, labelled: false }] }),

  // number_line
  C('number_line', 'saltos', { from: 0, to: 20, step: 2, marks: [8], jumps: [{ from: 8, to: 14, label: '+6' }] }),
  C('number_line', 'cuartos', { title: '¿Dónde está 3/4?', from: 0, to: 1, step: 0.25, marks: [0.75] }),
  C('number_line', 'larga', { from: 0, to: 1001, step: 1, marks: [500] }),
  C('number_line', 'negativos', { from: -5, to: 5, step: 1, marks: [-3, 2], jumps: [{ from: -3, to: 2, label: '+5' }] }),
  C('number_line', 'miles', { from: 0, to: 100000, step: 10000, marks: [70000] }),
  C('number_line', 'miles-en', { from: 0, to: 100000, step: 10000, marks: [70000] }, 'en'),
  C('number_line', 'impropias', { title: '¿Dónde está 5/4?', from: 0, to: 2, step: 0.25, labelStyle: 'improper', marks: [1.25] }),
  C('number_line', 'mixtas', { from: 0, to: 3, step: 0.5, labelStyle: 'mixed', jumps: [{ from: 0.5, to: 2, label: '+1 1/2' }] }),
  C('number_line', 'sin-simplificar', { from: 0, to: 1, step: 0.125, labelStyle: 'non-reduced', marks: [0.375] }),
  C('number_line', 'tercios-negativos', { from: -1, to: 1, step: 1 / 3, labelStyle: 'mixed' }),

  // clock
  C('clock', 'y-media', { title: '¿Qué hora es?', hour: 3, minute: 30, focusHand: 'minute' }),
  C('clock', 'menos-cuarto', { title: '¿Qué hora es?', hour: 7, minute: 45, focusHand: 'hour' }),
  C('clock', 'casi-doce', { hour: 11, minute: 55 }),

  // column_operation
  C('column_operation', 'resta-decimal', { operator: '-', operands: ['60.4', '18.7'], worked: 1 }),
  C('column_operation', 'suma-llevando', { operator: '+', operands: ['487', '356'], worked: 3 }),
  C('column_operation', 'resta-ceros', { operator: '-', operands: ['1000', '1'], worked: 2 }),

  // long_division
  C('long_division', 'inicio', { dividend: 763, divisor: 6, worked: 0 }),
  C('long_division', 'completa', { dividend: 763, divisor: 6, worked: 3 }),
  C('long_division', 'cuatro-cifras', { dividend: 9999, divisor: 7, worked: 4 }),

  // bar_model
  C('bar_model', 'parte-todo', { model: 'part_whole', bars: [{ label: '4', value: 4 }, { label: '7', value: 7 }], relationLabel: '?' }),
  C('bar_model', 'comparar', { model: 'comparison', bars: [{ label: 'Ana: 12', value: 12 }, { label: 'Luis: 5', value: 5 }], relationLabel: '¿cuántos más?' }),
  C('bar_model', 'cuatro-partes', { model: 'part_whole', bars: [{ label: 'lunes: 120', value: 120 }, { label: 'martes: 80', value: 80 }, { label: 'miércoles', value: 60 }, { label: '?', value: 90 }], relationLabel: 'total: 350' }),

  // counters
  C('counters', 'dos-grupos', { title: '¿Cuántas cometas hay en total?', icon: '🪁', groups: [{ count: 5, fill: 'solid', label: 'marcadas' }, { count: 1, fill: 'open', label: 'sin marcar' }] }),
  C('counters', 'seis-grupos', { title: '6 grupos de 4', groups: Array.from({ length: 6 }, () => ({ count: 4, fill: 'solid' })) }),
  C('counters', 'treinta', { title: '¿Cuántos hay?', groups: [{ count: 30, fill: 'solid' }] }),
  C('counters', 'etiquetas-largas', { groups: [{ count: 12, fill: 'solid', label: 'manzanas rojas' }, { count: 7, fill: 'open', label: 'manzanas verdes' }, { count: 3, label: 'peras' }] }),

  // dot_array
  C('dot_array', 'tres-por-cuatro', { title: '3 filas de 4', rows: 3, columns: 4 }),
  C('dot_array', 'doce-por-doce', { title: '12 × 12', rows: 12, columns: 12 }),

  // table
  C('table', 'precios', { headers: ['Balones', 'Precio (S/)'], cells: [['1', '12'], ['2', '24'], ['3', '?']] }),
  C('table', 'llena', { headers: ['Producto', 'Cantidad', 'Precio', 'Descuento', 'Total'], cells: Array.from({ length: 6 }, (_, i) => [`Cuaderno ${i + 1}`, `${i + 2}`, 'S/ 12,50', '10 %', 'S/ 22,50']) }),
  C('table', 'poblacion', { title: 'Habitantes', headers: ['Distrito', 'Personas'], cells: [['Norte', '125000'], ['Sur', '98500'], ['Centro', '1250']] }),

  // bar_chart
  C('bar_chart', 'goles', { title: 'Goles por partido', bars: [{ label: 'Lun', value: 2 }, { label: 'Mié', value: 5 }, { label: 'Vie', value: 3 }] }),
  C('bar_chart', 'ocho-barras', { title: 'Ventas de la semana', bars: ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo', 'Feriado'].map((label, i) => ({ label, value: [1250, 980, 15000, 4300, 2210, 120000, 75, 9999][i] })) }),
  C('bar_chart', 'ocho-barras-en', { title: 'Sales this week', bars: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday', 'Holiday'].map((label, i) => ({ label, value: [1250, 980, 15000, 4300, 2210, 120000, 75, 9999][i] })) }, 'en'),
  C('bar_chart', 'dos-series', { title: 'Libros leídos', series: ['Niñas', 'Niños'], bars: [{ label: 'Abril', values: [12, 9] }, { label: 'Mayo', values: [7, 10] }, { label: 'Junio', values: [14, 14] }] }),
  C('bar_chart', 'dos-series-cinco-grupos', { title: 'Kilos de fruta vendidos', series: ['Semana pasada', 'Esta semana'], bars: ['Plátano de seda', 'Manzana', 'Mandarina', 'Uva', 'Papaya'].map((label, i) => ({ label, values: [[1250, 980], [640, 1100], [875, 875], [310, 420], [1500, 1325]][i] as [number, number] })) }),

  // rectangle
  C('rectangle', 'perimetro', { title: '¿Cuál es el perímetro?', width: 8, height: 3, unit: 'cm' }),
  C('rectangle', 'alargado', { width: 1000, height: 1, unit: 'm' }),
  C('rectangle', 'alto', { width: 2, height: 90, unit: 'cm' }),

  // perimeter
  C('perimeter', 'cambio', { startWidth: 6, startHeight: 4, width: 8, height: 2, unit: 'm' }),

  // polygon
  C('polygon', 'hexagono', { title: '¿Cuál es el perímetro del hexágono?', regular: 6, side: 4, unit: 'cm' }),
  C('polygon', 'triangulo', { title: 'Triángulo', sides: [5, 4, 3], unit: 'cm' }),
  C('polygon', 'forma-l', { points: [[0, 0], [8, 0], [8, 3], [3, 3], [3, 6], [0, 6]], unit: 'm', labels: ['8 m', '3 m', '5 m', '3 m', '3 m', '6 m'] }),

  // exercise
  C('exercise', 'opciones', { title: 'Inténtalo', lines: ['3/4 + 1/4 = ?'], options: ['1', '1/2', '3/8'] }),
  C('exercise', 'problema', { title: 'Problema', lines: ['Ana tiene 12 caramelos y regala 1/3.', '¿Cuántos caramelos regaló?', '¿Cuántos le quedan?'], options: ['4 y 8', '3 y 9', '6 y 6', '8 y 4'] }),
  C('exercise', 'sin-opciones', { lines: ['Si 2/5 de la clase son 10 niños,', '¿cuántos niños hay en toda la clase?'] }),

  // code
  C('code', 'python', { lines: ['total = 0', 'for n in range(1, 6):', '\ttotal = total + n', 'if total > 0:', '    print(total / 2)'] }),

  // map
  C('map', 'ruta', { title: 'Un viaje de prueba', map: 'south_america', places: ['Isla Once', 'Villa Cinco', 'Cabo Cuatro', 'Puerto Uno'], route: true }),
  C('map', 'juntos', { map: 'peru', places: ['Puerto Uno', 'Puerto Dos', 'Bahía Tres', 'Cabo Cuatro', 'Villa Cinco', 'Monte Seis', 'Lago Siete', 'Punta Diez'] }),
  C('map', 'departamentos', { title: 'Las regiones', map: 'peru', divided: true }),
  C('map', 'cual-es-cual', { title: '¿Cuál es cuál?', map: 'peru', divisions: ['Región Sur', 'Región Norte'], hideNames: true }),
  C('map', 'provincias', { map: 'peru', area: 'Región Norte' }),
  C('map', 'relieve', { title: 'Alturas y ríos', map: 'peru', relief: true }),
  C('map', 'rios', { map: 'peru', relief: true, rivers: ['Río Largo', 'Río Corto'] }),
  C('map', 'mundo', { title: 'Tres ciudades', map: 'world', places: ['Ciudad Trece', 'Torre Catorce', 'Molino Quince'] }, 'en'),

  // contour
  C('contour', 'voz', example('contour')),

  // diagram
  C('diagram', 'flechas', { items: [
    { part: 'd1', shape: 'text', points: [[20, 20]], label: '3/4 de la torta' },
    { part: 'd2', shape: 'arrow', points: [[30, 35], [60, 70]] },
    { part: 'd3', shape: 'box', points: [[55, 65], [90, 95]] },
    { part: 'd4', shape: 'text', points: [[72, 85]], label: 'el resto' },
  ] }),
];
