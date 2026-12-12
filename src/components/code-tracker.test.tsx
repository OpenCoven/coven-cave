// @ts-nocheck — react-test-renderer ships no types; rendered session-list behavior test.
// The Coding Desk session list names each row's familiar with its avatar, not
// two letters of its name ("Nova" read as "NO"), and offers the familiar filter
// only when there is more than one familiar to choose between (#6916).
import { act, create } from "react-test-renderer";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { expect, test, vi } from "vitest";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/ui/select", () => ({ StandardSelect: () => null }));
vi.mock("@/components/code-review-queue-controls", () => ({ CodeReviewQueueControls: () => null }));
vi.mock("@/components/familiar-avatar", () => ({
  FamiliarAvatar: ({ familiar, title }) => (
    <i data-avatar-of={familiar.id} data-avatar-name={familiar.display_name} title={title} />
  ),
}));

import { CodeTracker } from "./code-tracker";
import { LiveRegionProvider } from "@/components/ui/live-region";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const session = (id: string, familiarId: string | null) => ({
  id,
  title: `Session ${id}`,
  status: "running",
  project_root: "/repo/alpha",
  updated_at: "2026-12-11T10:00:00.000Z",
  familiarId,
  git: { branch: `feat/${id}`, repositoryUrl: "https://github.com/acme/alpha" },
});

const queueOf = (sessions) => ({
  groups: [],
  sessions,
  reviewableCount: sessions.length,
  allLocalCount: sessions.length,
  excludedCount: 0,
  outsideCurrentFilter: false,
});

const NOVA = { id: "nova", display_name: "Nova", role: "Orchestrator", color: "var(--accent-presence)", glyph: { kind: "icon", name: "ph:sparkle-fill" }, archived: false };

async function render(sessions) {
  let renderer;
  await act(async () => {
    renderer = create(
      <LiveRegionProvider>
        <CodeTracker
          queue={queueOf(sessions)}
          mode="reviewable"
          setMode={() => {}}
          selected={null}
          onSelect={() => {}}
          onOpen={() => {}}
          onChat={() => {}}
          onNew={() => {}}
          familiar={{ id: "nova", display_name: "Nova" }}
          familiars={[NOVA]}
        />
      </LiveRegionProvider>,
    );
  });
  return renderer;
}

const filterButtons = (renderer) =>
  renderer.root.findAll((node) => node.type === "button" && String(node.props["aria-label"] ?? "").startsWith("Filter by "));
const rows = (renderer) =>
  renderer.root.findAll((node) => node.type === "button" && node.props["data-code-session-id"]);
/** The row's familiar, as its accessible name and tooltip carry it. */
const namedFamiliar = (row) => {
  const [holder] = row.findAll((child) => child.type === "span" && child.props.className === "code-tracker__familiar");
  return holder ? { role: holder.props.role, label: holder.props["aria-label"], title: holder.props.title } : null;
};
const avatarsIn = (node) => node.findAll((child) => child.type === "i" && child.props["data-avatar-of"]);

test("each session row shows its familiar's avatar, named, instead of two letters", async () => {
  const renderer = await render([session("a", "nova"), session("b", "lyra"), session("c", null)]);
  const [a, b, c] = rows(renderer);

  const novaAvatar = avatarsIn(a);
  expect(novaAvatar).toHaveLength(1);
  expect(novaAvatar[0].props["data-avatar-of"]).toBe("nova");
  expect(novaAvatar[0].props["data-avatar-name"]).toBe("Nova");
  expect(namedFamiliar(a)).toEqual({ role: "img", label: "Nova", title: "Nova" });
  expect(textContent(a.children)).not.toMatch(/\bNO\b/);

  // A familiar outside the resolved roster still gets an avatar (its glyph)
  // named by its id, never "LY".
  const lyraAvatar = avatarsIn(b);
  expect(lyraAvatar).toHaveLength(1);
  expect(lyraAvatar[0].props["data-avatar-of"]).toBe("lyra");
  expect(namedFamiliar(b)).toEqual({ role: "img", label: "lyra", title: "lyra" });
  expect(textContent(b.children)).not.toMatch(/\bLY\b/);

  // An unattributed session has no familiar to show.
  expect(avatarsIn(c)).toHaveLength(0);
  expect(namedFamiliar(c)).toBeNull();

  await act(async () => renderer.unmount());
});

test("the familiar filter is hidden when every session belongs to one familiar", async () => {
  const renderer = await render([session("a", "nova"), session("b", "nova"), session("c", null)]);
  expect(filterButtons(renderer)).toHaveLength(0);
  await act(async () => renderer.unmount());
});

test("with two or more familiars the filter shows one avatar button per familiar", async () => {
  const renderer = await render([session("a", "nova"), session("b", "lyra")]);
  const buttons = filterButtons(renderer);
  expect(buttons.map((button) => button.props["aria-label"])).toEqual(["Filter by lyra", "Filter by Nova"]);
  for (const button of buttons) {
    expect(avatarsIn(button)).toHaveLength(1);
    expect(textContent(button.children)).toBe("");
  }
  await act(async () => buttons[1].props.onClick());
  expect(filterButtons(renderer)[1].props["aria-pressed"]).toBe(true);
  expect(rows(renderer).map((row) => row.props["data-code-session-id"])).toEqual(["a"]);
  await act(async () => renderer.unmount());
});
