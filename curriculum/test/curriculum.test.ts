// Every catalog in this directory must be loadable by PUT /v1/skills and form
// a prerequisite graph the learner model can walk: no dangling ids, no cycles,
// nothing that depends on a later grade. A catalog may build on another one
// in this directory (secondary algebra on primary arithmetic).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.env.AULE_CONTENT_DIR
  ? pathToFileURL(resolve(process.env.AULE_CONTENT_DIR, 'catalogs') + sep)
  : new URL('../../.test-content/catalogs/', import.meta.url);
const files = readdirSync(root).filter((file) => file.endsWith('.json') && file !== 'package.json');

// Same rule as is_slug in apps/platform/src/learning/mod.rs.
const SLUG = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const PRIMARY = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'];
const GRADES = [...PRIMARY, 'S1', 'S2', 'S3', 'S4', 'S5'];
const FIELDS = ['id', 'subject', 'name', 'grade', 'description', 'prerequisites'];
const MAX_NAME = 160;
const MAX_DESCRIPTION = 600;
const MAX_SKILLS_PER_REQUEST = 2000;

interface Skill {
  id: string;
  subject: string;
  name: string;
  grade: string;
  description: string;
  prerequisites: string[];
}

const load = (file: string): { skills: Skill[] } => JSON.parse(readFileSync(new URL(file, root), 'utf8'));

const everySkill = new Map(files.flatMap((file) => load(file).skills.map((skill) => [skill.id, skill] as const)));

test('there is at least one catalog', () => {
  assert.ok(files.length > 0);
});

for (const file of files) {
  test(`${file}: is a JSON object with a skills array that fits one request`, () => {
    const catalog = load(file);
    assert.deepEqual(Object.keys(catalog), ['skills']);
    assert.ok(Array.isArray(catalog.skills));
    assert.ok(catalog.skills.length > 0);
    assert.ok(catalog.skills.length <= MAX_SKILLS_PER_REQUEST);
  });

  test(`${file}: ids are unique slugs`, () => {
    const seen = new Set();
    for (const { id } of load(file).skills) {
      assert.equal(typeof id, 'string');
      assert.match(id, SLUG);
      assert.ok(!seen.has(id), `duplicate id ${id}`);
      seen.add(id);
    }
  });

  test(`${file}: every skill has the required fields within their limits`, () => {
    for (const skill of load(file).skills) {
      assert.deepEqual(Object.keys(skill).sort(), [...FIELDS].sort(), `${skill.id}: unexpected or missing fields`);
      assert.equal(skill.subject, 'math', `${skill.id}: subject`);
      assert.ok(GRADES.includes(skill.grade), `${skill.id}: grade ${skill.grade}`);
      for (const [field, max] of [['name', MAX_NAME], ['description', MAX_DESCRIPTION]] as const) {
        const value = skill[field];
        assert.equal(typeof value, 'string', `${skill.id}: ${field} must be a string`);
        assert.ok(value.trim().length > 0, `${skill.id}: ${field} is empty`);
        assert.equal(value, value.trim(), `${skill.id}: ${field} has surrounding whitespace`);
        assert.ok([...value].length <= max, `${skill.id}: ${field} is longer than ${max} characters`);
      }
      assert.ok(Array.isArray(skill.prerequisites), `${skill.id}: prerequisites must be an array`);
    }
  });

  test(`${file}: prerequisites exist, are not repeated and never come from a later grade`, () => {
    const { skills } = load(file);
    const byId = everySkill;
    for (const skill of skills) {
      assert.equal(new Set(skill.prerequisites).size, skill.prerequisites.length, `${skill.id}: repeated prerequisite`);
      for (const id of skill.prerequisites) {
        assert.notEqual(id, skill.id, `${skill.id} lists itself`);
        const prerequisite = byId.get(id);
        assert.ok(prerequisite, `${skill.id}: unknown prerequisite ${id}`);
        assert.ok(
          GRADES.indexOf(prerequisite.grade) <= GRADES.indexOf(skill.grade),
          `${skill.id} (${skill.grade}) depends on ${id} (${prerequisite.grade})`,
        );
      }
    }
  });

  test(`${file}: the prerequisite graph has no cycles`, () => {
    const { skills } = load(file);
    const byId = everySkill;
    const state = new Map<string, 'visiting' | 'done'>();
    const visit = (id: string, path: string[]) => {
      const skill = byId.get(id);
      if (state.get(id) === 'done' || !skill) return;
      assert.notEqual(state.get(id), 'visiting', `cycle: ${[...path, id].join(' -> ')}`);
      state.set(id, 'visiting');
      for (const next of skill.prerequisites) visit(next, [...path, id]);
      state.set(id, 'done');
    };
    for (const { id } of skills) visit(id, []);
  });

  test(`${file}: every grade has enough skills and primary has places to start`, () => {
    const { skills } = load(file);
    const used = new Set(skills.map((skill) => skill.grade));
    // A primary catalog covers all six grades; a catalog of one strand, the grades it names.
    const primary = PRIMARY.some((grade) => used.has(grade));
    for (const grade of primary ? PRIMARY : [...used]) {
      const count = skills.filter((skill) => skill.grade === grade).length;
      // A strand catalog only has to have something in each grade it names.
      const least = primary ? 15 : 1;
      assert.ok(count >= least, `${grade} has only ${count} skills`);
    }
    if (primary) {
      const entry = skills.filter((skill) => skill.grade === 'P1' && skill.prerequisites.length === 0);
      assert.ok(entry.length >= 5, `P1 has only ${entry.length} skills without prerequisites`);
    }
  });
}
