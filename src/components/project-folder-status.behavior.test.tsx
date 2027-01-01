// A project's folder, checked rather than re-confirmed (#7130): a button
// appears only when there is something for a person to approve.
import type { ComponentProps } from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import type { ProjectFolderCheck } from "@/lib/project-folder-check";
import type { ConfirmProjectRootResult } from "@/lib/use-projects";

const said = vi.hoisted((): unknown[][] => []);
vi.mock("@/components/ui/live-region", () => ({ useAnnouncer: () => ({ announce: (...args: unknown[]) => said.push(args) }) }));
vi.mock("@/lib/icon", () => ({ Icon: ({ name }: { name: string }) => <i data-icon={name} /> }));

import { ProjectFolderStatus } from "./project-folder-status";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const project = { id: "proj-1", name: "Cave", root: "/work/cave", rootRealpath: "/work/cave", createdAt: "", updatedAt: "" };
let renderer: ReactTestRenderer | null;
let answer: { status: number; body: { ok: boolean; folder?: ProjectFolderCheck } };
let checks: [string, string][];
beforeEach(() => {
  said.length = 0;
  checks = [];
  answer = { status: 200, body: { ok: true, folder: { state: "same", realpath: "/work/cave" } } };
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    checks.push([url, init?.method ?? "GET"]);
    return { ok: answer.status < 400, status: answer.status, json: async () => answer.body };
  });
});
afterEach(() => { act(() => renderer?.unmount()); renderer = null; vi.unstubAllGlobals(); });

const render = async (props: Partial<ComponentProps<typeof ProjectFolderStatus>> = {}) => {
  await act(async () => { renderer = create(<ProjectFolderStatus project={project} onConfirm={async () => ({ ok: true })} {...props} />); });
  return renderer!.root;
};
const labels = (root: ReactTestInstance) => root.findAll((n) => n.type === "button").map((b) => b.props["aria-label"] ?? textContent(b).trim());
const press = (root: ReactTestInstance, label: string) => act(async () => root.findAll((n) => n.type === "button").find((b) => (b.props["aria-label"] ?? textContent(b).trim()) === label)!.props.onClick());

test("a folder still in its place says so, and asks for nothing", async () => {
  const root = await render();
  expect(checks).toEqual([["/api/projects/proj-1", "GET"]]);
  expect(textContent(root)).toContain("Folder confirmed");
  expect(textContent(root)).toContain("Chats start only inside this folder.");
  expect(labels(root)).toEqual(["Copy folder path"]);
});

test("a folder that now opens somewhere else shows both places and confirms the new one", async () => {
  answer.body.folder = { state: "moved", realpath: "/elsewhere/cave" };
  const onConfirm = vi.fn(async (): Promise<ConfirmProjectRootResult> => ({ ok: true }));
  const root = await render({ onConfirm });
  expect(textContent(root)).toContain("This folder moved");
  expect(textContent(root)).toContain("/elsewhere/cave");
  answer.body.folder = { state: "same", realpath: "/elsewhere/cave" };
  await press(root, "Confirm new place");
  expect(onConfirm).toHaveBeenCalledWith("proj-1");
  expect(said).toEqual([["Folder confirmed."]]);
  expect(labels(root)).toEqual(["Copy folder path"]);
});

test("a missing folder says what to do, and can be checked again", async () => {
  answer.body.folder = { state: "missing", realpath: null };
  const root = await render();
  expect(textContent(root)).toContain("Folder not found");
  expect(labels(root)).toEqual(["Copy folder path", "Check again"]);
  answer.body.folder = { state: "same", realpath: "/work/cave" };
  await press(root, "Check again");
  expect(textContent(root)).toContain("Folder confirmed");
});

test("an unconfirmed folder is confirmed here, and a refusal is one plain sentence", async () => {
  const onConfirm = vi.fn(async (): Promise<ConfirmProjectRootResult> => ({ ok: false, code: "project_folder_authentication_required", error: "Authenticate on this Mac to confirm the folder. Use Touch ID, then retry." }));
  const root = await render({ project: { ...project, rootRealpath: undefined }, onConfirm });
  expect(textContent(root)).toContain("Folder not confirmed");
  await press(root, "Confirm folder");
  const alert = textContent(root.findByProps({ role: "alert" }));
  expect(alert).toBe("Touch ID didn\u2019t go through, so nothing changed.");
  expect(said).toEqual([[alert, "assertive"]]);
});

test("a check that fails offers another, and a phone is told nothing it can't use", async () => {
  answer = { status: 500, body: { ok: false } };
  let root = await render();
  expect(textContent(root)).toContain("Couldn\u2019t check whether it moved.");
  expect(labels(root)).toEqual(["Copy folder path", "Check again"]);
  act(() => renderer!.unmount());
  answer = { status: 403, body: { ok: false } };
  root = await render();
  expect(textContent(root)).toContain("Folder confirmed");
  expect(labels(root)).toEqual(["Copy folder path"]);
});
