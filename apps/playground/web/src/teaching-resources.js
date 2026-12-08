//! SPDX-License-Identifier: Apache-2.0
// Original activities for an adult to use with a fifth grader. Only practiceTopic
// belongs in a tutor session. The worked examples and exit keys stay on this page.
import { languageNamed, SOURCE } from "./i18n.js";

/** The adult's picker, in teaching order. */
export function listTeachingResources(resources, language) {
  const locale = languageNamed(language) ?? SOURCE;
  return resources.map(({ id, [locale]: pack }) => ({ id, title: pack.title }));
}

/** Accept only a known activity. A missing or stale choice must not select a different lesson. */
export function teachingResource(resources, id, language) {
  const resource = resources.find((entry) => entry.id === id);
  if (!resource) return null;
  const { skillName, ...pack } = resource[languageNamed(language) ?? SOURCE];
  const practiceTopic = `${skillName}. ${pack.prompt}`;
  return { id, skillId: resource.skillId, ...pack, plan: [...pack.plan], rubric: [...pack.rubric], practiceTopic };
}
