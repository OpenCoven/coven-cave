import type { SkillOption } from "./slash-skill.ts";
import type { IconName } from "./icon";

const themes = [
  { label: "Review & verify", icon: "ph:magnifying-glass", terms: "review verify verification test testing debug debugging audit quality regression" },
  { label: "Build & ship", icon: "ph:git-branch", terms: "build implement code coding git github branch merge release deploy integration" },
  { label: "Write & design", icon: "ph:pencil-simple", terms: "write writing documentation docs wiki design content visual captions creative typography" },
  { label: "Research & plan", icon: "ph:book-open", terms: "research search analyze analysis data plan planning strategy discovery" },
  { label: "Automate & maintain", icon: "ph:wrench", terms: "automation automate workflow setup install manage repair maintenance cleanup configure" },
] as const;

const stopWords = new Set("the and for with when use uses this that skill skills please help using from into user wants work".split(" "));
const words = (value: string) => new Set((value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(word => word.length > 1 && !stopWords.has(word)));

export function composerSkillGroups(skills: SkillOption[], draft: string) {
  const query = words(draft);
  const rows = skills.map(skill => {
    const identity = words([skill.name, skill.id, skill.kind, ...(skill.tags ?? [])].join(" "));
    const description = words(skill.description ?? "");
    const score = (terms: Set<string>) => Array.from(terms).reduce((sum, term) => sum + (identity.has(term) ? 4 : description.has(term) ? 1 : 0), 0);
    const theme = themes.map(theme => ({ theme, score: score(words(theme.terms)) })).sort((a, b) => b.score - a.score)[0];
    return { skill, match: score(query), group: theme.score ? theme.theme.label : "More skills" };
  });
  const suggested = rows.filter(row => row.match >= 2).sort((a, b) => b.match - a.match || (a.skill.name || a.skill.id).localeCompare(b.skill.name || b.skill.id)).slice(0, 3);
  const picks = new Set(suggested.map(row => row.skill.id));
  const groups: { label: string; icon: IconName; skills: SkillOption[] }[] = [
    { label: "For this draft", icon: "ph:sparkle", skills: suggested.map(row => row.skill) },
    ...[...themes, { label: "More skills", icon: "ph:puzzle-piece" } as const].map(({ label, icon }) => ({
      label, icon, skills: rows.filter(row => row.group === label && !picks.has(row.skill.id)).map(row => row.skill),
    })),
  ];
  return groups.filter(group => group.skills.length);
}
