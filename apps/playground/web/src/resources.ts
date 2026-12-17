import teachingContent from "./teaching-content.js";
import { language, onLanguage, t } from "./i18n.ts";
import { listTeachingResources, teachingResource } from "./teaching-resources.ts";

const byId = (id: string) => document.getElementById(id)!;
const picker = byId("resource") as HTMLSelectElement;
const activity = byId("activity");
let selected = new URL(location.href).searchParams.get("activity");

function showList(id: string, items: readonly string[]) {
  byId(id).replaceChildren(...items.map((item) => {
    const li = document.createElement("li");
    li.textContent = item;
    return li;
  }));
}

function render() {
  const options = listTeachingResources(teachingContent, language());
  const pack = teachingResource(teachingContent, selected, language()) ?? teachingResource(teachingContent, options[0]?.id, language());
  if (!pack) {
    document.title = `Aule · ${t("resources.title")}`;
    picker.disabled = true;
    return;
  }
  selected = pack.id;
  picker.replaceChildren(...options.map(({ id, title }) => new Option(title, id)));
  picker.value = selected;
  byId("activity-title").textContent = pack.title;
  document.title = `${pack.title} · Aule`;
  for (const id of ["goal", "prompt", "workedExample", "exitTicket", "answerKey"] as const) byId(id).textContent = pack[id];
  showList("plan", pack.plan);
  showList("rubric", pack.rubric);
  for (const detail of activity.querySelectorAll("details")) detail.open = false;
  const query = new URLSearchParams({ practice: pack.id, lang: language() });
  (byId("practice") as HTMLAnchorElement).href = `./?${query}`;
  activity.hidden = false;
}

picker.addEventListener("change", () => {
  selected = picker.value;
  const address = new URL(location.href);
  address.searchParams.set("activity", selected);
  history.replaceState(history.state, "", address);
  render();
});

byId("print").addEventListener("click", () => window.print());

byId("download").addEventListener("click", () => {
  const pack = teachingResource(teachingContent, selected, language());
  if (!pack) return;
  const sections = [
    ["goal", pack.goal], ["prompt", pack.prompt],
    ["plan", pack.plan.map((line, i) => `${i + 1}. ${line}`).join("\n")],
    ["example", pack.workedExample], ["rubric", pack.rubric.map((line) => `- ${line}`).join("\n")],
    ["exit", pack.exitTicket], ["key", pack.answerKey],
  ];
  const blocks = sections.map(([label, text]) => `## ${t(`resources.${label}`)}\n\n${text}`);
  const attribution = `${t("resources.source")} · SPDX-License-Identifier: Apache-2.0\nhttps://www.apache.org/licenses/LICENSE-2.0`;
  const file = new Blob([[`# ${pack.title}`, ...blocks, attribution].join("\n\n"), "\n"], { type: "text/markdown;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = `aule-${pack.id}-${language()}.md`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

onLanguage(render);
render();
