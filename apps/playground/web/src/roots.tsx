// The screens Preact draws, by the data-screen of the section index.html has for
// each: hydrate.tsx draws them there in the browser, and prerender.tsx writes
// their markup into the page as the build writes it. Their ids are in
// preact-roots.ts, which the page's other scripts read.
import type { ComponentType } from "preact";

import { Code } from "./screens/Code/Code.tsx";
import { CheckMail } from "./screens/CheckMail/CheckMail.tsx";
import { ChildName } from "./screens/ChildName/ChildName.tsx";
import { Consent } from "./screens/Consent/Consent.tsx";
import { Entry } from "./screens/Entry/Entry.tsx";
import { WriteUs } from "./screens/WriteUs/WriteUs.tsx";

import { InterviewIntro } from "./screens/InterviewIntro/InterviewIntro.tsx";

import { InterviewGrade } from "./screens/InterviewGrade/InterviewGrade.tsx";

import { InterviewExpectation } from "./screens/InterviewExpectation/InterviewExpectation.tsx";

import { InterviewInterests } from "./screens/InterviewInterests/InterviewInterests.tsx";

import { FamilyHome } from "./screens/FamilyHome/FamilyHome.tsx";

import { FamilySummaries } from "./screens/FamilySummaries/FamilySummaries.tsx";

import { StudentEditor } from "./screens/StudentEditor/StudentEditor.tsx";

import { Handoff } from "./screens/Handoff/Handoff.tsx";

import { ActivityChoices } from "./screens/ActivityChoices/ActivityChoices.tsx";

import { ActivityDetails } from "./screens/ActivityDetails/ActivityDetails.tsx";

import { Farewell } from "./screens/Farewell/Farewell.tsx";

export const ROOTS: Readonly<Record<string, ComponentType>> = {
  p01: Entry,
  p03: Code,
  p04: Consent,
  "p10-name": ChildName,
  p14: CheckMail,
  p15: WriteUs,
  "p05": InterviewIntro,
  "p06-grade": InterviewGrade,
  "p06": InterviewExpectation,
  "p07": InterviewInterests,
  "home": FamilyHome,
  "summaries": FamilySummaries,
  "editor": StudentEditor,
  "a02": Handoff,
  "a04": ActivityChoices,
  "a04-details": ActivityDetails,
  "session-end": Farewell,
};
