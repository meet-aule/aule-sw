# Curriculum

Skill catalog format and checks for the platform's learner model. The authored
catalogs live under `packages/pe-mathematics/catalogs` in
[aule-content](https://github.com/meet-aule/aule-content).

```text
math-primaria.json             mathematics for Peruvian primary school (188 skills: 181 in grades 1 to 6, 7 that the official program puts in secondary)
math-secundaria-algebra.json   algebra for the first four years of secondary school (17 skills)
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

Skills per grade in `math-primaria.json`: P1 30, P2 23, P3 28, P4 36, P5 33, P6 31, and S1 6, S2 1.

## Load it

Set `AULE_CONTENT_DIR` to the installed package directory. On startup
`aule-platform serve` imports the catalogs from that package, adding new skills
and updating existing ones by ID. To load a catalog by hand with the platform
running (see [Platform](../apps/platform/README.md)):

```sh
curl -X PUT "$AULE_PLATFORM_URL/v1/skills" \
  -H "Authorization: Bearer $AULE_ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  --data @"$AULE_CONTENT_DIR/catalogs/math-primaria.json"
```

The request inserts new skills and updates existing ones by id (at most 2000 per request). It does not delete: a skill removed from the file stays in the database.

When the package's manifest names `minedu.path` (`sources/minedu-primaria.json`), the
platform also reads, for each primary skill, what MINEDU's teacher guides say of its
likely doubts and how to explain them. The tutor gets that text under each skill of
its plan ([PROMPTS.md](../apps/agent/PROMPTS.md), block 3). A package without the
file loads as before; one that names a missing file, or explains an unknown skill,
does not load.

When the manifest names `metodos.path` (`methods/metodos.json`) and its `subject`, the
platform also reads how each school method teaches the package's skills: a guide for a
skill, or for a whole strand, of a method that may build on another. A guardian chooses
their child's method from that list, and the tutor gets the guide under each skill of
its plan; what a method has no guide for is counted. See
[The school's method](../apps/platform/README.md#the-schools-method). A package without
the file loads as before; one whose guides name a skill or a strand the catalogs do not
have does not load.

## Check

```sh
AULE_CONTENT_DIR=/absolute/path/to/packages/pe-mathematics pnpm --filter @aule/curriculum test
```

The tests check the catalog shape, IDs and field lengths, coverage per grade and
the prerequisite graph. Run `bash scripts/prepare-test-content.sh` to use the
public test snapshot with `AULE_CONTENT_DIR` unset.
