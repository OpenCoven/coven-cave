// Behavioral tests for the chat session header action model (cave-zolo):
// the slim kebab contents and the direct archive/voice button states.
import assert from "node:assert/strict";
import {
  archiveAction,
  sessionMenuSections,
  voiceAction,
} from "./chat-session-menu-model.ts";

const baseCtx = {
  sessionId: "s1" as string | null,
  projectPickerAvailable: true,
  projectName: "coven-cave" as string | null,
  projectRoot: "/Users/dev/coven-cave" as string | null,
  hasTurns: true,
  showThinking: false,
  reflectAvailable: true,
  reflecting: false,
  deleteAvailable: true,
  deleting: false,
};

// ---- kebab contents -------------------------------------------------------

{
  const sections = sessionMenuSections(baseCtx);
  const ids = sections.flat().map((i) => i.id);
  assert.deepEqual(
    ids,
    ["continue-on-phone", "project", "thinking", "reflect", "debug", "delete"],
    "full context yields the slim menu, with delete last",
  );
  assert.equal(sections.length, 3, "primary, tools and a danger section");
  // Delete moved off the header row into the menu (#5953). It sits alone in
  // the last section, styled as danger, and keeps its confirm step.
  const danger = sections.at(-1);
  assert.deepEqual(danger?.map((i) => i.id), ["delete"], "delete has its own last section");
  assert.equal(danger?.[0].danger, true, "delete reads as a danger item");
  assert.equal(danger?.[0].label, "Delete chat…", "the ellipsis promises the confirm step");
  assert.equal(danger?.[0].icon, "ph:trash");
  const deleting = sessionMenuSections({ ...baseCtx, deleting: true }).flat().find((i) => i.id === "delete");
  assert.equal(deleting?.disabled, true, "delete disables while one is in flight");
  const unavailable = sessionMenuSections({ ...baseCtx, deleteAvailable: false }).flat().map((i) => i.id);
  assert.ok(!unavailable.includes("delete"), "no delete item when the chat cannot be deleted (no session, offline)");
}

{
  const ids = sessionMenuSections(baseCtx)
    .flat()
    .map((i) => i.id) as string[];
  for (const promoted of ["archive", "rename", "voice", "call"]) {
    assert.ok(
      !ids.some((id) => id.includes(promoted)),
      `${promoted} must NOT be a kebab item — it has a direct affordance now`,
    );
  }
}

{
  const sections = sessionMenuSections({
    ...baseCtx,
    sessionId: null,
    projectPickerAvailable: false,
    hasTurns: false,
    reflectAvailable: false,
    deleteAvailable: false,
  });
  const ids = sections.flat().map((i) => i.id);
  assert.deepEqual(ids, ["debug"], "minimal context degrades to debug only");
  assert.equal(sections.length, 1, "empty primary section is dropped (no dangling separator)");
}

// ---- the retired activity-map toggle --------------------------------------
// The transcript's right-side instrument is automatic (cave-5m5hv): the run
// rail replaced the thread minimap and carries no visibility preference. A
// menu item here would be the one surviving way to switch it back off, so the
// menu must not offer one under ANY context — including the contexts that
// previously produced it.

for (const ctx of [
  baseCtx,
  { ...baseCtx, hasTurns: false },
  { ...baseCtx, sessionId: null, projectPickerAvailable: false, reflectAvailable: false },
]) {
  const ids = sessionMenuSections(ctx).flat().map((i) => i.id) as string[];
  assert.ok(
    !ids.some((id) => id.includes("activity") || id.includes("map") || id.includes("instrument")),
    "no context may produce an activity-map / instruments toggle",
  );
}

{
  // Show thinking is the neighbour the retired item sat beside; keep it pinned
  // so the sweep above can never pass by emptying the tools section.
  const thinking = sessionMenuSections(baseCtx).flat().find((i) => i.id === "thinking")!;
  assert.equal(thinking.checked, false);
  assert.equal(thinking.label, "Show thinking", "the surviving toggle still works");
}

{
  const project = sessionMenuSections(baseCtx)
    .flat()
    .find((i) => i.id === "project");
  assert.equal(project?.label, "Project: coven-cave");
  assert.equal(project?.title, "/Users/dev/coven-cave", "root rides the tooltip");
  const noProject = sessionMenuSections({ ...baseCtx, projectName: null, projectRoot: null })
    .flat()
    .find((i) => i.id === "project");
  assert.equal(noProject?.label, "Project: No project");
}

{
  const thinkingOff = sessionMenuSections(baseCtx).flat().find((i) => i.id === "thinking");
  assert.equal(thinkingOff?.label, "Show thinking");
  assert.equal(thinkingOff?.checked, false);
  const thinkingOn = sessionMenuSections({ ...baseCtx, showThinking: true })
    .flat()
    .find((i) => i.id === "thinking");
  assert.equal(thinkingOn?.label, "Show thinking", "one label: the checkbox carries the state (#6927)");
  assert.equal(thinkingOn?.checked, true);
  assert.equal(thinkingOn?.icon, "ph:brain-bold");
}

{
  const reflecting = sessionMenuSections({ ...baseCtx, reflecting: true })
    .flat()
    .find((i) => i.id === "reflect");
  assert.equal(reflecting?.label, "Reflecting…");
  assert.equal(reflecting?.disabled, true, "reflect disables while running");
}

// ---- direct archive button ------------------------------------------------

{
  const live = archiveAction({ archived: false, archiving: false });
  assert.equal(live.icon, "ph:archive");
  assert.equal(live.label, "Archive this chat");
  const busy = archiveAction({ archived: false, archiving: true });
  assert.equal(busy.label, "Archiving chat…");
}

{
  // The button flips instead of hiding on archived sessions — restore is a
  // direct header action too (the kebab no longer carries Unarchive).
  const archived = archiveAction({ archived: true, archiving: false });
  assert.equal(archived.icon, "ph:arrow-counter-clockwise");
  assert.equal(archived.label, "Unarchive this chat");
  assert.match(archived.title, /Restore/);
  const busy = archiveAction({ archived: true, archiving: true });
  assert.equal(busy.label, "Unarchiving chat…");
}

// ---- direct voice button ----------------------------------------------------

{
  const ready = voiceAction({ voiceConfigured: true, voiceActive: false, familiarName: "Nova" });
  assert.deepEqual(ready, { disabled: false, label: "Call Nova" });
  const unconfigured = voiceAction({ voiceConfigured: false, voiceActive: false, familiarName: "Nova" });
  assert.equal(unconfigured.disabled, true);
  assert.equal(unconfigured.label, "Voice — set up in Studio");
  const inCall = voiceAction({ voiceConfigured: true, voiceActive: true, familiarName: "Nova" });
  assert.equal(inCall.disabled, true);
  assert.match(inCall.label, /call in progress/);
}

// The detached window action needs an open session and a supported host.
{
  const items = (ctx: Parameters<typeof sessionMenuSections>[0]) =>
    sessionMenuSections(ctx).flat().map((item) => item.id);
  assert.ok(items({ ...baseCtx, openInNewWindowAvailable: true }).includes("open-in-new-window"));
  assert.ok(!items({ ...baseCtx, openInNewWindowAvailable: true, sessionId: null }).includes("open-in-new-window"));
  assert.ok(!items(baseCtx).includes("open-in-new-window"));
}

console.log("chat-session-menu-model.test.ts: ok");
