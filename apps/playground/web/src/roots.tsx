// The screens Preact draws, by the data-screen of the section index.html has for
// each: hydrate.tsx draws them there in the browser, and prerender.tsx writes
// their markup into the page as the build writes it. Their ids are in
// preact-roots.ts, which the page's other scripts read.
import type { ComponentType } from "preact";

import { ActivityChoices } from "./screens/ActivityChoices/ActivityChoices.tsx";
import { ActivityDetails } from "./screens/ActivityDetails/ActivityDetails.tsx";
import { CheckMail } from "./screens/CheckMail/CheckMail.tsx";
import { ChildName } from "./screens/ChildName/ChildName.tsx";
import { ClassDays } from "./screens/ClassDays/ClassDays.tsx";
import { Schedule } from "./screens/ClassDays/Schedule.tsx";
import { SignDays } from "./screens/ClassDays/SignDays.tsx";
import { Code } from "./screens/Code/Code.tsx";
import { Consent } from "./screens/Consent/Consent.tsx";
import { ConsentKeep } from "./screens/Consent/ConsentKeep.tsx";
import { Entry } from "./screens/Entry/Entry.tsx";
import { Exam } from "./screens/Exam/Exam.tsx";
import { ExamResult } from "./screens/Exam/ExamResult.tsx";
import { FamilyAccount } from "./screens/FamilyAccount/FamilyAccount.tsx";
import { FamilyBilling } from "./screens/FamilyBilling/FamilyBilling.tsx";
import { FamilyHome } from "./screens/FamilyHome/FamilyHome.tsx";
import { FamilySummaries } from "./screens/FamilySummaries/FamilySummaries.tsx";
import { Farewell } from "./screens/Farewell/Farewell.tsx";
import { FamilyAbout, FamilyCare, FamilyHopes } from "./screens/FamilyQuestions/FamilyQuestions.tsx";
import { StudentPlan } from "./screens/Exam/StudentPlan.tsx";
import { StudentEditor } from "./screens/StudentEditor/StudentEditor.tsx";
import { WriteUs } from "./screens/WriteUs/WriteUs.tsx";

export const ROOTS: Readonly<Record<string, ComponentType>> = {
  p01: Entry,
  p03: Code,
  p04: Consent,
  "p04-keep": ConsentKeep,
  "p10-name": ChildName,
  p14: CheckMail,
  p15: WriteUs,
  "family-about": FamilyAbout,
  "family-hopes": FamilyHopes,
  "family-care": FamilyCare,
  "home": FamilyHome,
  "billing": FamilyBilling,
  "account": FamilyAccount,
  "summaries": FamilySummaries,
  "exam": Exam,
  "exam-result": ExamResult,
  "plan": StudentPlan,
  "schedule": Schedule,
  "days": ClassDays,
  "days-sign": SignDays,
  "editor": StudentEditor,
  "a04": ActivityChoices,
  "a04-details": ActivityDetails,
  "session-end": Farewell,
};
