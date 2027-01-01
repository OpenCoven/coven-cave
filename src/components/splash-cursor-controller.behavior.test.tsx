import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { updateAppPreferences } from "@/lib/app-preferences";
import { memoryStorage, testWindow } from "../../tests/fixtures/memory-storage.ts";
import { SplashCursorController } from "./splash-cursor-controller";

vi.mock("./ui/themed-splash-cursor", () => ({ default: () => <canvas /> }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const motion = Object.assign(new EventTarget(), { matches: false });
let renderer: ReactTestRenderer;
beforeEach(() => {
  motion.matches = false;
  vi.stubGlobal("window", testWindow({ localStorage: memoryStorage(), matchMedia: () => motion }));
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.unstubAllGlobals();
});

const show = () => act(async () => { renderer = create(<SplashCursorController />); });
const choose = (splashCursor: boolean) => act(async () => updateAppPreferences({ appearance: { splashCursor } }));
const reduceMotion = (matches: boolean) => act(async () => {
  motion.matches = matches;
  motion.dispatchEvent(new Event("change"));
});
const splashing = () => renderer.root.findAllByType("canvas").length === 1;

test("the splash is off until it is chosen, and goes when it is turned off", async () => {
  await show();
  expect(splashing()).toBe(false);
  await choose(true);
  expect(splashing()).toBe(true);
  await choose(false);
  expect(splashing()).toBe(false);
});

test("asking the system for less motion stops the splash, even while it is on", async () => {
  await show();
  await choose(true);
  await reduceMotion(true);
  expect(splashing()).toBe(false);
  await reduceMotion(false);
  expect(splashing()).toBe(true);
});
