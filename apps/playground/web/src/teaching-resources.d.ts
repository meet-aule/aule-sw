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

export function teachingResource(resources: readonly TeachingSource[], id: unknown, language: string): TeachingResource | null;
export function listTeachingResources(resources: readonly TeachingSource[], language: string): Pick<TeachingResource, "id" | "title">[];
