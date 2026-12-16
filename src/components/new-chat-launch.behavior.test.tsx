// @ts-nocheck — react-test-renderer has no declarations in this repository.
// The chat start page (#6846): compact choices, faces on the resume rows, and
// Open / Archive on each row.
import { act, create } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/familiar-avatar", () => ({ FamiliarAvatar: ({ familiar }) => <img alt={familiar.display_name} /> }));
vi.mock("@/lib/familiar-resolve", () => ({ useResolvedFamiliars: (familiars) => familiars }));
vi.mock("@/lib/datetime-format", () => ({
  useDateTimePrefs: () => undefined,
  readDateTimePrefs: () => ({}),
  formatTimestamp: () => "",
}));

import { NewChatLaunch } from "./new-chat-launch";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let renderer;
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
});

const familiars = [{ id: "nova", display_name: "Nova" }];
const sessions = [
  { id: "a", title: "Rail refactor", familiarId: "nova", updated_at: new Date().toISOString() },
  { id: "b", title: "Docs pass", familiarId: null, updated_at: new Date(Date.now() - 60_000).toISOString() },
];

const byLabel = (label) => renderer.root.find((node) => node.type === "button" && node.props["aria-label"] === label);
const hasLabel = (label) => renderer.root.findAll((node) => node.type === "button" && node.props["aria-label"] === label).length > 0;

test("the two ways to start sit in one compact row", () => {
  act(() => {
    renderer = create(<NewChatLaunch familiars={familiars} sessions={[]} onPick={() => {}} onRequestActor={() => {}} onResume={() => {}} />);
  });
  const row = renderer.root.find((node) => node.props.className === "cave-launch__choices");
  const choices = row.findAll((node) => node.type === "button");
  expect(choices.map((b) => b.props["aria-label"])).toEqual(["Choose familiar", "Start a read-only chat"]);
});

test("each recent chat resumes, opens, and archives from its row", async () => {
  const onResume = vi.fn();
  let settle;
  const onArchive = vi.fn(() => new Promise((resolve) => { settle = resolve; }));
  act(() => {
    renderer = create(
      <NewChatLaunch familiars={familiars} sessions={sessions} onPick={() => {}} onRequestActor={() => {}} onResume={onResume} onArchive={onArchive} />,
    );
  });

  // The row shows the familiar's face; a chat without one gets a quiet glyph.
  const faces = renderer.root.findAll((node) => typeof node.props.className === "string" && node.props.className.startsWith("cave-launch__recent-face"));
  expect(faces.map((f) => f.props.className)).toEqual(["cave-launch__recent-face", "cave-launch__recent-face cave-launch__recent-face--none"]);

  act(() => byLabel("Resume Rail refactor").props.onClick());
  act(() => byLabel("Open “Rail refactor”").props.onClick());
  expect(onResume.mock.calls).toEqual([["a"], ["a"]]);

  // Archive hides the row at once, and brings it back if the desktop refuses.
  act(() => byLabel("Archive “Docs pass”").props.onClick());
  expect(onArchive).toHaveBeenCalledWith(sessions[1]);
  expect(hasLabel("Resume Docs pass")).toBe(false);
  await act(async () => settle(false));
  expect(hasLabel("Resume Docs pass")).toBe(true);
});

test("without an archive handler the rows offer Open only", () => {
  act(() => {
    renderer = create(<NewChatLaunch familiars={familiars} sessions={sessions} onPick={() => {}} onRequestActor={() => {}} onResume={() => {}} />);
  });
  expect(hasLabel("Open “Rail refactor”")).toBe(true);
  expect(hasLabel("Archive “Rail refactor”")).toBe(false);
});

test("a collapsed inner rail is an icon button whose action is its tooltip, not a sideways wordmark", async () => {
  const { readFileSync } = await import("node:fs");
  const rail = readFileSync(new URL("./ui/collapsed-inner-rail.tsx", import.meta.url), "utf8");
  const sheet = readFileSync(new URL("../styles/inner-rail-controls.css", import.meta.url), "utf8");
  expect(rail).not.toMatch(/spine-label/);
  expect(rail).toMatch(/aria-label=\{action\}[\s\S]*title=\{action\}/);
  expect(sheet).not.toMatch(/writing-mode/);
});
