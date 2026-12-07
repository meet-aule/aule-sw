// Regression tests for fix pull requests on the skill catalogs, read as the
// platform reads them.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.env.AULE_CONTENT_DIR
  ? pathToFileURL(resolve(process.env.AULE_CONTENT_DIR, 'catalogs') + sep)
  : new URL('../../.test-content/catalogs/', import.meta.url);
const grades = new Map(
  readdirSync(root)
    .filter((file) => file.endsWith('.json') && file !== 'package.json')
    .flatMap((file) => JSON.parse(readFileSync(new URL(file, root), 'utf8')).skills)
    .map((skill) => [skill.id, skill.grade]),
);

// Regression: #149, grades checked against MINEDU's programas curriculares
test("skills sit in the grade MINEDU's programs put them in, not where the first draft did", () => {
  const placed = {
    'numeros.contar-hasta-100': 'P2',
    'datos.leer-pictograma': 'P1',
    'datos.leer-grafico-de-barras-simple': 'P1',
    'ubicacion.cuadricula-filas-y-columnas': 'P2',
    'multiplicacion.sumas-repetidas': 'P3',
    'longitud.metro-y-centimetro': 'P3',
    'capacidad.comparar-recipientes': 'P3',
    'datos.grafico-de-barras-con-escala': 'P3',
    'tiempo.leer-horas-en-punto-y-media': 'P4',
    'fracciones.mitad-tercio-cuarto': 'P4',
    'fracciones.fraccion-de-una-cantidad': 'P5',
    'numeros.multiplos-y-divisores': 'P6',
    'geometria.area-triangulo': 'P6',
    // Topics the primary program does not reach go to the first secondary year that names them.
    'numeros.millones': 'S1',
    'fracciones.dividir': 'S1',
    'porcentajes.descuentos-y-aumentos': 'S1',
    'geometria.prismas-y-piramides': 'S2',
    'algebra.ecuaciones-con-fracciones': 'S2',
    'algebra.sistemas-2x2': 'S3',
  };
  for (const [id, grade] of Object.entries(placed)) {
    assert.equal(grades.get(id), grade, id);
  }
});
