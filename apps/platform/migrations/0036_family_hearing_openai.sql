-- Written by hand: OpenAI becomes one of the speech recognition providers the
-- team can choose for a family (contracts/speech/hearings.json,
-- `family_choices`). The entity (src/entity/family.rs) does not change; the
-- check is replaced with one that also lets it in. Every family keeps its
-- choice.
ALTER TABLE "families" DROP CONSTRAINT "families_hearing_check";
ALTER TABLE "families" ADD CONSTRAINT "families_hearing_check" CHECK ("hearing" IN ('deepgram', 'assemblyai', 'openai'));
