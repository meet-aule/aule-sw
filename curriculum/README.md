# Curriculum

Skill catalogs for the platform's learner model: what a child can be taught, in units small enough to practise in one voice session and to be judged right or wrong on, and which skills must be mastered before another is offered.

```text
math-primaria.json             mathematics for Peruvian primary school (188 skills: 181 in grades 1 to 6, 7 that the official program puts in secondary)
math-secundaria-algebra.json   algebra for the first three years of secondary school (17 skills)
test/                checks every *.json catalog in this folder
```

Design notes, measurements and history that are not needed to build, run, test or configure this are in [aule-docs](https://github.com/meet-aule/aule-docs/blob/main/curriculum/README.md), including how both catalogs were checked against MINEDU's programs. No teacher has reviewed either catalog.

## Secondary algebra

`math-secundaria-algebra.json` covers the strand of *Resuelve problemas de regularidad, equivalencia y cambio* in the first four years of secundaria: algebraic language, like terms and first-degree equations (S1), equations with fractions, polynomial products and common factors (S2), notable products, the difference of squares and systems of two equations (S3), and trinomials and quadratic equations (S4). Its first skills build on primary ones (`ecuaciones.dos-pasos`, `patrones.expresar-regla-con-letras`). It was checked as the [status in aule-docs](https://github.com/meet-aule/aule-docs/blob/main/curriculum/README.md#status-checked-against-minedus-programs-not-reviewed-by-a-teacher) says; see the [doubts](https://github.com/meet-aule/aule-docs/blob/main/curriculum/README.md#doubts-that-remain) about quadratics, notable products and factoring. Every example in it is one the platform can check exactly (see `apps/platform/src/algebra.rs`). Inequalities and functions are left out: their answers are not a number or a polynomial.

## Shape of a skill

```json
{
  "id": "fracciones.sumar-igual-denominador",
  "subject": "math",
  "name": "Sumar fracciones de igual denominador",
  "grade": "P4",
  "description": "Suma fracciones con el mismo denominador … Ejemplo: «¿Cuánto es dos octavos más tres octavos?» (cinco octavos).",
  "prerequisites": ["fracciones.comparar-igual-denominador"]
}
```

- **`grade`**: `P1` to `P6`, grades 1 to 6 of primaria; `S1` to `S5`, years 1 to 5 of secundaria. A child with no history is offered skills without prerequisites, their own grade first.
- **`name`** (at most 160 characters) and **`description`** (at most 600) are in Spanish as used in Peru and are read by the model that plans sessions; the name may also be shown to parents. The description says what the child can do and gives an exercise that works out loud, with the expected answer in parentheses. No skill needs the tutor to show a figure or the child to draw one; the child may work in a notebook and hold it up to the camera.
- **`prerequisites`**: ids that must be mastered before this skill is offered as new. They never point to a later grade and form no cycles. Only P1 (and one P3 skill, `capacidad.comparar-recipientes`) can be started with no history, so a child who starts in a later grade is first offered those until evidence of earlier skills is recorded.

### Ids

`<strand>.<skill>`, lowercase Spanish without accents or `ñ`, words joined with hyphens: `numeros.contar-hasta-20`, `geometria.perimetro-rectangulo`. An id is the key a child's history is stored under, so **do not rename an id once children have practised it**; add a new skill instead.

The strand says which of the four competencies the skill was written under:

| Competency | Strands | Skills |
| --- | --- | --- |
| Resuelve problemas de cantidad | `numeros`, `suma-resta`, `multiplicacion`, `division`, `operaciones`, `fracciones`, `decimales`, `porcentajes`, `dinero`, `tiempo`, `masa` | 104 |
| Resuelve problemas de regularidad, equivalencia y cambio | `patrones`, `igualdades`, `cambio`, `ecuaciones`, `proporcionalidad` | 22 |
| Resuelve problemas de forma, movimiento y localización | `geometria`, `ubicacion`, `longitud`, `capacidad` | 41 |
| Resuelve problemas de gestión de datos e incertidumbre | `datos`, `azar` | 21 |

Skills per grade in `math-primaria.json`: P1 29, P2 24, P3 29, P4 37, P5 31, P6 31, and S1 6, S2 1. In `math-secundaria-algebra.json`: S1 6, S2 5, S3 6.

## Load it

The platform's image carries every catalog in this folder and `aule-platform serve` loads them when it starts, so a deploy is enough: new skills are added and changed ones updated. To load one by hand, from the repository root, with the platform running (see `apps/platform/README.md`):

```sh
curl -X PUT "$AULE_PLATFORM_URL/v1/skills" \
  -H "Authorization: Bearer $AULE_ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  --data @curriculum/math-primaria.json
```

The request inserts new skills and updates existing ones by id (at most 2000 per request). It does not delete: a skill removed from the file stays in the database.

## Check

```sh
pnpm --filter @aule/curriculum test
```

The tests check, for every `*.json` catalog here: the `{"skills": [...]}` shape; unique ids matching the platform's slug rule; required fields and length limits; `subject` is `math` and `grade` is `P1`..`P6` or `S1`..`S5`; every prerequisite exists in some catalog here, is not the skill itself and is not from a later grade; the graph has no cycles; a primary catalog has at least 15 skills in every grade and P1 at least 5 with no prerequisites, and any other catalog at least 4 in each grade it uses.
