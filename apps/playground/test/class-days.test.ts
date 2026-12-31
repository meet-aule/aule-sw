// The days a student has class (FIGMA.md D95): the week on their card, the next class and the words for
// them, by a date passed in. Every plan here is invented.
import assert from "node:assert/strict";
import { test } from "node:test";

import { clock, hasClassDays, nextClass, nextInFamily, nextLine, promise, scheduleOf, seeYou, weekOf, weekWords } from "../web/src/class-days.ts";
import { inHours, type ClassPlan } from "../web/src/contracts/class-plan.ts";

const plan = (more: Partial<ClassPlan> = {}): ClassPlan => ({ days: [1, 3, 5], time: "17:00", studied: [], signedOn: null, ...more });
/** A moment of a day of the last week of 2026, whose Monday is the 28th. */
const on = (day: number, hour = 10, minute = 0) => new Date(2026, 11, day, hour, minute);
const marks = (kept: ClassPlan, now: Date) => weekOf(kept, now).map(({ mark }) => ({ done: "x", plan: "o", rest: "." })[mark]).join("");
const spaced = (text: string) => text.replaceAll("\u00a0", " ");

test("the week goes from Monday to Sunday: studied, to come, and a plain day for everything else", () => {
  assert.equal(marks(plan({ studied: ["2026-12-28"] }), on(30)), "x.o.o..");
  assert.deepEqual(weekOf(plan(), on(30)).filter(({ today }) => today).map(({ day }) => day), [3]);
  // Monday's class was missed: a day like any other, and nothing counts it.
  assert.equal(marks(plan(), on(30)), "..o.o..");
  // A class on a day that was not chosen was had all the same.
  assert.equal(marks(plan({ studied: ["2026-12-29"] }), on(30)), ".xo.o..");
});

test("Sunday is the last day of its week, and Monday starts one with nothing studied in it", () => {
  const kept = plan({ days: [1, 7], studied: ["2026-12-28"] });
  assert.equal(marks(kept, new Date(2027, 0, 3, 23, 59)), "x.....o");
  assert.equal(marks(kept, new Date(2027, 0, 4, 0, 0)), "o.....o", "the dates are last week's");
  assert.equal(marks(plan({ days: [1], studied: ["2027-01-01"] }), new Date(2027, 0, 3)), "....x..", "a week across two years");
});

test("the next class is today's until the day ends or it was had", () => {
  assert.deepEqual(nextClass(plan(), on(30)), { day: 3, away: 0 });
  assert.deepEqual(nextClass(plan(), on(30, 23, 59)), { day: 3, away: 0 }, "late is still today");
  assert.deepEqual(nextClass(plan(), on(31, 0, 0)), { day: 5, away: 1 }, "midnight is the next day");
  assert.deepEqual(nextClass(plan({ studied: ["2026-12-30"] }), on(30)), { day: 5, away: 2 });
});

test("after the week's last class day the next one is next week's, the same weekday included", () => {
  const friday = new Date(2027, 0, 1, 18);
  assert.deepEqual(nextClass(plan({ studied: ["2027-01-01"] }), friday), { day: 1, away: 3 });
  assert.deepEqual(nextClass(plan(), new Date(2027, 0, 2)), { day: 1, away: 2 });
  assert.deepEqual(nextClass(plan({ days: [5], studied: ["2027-01-01"] }), friday), { day: 5, away: 7 });
});

test("the card says the next class in one line, in the page's language", () => {
  assert.equal(spaced(nextLine(plan(), on(30), "es")), "Hoy, 5:00 p. m.");
  assert.equal(spaced(nextLine(plan(), on(31), "es")), "Viernes, 5:00 p. m.");
  assert.equal(spaced(nextLine(plan(), on(30), "en")), "Today, 5:00 p.m.");
  assert.equal(spaced(nextLine(plan(), on(31), "en")), "Friday, 5:00 p.m.");
});

test("an hour is said in twelve, and never breaks between two lines", () => {
  const said = { "05:00": "5:00 a. m.", "11:59": "11:59 a. m.", "12:00": "12:00 p. m.", "13:05": "1:05 p. m.", "22:00": "10:00 p. m." };
  for (const [time, words] of Object.entries(said)) {
    assert.equal(spaced(clock(time, "es")), words);
    assert.doesNotMatch(clock(time, "es"), / /);
  }
});

test("as a class ends it says when the next one is: tomorrow, or a weekday, and never today", () => {
  assert.equal(spaced(seeYou(plan(), on(30), "es")), "Nos vemos el viernes a las 5:00 p. m.");
  assert.equal(spaced(seeYou(plan(), on(31), "es")), "Nos vemos mañana a las 5:00 p. m.");
  assert.equal(spaced(seeYou(plan({ days: [3] }), on(30), "es")), "Nos vemos el miércoles a las 5:00 p. m.", "in a week");
  assert.equal(spaced(seeYou(plan({ time: "13:00" }), on(30), "es")), "Nos vemos el viernes a la 1:00 p. m.");
  assert.equal(spaced(seeYou(plan({ time: "10:30" }), on(30), "es")), "Nos vemos el viernes a las 10:30 a. m.");
  assert.equal(spaced(seeYou(plan(), on(30), "en")), "See you on Friday at 5:00 p.m.");
  assert.equal(spaced(seeYou(plan(), on(31), "en")), "See you tomorrow at 5:00 p.m.");
  for (const none of [null, undefined]) assert.equal(seeYou(none, on(30), "es"), "");
});

test("the week is said in words too, and a missed class is not among them", () => {
  assert.equal(spaced(weekWords("Lucía", plan({ studied: ["2026-12-28"] }), on(30), "es")),
    "Días de clase de Lucía. Ya estudió: lunes. Por venir: miércoles y viernes. Hoy, 5:00 p. m.");
  assert.equal(spaced(weekWords("Lucía", plan(), new Date(2027, 0, 2), "es")), "Días de clase de Lucía. Lunes, 5:00 p. m.");
  assert.equal(spaced(weekWords("Lucía", plan(), on(30), "en")), "Lucía’s class days. To come: Wednesday and Friday. Today, 5:00 p.m.");
});

test("the promise names the days as a person does", () => {
  assert.equal(promise([1, 3, 5], "es"), "Voy a estudiar con Aule los lunes, miércoles y viernes.");
  assert.equal(promise([6, 7], "es"), "Voy a estudiar con Aule los sábados y domingos.");
  assert.equal(promise([2], "es"), "Voy a estudiar con Aule los martes.");
  assert.equal(promise([1, 3, 5], "en"), "I will study with Aule on Mondays, Wednesdays and Fridays.");
});

test("a class is between five in the morning and ten at night", () => {
  for (const time of ["05:00", "17:00", "22:00"]) assert.ok(inHours(time), time);
  for (const time of ["04:59", "22:01", "24:00", "5:00", "17:60", "", "17:00:00"]) assert.ok(!inHours(time), time);
});

test("the family's week has each day's date and its classes by the hour, and says nothing of one that was missed", () => {
  const family = [
    { name: "Lucía", classPlan: plan({ studied: ["2026-12-28", "2026-12-29"] }) },
    { name: "Mateo", classPlan: plan({ days: [1, 3], time: "16:00" }) },
    { name: "Valentina", classPlan: null },
    { name: "Inés" },
  ];
  const week = scheduleOf(family, on(30));
  assert.deepEqual(week.map(({ date }) => date.getDate()), [28, 29, 30, 31, 1, 2, 3], "a week across two years");
  assert.deepEqual(week.filter(({ today }) => today).map(({ day }) => day), [3]);
  const said = week.map(({ classes }) => classes.map(({ student, place, time, had }) => `${place}:${student.name} ${time}${had ? " x" : ""}`));
  assert.deepEqual(said, [
    ["1:Mateo 16:00", "0:Lucía 17:00 x"],
    ["0:Lucía null x"], // Had on a day that was not chosen.
    ["1:Mateo 16:00", "0:Lucía 17:00"],
    [], ["0:Lucía 17:00"], [], [],
  ]);
  // On Sunday it is still the week that began on Monday.
  assert.deepEqual(scheduleOf(family, new Date(2027, 0, 3, 23)).map(({ date }) => date.getDate()), [28, 29, 30, 31, 1, 2, 3]);
});

test("the next class in the family is the earliest of all, and once it was had it is another student's", () => {
  const lucia = (studied: string[] = []) => ({ name: "Lucía", classPlan: plan({ studied }) });
  const mateo = { name: "Mateo", classPlan: plan({ days: [3, 4], time: "18:00" }) };
  const next = (family: { name: string; classPlan?: ClassPlan | null }[], day = 30) => {
    const found = nextInFamily(family, on(day));
    return found && [found.student.name, found.away];
  };
  assert.deepEqual(next([mateo, lucia()]), ["Lucía", 0], "the same day, by the hour");
  assert.deepEqual(next([mateo, lucia(["2026-12-30"])]), ["Mateo", 0]);
  assert.deepEqual(next([mateo, lucia()], 31), ["Mateo", 0]);
  assert.equal(next([{ name: "Valentina", classPlan: null }, { name: "Inés" }]), null);
});

test("the schedule is there while the platform keeps class days, chosen or not", () => {
  assert.equal(hasClassDays([{ classPlan: null }]), true);
  assert.equal(hasClassDays([{}, { classPlan: plan() }]), true);
  for (const none of [undefined, [], [{}]]) assert.equal(hasClassDays(none), false);
});
