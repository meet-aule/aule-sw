//! SPDX-License-Identifier: Apache-2.0
// Original activities for an adult to use with a fifth grader. Only practiceTopic
// belongs in a tutor session. The worked examples and exit keys stay on this page.
import { languageNamed, SOURCE } from "./i18n.ts";

export interface TeachingResource {
  id: string;
  skillId: string;
  title: string;
  goal: string;
  prompt: string;
  workedExample: string;
  plan: string[];
  rubric: string[];
  exitTicket: string;
  answerKey: string;
  practiceTopic: string;
}

type Guide = Omit<TeachingResource, "id" | "skillId" | "practiceTopic"> & { skillName: string };
export type TeachingSource = Pick<TeachingResource, "id" | "skillId"> & { es: Guide; en: Guide };

/** The adult's picker, in teaching order. */
export function listTeachingResources(resources: readonly TeachingSource[], language?: string) {
  const locale = languageNamed(language) ?? SOURCE;
  return resources.map(({ id, [locale]: pack }) => ({ id, title: pack.title }));
}

/** Accept only a known activity. A missing or stale choice must not select a different lesson. */
export function teachingResource(resources: readonly TeachingSource[], id: unknown, language?: string): TeachingResource | null {
  const resource = resources.find((entry) => entry.id === id);
  if (!resource) return null;
  const { skillName, ...pack } = resource[languageNamed(language) ?? SOURCE];
  const practiceTopic = `${skillName}. ${pack.prompt}`;
  return { id: resource.id, skillId: resource.skillId, ...pack, plan: [...pack.plan], rubric: [...pack.rubric], practiceTopic };
}
