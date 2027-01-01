// The chat start page (#6846): compact choices, faces on the resume rows, and
// Open / Archive on each row.
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/familiar-avatar", () => ({ FamiliarAvatar: ({ familiar }: { familiar: Familiar }) => <img alt={familiar.display_name} /> }));
vi.mock("@/lib/familiar-resolve", () => ({ useResolvedFamiliars: (familiars: Familiar[]) => familiars }));
vi.mock("@/lib/datetime-format", () => ({
  useDateTimePrefs: () => undefined,
  readDateTimePrefs: () => ({}),
  formatTimestamp: () => "",
}));

import type { Familiar, SessionRow } from "@/lib/types";
import { sessionRow } from "../../tests/fixtures/session-row";
import { NewChatLaunch } from "./new-chat-launch";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let renderer: ReactTestRenderer | null = null;
let saved: Map<string, string>;
beforeEach(() => {
  saved = new Map();
  vi.stubGlobal("document", { activeElement: null, body: {} });
  vi.stubGlobal("window", Object.assign(new EventTarget(), {
    setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args),
    clearTimeout: (timer: NodeJS.Timeout) => clearTimeout(timer),
    localStorage: {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
      removeItem: (key: string) => void saved.delete(key),
    },
  }));
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

const familiars: Familiar[] = [{ id: "nova", display_name: "Nova", role: "Builder" }];
const sessions = [
  sessionRow({ id: "a", title: "Rail refactor", familiarId: "nova", updated_at: new Date().toISOString() }),
  sessionRow({ id: "b", title: "Docs pass", familiarId: null, updated_at: new Date(Date.now() - 60_000).toISOString() }),
];

const byLabel = (label: string) => renderer!.root.find((node) => node.type === "button" && node.props["aria-label"] === label);
const hasLabel = (label: string) => renderer!.root.findAll((node) => node.type === "button" && node.props["aria-label"] === label).length > 0;

test("each familiar card starts a chat with that familiar, and Read-only carries read access (#7075)", () => {
  const onRequestActor = vi.fn();
  const roster = [...familiars, { id: "cody", display_name: "Cody", role: "Implementer" }];
  act(() => {
    renderer = create(<NewChatLaunch familiars={roster} sessions={sessions} onPick={() => {}} onRequestActor={onRequestActor} onResume={() => {}} />);
  });
  act(() => byLabel("Start a chat with Cody").props.onClick());
  expect(onRequestActor).toHaveBeenLastCalledWith({ familiarId: "cody" });

  const toggle = renderer!.root.find((node) => node.type === "button" && node.props.className === "cave-launch__readonly focus-ring");
  expect(toggle.props["aria-pressed"]).toBe(false);
  act(() => toggle.props.onClick());
  expect(toggle.props["aria-pressed"]).toBe(true);
  act(() => byLabel("Start a read-only chat with Nova").props.onClick());
  expect(onRequestActor).toHaveBeenLastCalledWith({ familiarId: "nova", projectRoot: undefined, initialControls: { permissionMode: "read" } });
});

test("a pending project rides along with the familiar the card names", () => {
  const onRequestActor = vi.fn();
  act(() => {
    renderer = create(<NewChatLaunch familiars={familiars} sessions={[]} onPick={() => {}} onRequestActor={onRequestActor} onResume={() => {}} pendingProjectRoot="/repo/cave" />);
  });
  act(() => byLabel("Start a chat with Nova").props.onClick());
  expect(onRequestActor).toHaveBeenLastCalledWith({ familiarId: "nova", projectRoot: "/repo/cave" });
});

test("the latest chat's familiar is marked, and a large roster ends with a search card", () => {
  const onRequestActor = vi.fn();
  const roster = Array.from({ length: 7 }, (_, i) => ({ id: i === 0 ? "nova" : `f${i}`, display_name: i === 0 ? "Nova" : `Familiar ${i}`, role: "Builder" }));
  act(() => {
    renderer = create(<NewChatLaunch familiars={roster} sessions={sessions} onPick={() => {}} onRequestActor={onRequestActor} onResume={() => {}} />);
  });
  const latest = renderer!.root.findAll((node) => node.type === "button" && node.props["data-latest"]);
  expect(latest.map((node) => node.props["aria-label"])).toEqual(["Start a chat with Nova"]);
  // One tab stop for the whole strip.
  const cards = renderer!.root.findAll((node) => node.type === "button" && node.props["data-fam-card"]);
  expect(cards.map((node) => node.props.tabIndex)).toEqual([0, -1, -1, -1, -1, -1, -1, -1]);
  const find = cards.at(-1)!;
  expect(find.findAll((node) => node.children?.includes?.("Find a familiar")).length).toBeGreaterThan(0);
  act(() => find.props.onClick());
  expect(onRequestActor).toHaveBeenLastCalledWith(undefined);
});

test("each recent chat resumes, opens, and archives from its row", async () => {
  const onResume = vi.fn();
  const { promise: archived, resolve: settle } = Promise.withResolvers<boolean>();
  const onArchive = vi.fn(() => archived);
  act(() => {
    renderer = create(
      <NewChatLaunch familiars={familiars} sessions={sessions} onPick={() => {}} onRequestActor={() => {}} onResume={onResume} onArchive={onArchive} />,
    );
  });

  // The row shows the familiar's face; a chat without one gets a quiet glyph.
  const faces = renderer!.root.findAll((node) => typeof node.props.className === "string" && node.props.className.startsWith("cave-launch__recent-face"));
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

const field = () => renderer!.root.find((node) => node.type === "textarea");
const at = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();
const titles = () => renderer!.root
  .findAll((node) => node.type === "button" && String(node.props["aria-label"] ?? "").startsWith("Resume "))
  .map((node) => node.props["aria-label"].slice("Resume ".length));
const text = (node: ReactTestInstance | string): string => (typeof node === "string" ? node : (node.children ?? []).map(text).join(""));

test("what you write goes with the card you press, unsent, and blank text adds nothing (#7087)", () => {
  const onRequestActor = vi.fn();
  act(() => {
    renderer = create(<NewChatLaunch familiars={familiars} sessions={[]} onPick={() => {}} onRequestActor={onRequestActor} onResume={() => {}} />);
  });
  act(() => field().props.onChange({ target: { value: "   " } }));
  act(() => byLabel("Start a chat with Nova").props.onClick());
  expect(onRequestActor).toHaveBeenLastCalledWith({ familiarId: "nova" });

  act(() => field().props.onChange({ target: { value: "Tidy the docs" } }));
  act(() => byLabel("Start a chat with Nova").props.onClick());
  // A draft, never a prompt: initialPrompt would send by itself.
  expect(onRequestActor).toHaveBeenLastCalledWith({ familiarId: "nova", initialDraft: "Tidy the docs" });
  // The page keeps the words in case the chat can't open, but hands over the
  // saved copy, so the next New Chat starts empty.
  expect(field().props.value).toBe("Tidy the docs");
  act(() => renderer!.unmount());
  expect([...saved.values()]).toEqual([]);
});

test("a half-written message is saved when the page goes away (#7087)", () => {
  const page = <NewChatLaunch familiars={familiars} sessions={[]} onPick={() => {}} onRequestActor={() => {}} onResume={() => {}} />;
  act(() => { renderer = create(page); });
  act(() => field().props.onChange({ target: { value: "Half a thought" } }));
  act(() => renderer!.unmount());
  act(() => { renderer = create(page); });
  expect(field().props.value).toBe("Half a thought");
});

test("runs nobody started stay out of the list and don't mark a familiar as latest (#7087)", () => {
  const roster = [...familiars, { id: "cody", display_name: "Cody", role: "Implementer" }];
  const rows = [
    sessionRow({ id: "g", title: "codex run", familiarId: "cody", generated: true, updated_at: at(1_000) }),
    sessionRow({ id: "j", title: "Journal", familiarId: "cody", origin: "journal", updated_at: at(2_000) }),
    sessionRow({ id: "e", title: "Enhance", familiarId: "cody", origin: "enhance", updated_at: at(3_000) }),
    sessionRow({ id: "x", title: "Put away", familiarId: "cody", archived_at: at(1), updated_at: at(4_000) }),
    sessionRow({ id: "c", title: "A real chat", familiarId: "nova", origin: "chat", updated_at: at(60_000) }),
  ];
  act(() => {
    renderer = create(<NewChatLaunch familiars={roster} sessions={rows} onPick={() => {}} onRequestActor={() => {}} onResume={() => {}} />);
  });
  expect(titles()).toEqual(["A real chat"]);
  const latest = renderer!.root.findAll((node) => node.type === "button" && node.props["data-latest"]);
  expect(latest.map((node) => node.props["aria-label"])).toEqual(["Start a chat with Nova"]);
});

test("repeats with the same name and familiar share a row that opens the newest (#7087)", () => {
  const onResume = vi.fn();
  const roster = [...familiars, { id: "cody", display_name: "Cody", role: "Implementer" }];
  const rows = [
    sessionRow({ id: "w1", title: "Durable watch wake", familiarId: "cody", updated_at: at(1_000) }),
    sessionRow({ id: "w2", title: "Durable watch wake", familiarId: "cody", updated_at: at(2_000) }),
    sessionRow({ id: "w3", title: "Durable watch wake", familiarId: "nova", updated_at: at(3_000) }),
    sessionRow({ id: "n1", title: "New chat", familiarId: "nova", updated_at: at(4_000) }),
    sessionRow({ id: "n2", title: "", familiarId: "nova", updated_at: at(5_000) }),
  ];
  act(() => {
    renderer = create(<NewChatLaunch familiars={roster} sessions={rows} onPick={() => {}} onRequestActor={() => {}} onResume={onResume} />);
  });
  // Unnamed chats are different chats that lack a name, so they never merge.
  expect(titles()).toEqual(["Durable watch wake", "Durable watch wake", "New chat", "New chat"]);
  const merged = renderer!.root.findAll((node) => node.props.className === "cave-launch__recent-meta");
  expect(text(merged[0])).toContain("1 earlier with this name");
  expect(text(merged[1])).not.toContain("earlier");
  act(() => renderer!.root.findAll((node) => node.type === "button" && node.props["aria-label"] === "Resume Durable watch wake")[0].props.onClick());
  expect(onResume).toHaveBeenCalledWith("w1");
});

test("a row names the state of a chat that is live or needs you, and stays quiet otherwise (#7087)", () => {
  const rows = [
    sessionRow({ id: "r", title: "Live", familiarId: "nova", status: "running", updated_at: at(1_000) }),
    sessionRow({ id: "a", title: "Asking", familiarId: "nova", status: "completed", attention: { state: "awaiting-human", since: at(2_000), reason: "input" }, updated_at: at(2_000) }),
    sessionRow({ id: "b", title: "Gated", familiarId: "nova", status: "completed", attention: { state: "awaiting-human", since: at(3_000), reason: "approval" }, updated_at: at(3_000) }),
    sessionRow({ id: "f", title: "Broke", familiarId: "nova", status: "failed", updated_at: at(4_000) }),
    sessionRow({ id: "d", title: "Done", familiarId: "nova", status: "completed", attention: { state: "none", since: null, reason: null }, updated_at: at(5_000) }),
  ];
  act(() => {
    renderer = create(<NewChatLaunch familiars={familiars} sessions={rows} onPick={() => {}} onRequestActor={() => {}} onResume={() => {}} />);
  });
  const metas = renderer!.root.findAll((node) => node.props.className === "cave-launch__recent-meta");
  const states = metas.map((meta) => meta.findAll((node) => node.props["data-lifecycle"]).map(text)[0] ?? null);
  expect(states).toEqual(["Running", "Awaiting you", "Blocked", "Failed", null]);
  // Screen readers hear it too: the row's name is "Resume …", its state the description.
  expect(byLabel("Resume Live").props["aria-describedby"]).toBe(metas[0].props.id);
});

test("a title cut short from the opening message shows more of it, and a renamed chat keeps its name (#7091)", () => {
  const opening = "Close issue #99 if #153 fully covers it, and leave a note on #153 saying which parts moved";
  const rows = [
    sessionRow({ id: "cut", title: "Close issue #99 if #153 fully covers…", longTitle: opening, familiarId: "nova", updated_at: at(1_000) }),
    // A short name says which name the longer line belongs to (#7104).
    sessionRow({ id: "short", title: "Close issue #98", longTitle: `${opening} too`, longTitleFrom: "Close issue #98", familiarId: "nova", updated_at: at(1_500) }),
    sessionRow({ id: "short-renamed", title: "Issue tidy", longTitle: opening, longTitleFrom: "Close issue #99", familiarId: "nova", updated_at: at(1_600) }),
    // Renamed since the list loaded: the stale longer line no longer extends the name.
    sessionRow({ id: "renamed", title: "Issue cleanup", longTitle: opening, familiarId: "nova", updated_at: at(2_000) }),
  ];
  act(() => {
    renderer = create(<NewChatLaunch familiars={familiars} sessions={rows} onPick={() => {}} onRequestActor={() => {}} onResume={() => {}} />);
  });
  expect(titles()).toEqual([opening, `${opening} too`, "Issue tidy", "Issue cleanup"]);
  expect(byLabel(`Resume ${opening}`).props.title).toBe(opening);
  expect(hasLabel("Resume Issue cleanup")).toBe(true);
});

test("See all chats appears only when there are more than the page shows (#7087)", () => {
  const onSeeAll = vi.fn();
  const many = Array.from({ length: 7 }, (_, i) => sessionRow({ id: `c${i}`, title: `Chat ${i}`, familiarId: "nova", updated_at: at(1_000 * (i + 1)) }));
  const page = (rows: SessionRow[]) => <NewChatLaunch familiars={familiars} sessions={rows} onPick={() => {}} onRequestActor={() => {}} onResume={() => {}} onSeeAll={onSeeAll} />;
  act(() => { renderer = create(page(many)); });
  expect(titles()).toHaveLength(5);
  const seeAll = () => renderer!.root.findAll((node) => node.type === "button" && text(node) === "See all 7 chats");
  act(() => seeAll()[0].props.onClick());
  expect(onSeeAll).toHaveBeenCalledTimes(1);
  act(() => renderer!.update(page(many.slice(0, 3))));
  expect(seeAll()).toHaveLength(0);
});

test("a collapsed inner rail is an icon button whose action is its tooltip, not a sideways wordmark", async () => {
  const { readFileSync } = await import("node:fs");
  const rail = readFileSync(new URL("./ui/collapsed-inner-rail.tsx", import.meta.url), "utf8");
  const sheet = readFileSync(new URL("../styles/inner-rail-controls.css", import.meta.url), "utf8");
  expect(rail).not.toMatch(/spine-label/);
  expect(rail).toMatch(/aria-label=\{action\}[\s\S]*title=\{action\}/);
  expect(sheet).not.toMatch(/writing-mode/);
});
