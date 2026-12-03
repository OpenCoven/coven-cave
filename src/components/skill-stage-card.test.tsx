import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { SkillRunSummary } from "./skill-run-activity";

it("keeps completed notes behind Run activity while showing unfinished work inline", () => {
  const transcript = renderToStaticMarkup(createElement(SkillRunSummary, {
    skills: [
      { name: "memory-recall", stage: "done", note: "Located the newer runs." },
      { name: "verification", stage: "running", note: "Checking the rendered result." },
      { name: "validation", stage: "error", note: "The fixture could not be loaded." },
    ],
  }));
  expect(transcript).not.toContain("Located the newer runs.");
  expect(transcript).toContain("Run activity");
  expect(transcript).toContain("Checking the rendered result.");
  expect(transcript).toContain("The fixture could not be loaded.");
});
