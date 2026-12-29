// @ts-expect-error -- react-test-renderer has no declarations in this repository.
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { OpenCovenToolsUpdate, type ToolStatus } from "./open-coven-tools-update";

vi.mock("@/lib/use-pausable-poll", () => ({ usePausablePoll: () => {} }));
vi.mock("@/components/ui/live-region", () => ({ useAnnouncer: () => ({ announce() {} }) }));
// Stable identities, as in the real provider: the card reloads when they change.
vi.mock("@/lib/shell-banners", () => {
  const banners = { pushBanner() {}, dismissBanner() {} };
  return { useShellBanners: () => banners };
});
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

const checkedAt = "2026-12-28T12:00:00.000Z";
const current: ToolStatus = {
  id: "coven-cli", label: "Coven CLI", packageName: "@opencoven/cli", binary: "coven",
  installed: true, path: "/opt/coven", executablePath: "/opt/coven", current: "0.5.0", latest: "0.5.0",
  latestCheck: { status: "verified", checkedAt, latest: "0.5.0" }, outdated: false, compatible: true,
  state: "current", packageVerified: true, executableVerified: true, packagePath: "/opt",
  discoveryError: null, minimumVersion: "0.4.0", installCommand: "npm i -g @opencoven/cli@latest", checkedAt,
};
const slow: ToolStatus = { ...current, current: null, compatible: false, state: "version-timeout", discoveryError: "version-probe-timeout" };

let renderer: ReactTestRenderer;
afterEach(async () => {
  if (renderer) await act(async () => renderer.unmount());
  vi.unstubAllGlobals();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
const text = () => JSON.stringify(renderer.toJSON());
type Node = { children: Array<Node | string>; props: { onClick(): void } };
const label = (node: Node | string): string => typeof node === "string" ? node : node.children.map(label).join("");
const press = (name: string) => act(async () => {
  (renderer.root.findAllByType("button") as Node[]).find((node) => label(node) === name)!.props.onClick();
});

async function open(state: { tool: ToolStatus; start?: () => Response }) {
  vi.stubGlobal("window", Object.assign(new EventTarget(), { setTimeout, clearTimeout }));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith("/api/onboarding/update")) return Response.json({ ok: true, tools: [state.tool], checkedAt });
    if (init?.method === "POST") return state.start!();
    return Response.json({ npmBusy: false });
  }));
  await act(async () => { renderer = create(<OpenCovenToolsUpdate />); });
}

test("a slow version read asks for another check, not an update (#7282)", async () => {
  await open({ tool: slow });
  expect(text()).toContain("Coven took too long to answer. Check again.");
  expect(text()).not.toMatch(/Repair Coven CLI|Update Coven CLI|Version probe failed|Requires >=/);
});

test("an old error leaves once a newer check says Coven is up to date (#7282)", async () => {
  const state = {
    tool: { ...current, current: "0.4.5", outdated: true, state: "outdated", installCommand: null } as ToolStatus,
    start: () => Response.json({ ok: false, error: "npm failed" }, { status: 503 }),
  };
  await open(state);
  await press("Update Coven CLI");
  expect(text()).toContain("npm failed");
  expect(text()).not.toContain("Copy command");
  state.tool = current;
  await press("Check tools");
  expect(text()).not.toContain("npm failed");
});
