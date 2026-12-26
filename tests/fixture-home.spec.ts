import { expect, test } from "@playwright/test";
import { tmpdir } from "node:os";
import { basename, dirname, resolve } from "node:path";

test("onboarding reads the ordinary fixture user's .coven directory", async ({ request }) => {
  const response = await request.get("/api/onboarding/status");
  expect(response.ok()).toBe(true);
  const { steps } = await response.json();
  expect(steps.covenHome).toMatchObject({ ok: true, state: "ready" });
  const directory = steps.covenHome.detail;
  expect(basename(directory)).toBe(".coven");
  expect(basename(dirname(directory))).toMatch(/^cave-e2e-home-[0-9a-f-]{36}$/);
  expect(resolve(directory, "../..")).toBe(resolve(tmpdir()));
});
