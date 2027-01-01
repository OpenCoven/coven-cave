import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createQuickStartState } from "@/lib/first-use";
import { FirstFamiliarAccess } from "./first-familiar-access";

vi.mock("next/navigation", () => ({ usePathname: () => "/settings" }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));

let home: string;
beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), "first-familiar-access-"));
  await mkdir(path.join(home, "cave"));
  vi.stubEnv("COVEN_HOME", home);
  vi.stubEnv("COVEN_CAVE_HOME", path.join(home, "cave"));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

const save = (file: string, value: unknown) =>
  writeFile(path.join(home, file), typeof value === "string" ? value : JSON.stringify(value));
const page = async () => renderToStaticMarkup(await FirstFamiliarAccess({ children: "Settings page" }));
const NOVA = '[[familiar]]\nid = "nova"\ndisplay_name = "Nova"\n';

test("a fresh home checks for a familiar before it shows a page", async () => {
  const shown = await page();
  expect(shown).toContain("Checking for familiars");
  expect(shown).not.toContain("Settings page");
});

test("a familiar chosen during setup opens the page at once", async () => {
  await save("cave/first-use.json", { ...createQuickStartState(), setupFamiliarId: "nova" });
  expect(await page()).toBe("Settings page");
});

test("a familiar on file opens the page, even when the setup record is damaged", async () => {
  await save("cave/first-use.json", "{ not json");
  await save("familiars.toml", NOVA);
  expect(await page()).toBe("Settings page");
});

test("a familiar that was removed does not count", async () => {
  await save("familiars.toml", NOVA);
  await save("cave/removed-familiars.json", {
    entries: [{ id: "nova", displayName: "Nova", removedAt: new Date().toISOString(), tomlBlock: NOVA, binding: null }],
  });
  expect(await page()).toContain("Checking for familiars");
});
