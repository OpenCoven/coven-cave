import { readFile, writeFile, mkdir, mkdtemp, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";

import { installChatContext } from "../tests/chat-context-fixture.ts";

const [upstream, specimenOrigin, caveOrigin, output] = process.argv.slice(2);
if (!output) throw new Error("Usage: node scripts/verify-linked-ui.mjs <disposable-ui-worktree> <specimen-origin> <cave-origin> <evidence-directory>");
const button = path.resolve(upstream, "packages/ui/src/components/ui/button.tsx");
const stylesheet = path.resolve(upstream, "packages/ui/src/styles/coven.css");
const beforeButton = await readFile(button, "utf8");
const beforeCss = await readFile(stylesheet, "utf8");
const afterButton = beforeButton.replace('data-slot="button"', 'data-slot="button" data-contract-proof="true" style={{ outline: "3px dashed magenta" }}');
const popoverDeclaration = /(:root\[data-theme="coven"\]\[data-mode="dark"\]\s*\{[^}]*?--popover:\s*)([^;]+)/;
if (!popoverDeclaration.test(beforeCss)) throw new Error("Missing dark Coven popover token");
// Cave's own Coven palette outranks this sheet, so the probe has to insist.
const setPopover = value => beforeCss.replace(popoverDeclaration, (_, prefix) => `${prefix}${value} !important`);
const afterCss = setPopover("#30485b");
if (beforeButton === afterButton || beforeCss === afterCss) throw new Error("The probe needs a distinct button and dark surface value");
const readinessTokens = ["#30485a", "#30485c", "#30485d", "#30485e"];
const readinessStyles = readinessTokens.map(setPopover);
const readinessLabels = ["first", "second", "reconnected", "settled"];
// Exercise the same token while the menu is closed. The open-menu
// demonstration starts only after both pages have restored the baseline.
const readinessSources = readinessLabels.map(label =>
  beforeButton.replace('data-slot="button"', `data-slot="button" data-link-readiness="${label}"`),
);
await mkdir(output, { recursive: true });
const browser = await chromium.launch();
const staging = await mkdtemp(path.join(path.resolve(upstream), ".linked-proof-"));

async function writeSource(filename, value) {
  const pending = path.join(staging, path.basename(filename));
  const { mode } = await stat(filename);
  await writeFile(pending, value, { mode });
  await rename(pending, filename);
}

async function restore(filename, before, ...ownedValues) {
  const current = await readFile(filename, "utf8");
  if (ownedValues.includes(current)) await writeSource(filename, before);
  else if (current !== before) throw new Error("Concurrent source edit preserved in " + filename);
}

try {
  const options = { viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", colorScheme: "dark" };
  // Cave's fixture intercepts local daemon sockets. The specimen needs its Vite socket.
  const [specimenContext, caveContext] = await Promise.all([browser.newContext(options), browser.newContext(options)]);
  await Promise.all([specimenContext, caveContext].map(context => context.addInitScript(() => {
    Object.defineProperty(window, "__covenPreviewDocument", { value: crypto.randomUUID() });
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:first-use:suppressed", "1");
  })));
  const [specimen, cave] = await Promise.all([specimenContext.newPage(), caveContext.newPage()]);
  await installChatContext(cave);
  await cave.route("**/api/sessions/list**", route => route.fulfill({ json: { ok: true, sessions: [] } }));
  await cave.route("**/api/inbox/stream", route => route.fulfill({ contentType: "text/event-stream", body: ": idle\n\n" }));
  await Promise.all([
    specimen.goto(new URL("/#button", specimenOrigin).href),
    cave.goto(new URL("/", caveOrigin).href),
  ]);
  const specimenButton = specimen.locator('#button [role="tabpanel"] [data-slot="button"]:visible').first();
  const caveButton = cave.getByTestId("chat-main").getByRole("button", { name: "Tools", exact: true });
  // A cold Turbopack session can capture an early edit as its initial module
  // version. Prove that the tabs are receiving updates before measuring one.
  const attempts = [];
  const controls = [specimenButton, caveButton];
  const popoverToken = control => control.evaluate(el => getComputedStyle(el).getPropertyValue("--popover").trim());
  await Promise.all(controls.map(control => expect(control).toBeEnabled({ timeout: 30_000 })));
  // Each app paints its own menu surface, so each returns to its own value.
  const originalTokens = await Promise.all(controls.map(popoverToken));
  for (const [index, label] of readinessLabels.entries()) {
    if (label === "reconnected") await Promise.all([specimen.reload(), cave.reload()]);
    await Promise.all(controls.map(control => expect(control).toBeEnabled({ timeout: 30_000 })));
    if (await readFile(button, "utf8") !== beforeButton || await readFile(stylesheet, "utf8") !== beforeCss) {
      throw new Error("Concurrent source edit preserved during preview initialization");
    }
    let phase = "stylesheet update";
    const verifyTokens = values => Promise.all(controls.map((control, app) =>
      expect.poll(() => popoverToken(control), { timeout: 10_000 }).toBe(values[app]),
    ));
    try {
      await writeSource(stylesheet, readinessStyles[index]);
      await verifyTokens(controls.map(() => readinessTokens[index]));
      phase = "component update";
      await writeSource(button, readinessSources[index]);
      await Promise.all(controls.map(control =>
        expect(control).toHaveAttribute("data-link-readiness", label, { timeout: 10_000 }),
      ));
      phase = "stylesheet restoration";
      await restore(stylesheet, beforeCss, readinessStyles[index]);
      await verifyTokens(originalTokens);
      phase = "component restoration";
      await restore(button, beforeButton, readinessSources[index]);
      await Promise.all(controls.map(control =>
        expect(control).not.toHaveAttribute("data-link-readiness", /.+/, { timeout: 10_000 }),
      ));
      attempts.push({ label, observed: true });
      break;
    } catch (error) {
      attempts.push({ label, observed: false, phase });
      console.warn(`Linked preview readiness ${phase} missed on attempt "${label}".`);
      await Promise.all([restore(button, beforeButton, readinessSources[index]), restore(stylesheet, beforeCss, readinessStyles[index])]);
      if (index === readinessLabels.length - 1) throw error;
    }
  }
  const pages = [specimen, cave];
  const documentIds = () => Promise.all(pages.map(page => page.evaluate(() => window.__covenPreviewDocument)));
  const originalDocuments = await documentIds();
  const draft = cave.getByTestId("chat-main").getByRole("textbox", { name: "Message", exact: true });
  const savedDraft = "Keep this draft during the component update";
  await draft.fill(savedDraft);
  await caveButton.click();
  const portal = cave.locator('[data-slot="menu-surface"].composer-actions__panel:visible');
  await expect(portal).toBeVisible();

  async function capture(phase) {
    const readButton = locator => locator.evaluate(el => ({
      mark: el.getAttribute("data-contract-proof"),
      outline: getComputedStyle(el).outline,
      token: getComputedStyle(el).getPropertyValue("--popover").trim(),
    }));
    const result = {
      specimen: await readButton(specimenButton),
      cave: await readButton(caveButton),
      fill: await portal.evaluate(el => getComputedStyle(el).backgroundColor),
      portaled: await portal.evaluate(el => el.parentElement?.parentElement === document.body),
    };
    await Promise.all([specimen.screenshot({ path: path.join(output, phase + "-specimen.png") }), cave.screenshot({ path: path.join(output, phase + "-cave.png") })]);
    expect(await documentIds()).toEqual(originalDocuments);
    await expect(draft).toHaveValue(savedDraft);
    return result;
  }
  const baseline = await capture("before");
  expect(baseline.portaled).toBe(true);
  if (await readFile(button, "utf8") !== beforeButton || await readFile(stylesheet, "utf8") !== beforeCss) {
    throw new Error("Concurrent source edit preserved before the measured change");
  }
  await writeSource(button, afterButton);
  for (const control of [specimenButton, caveButton]) {
    await expect(control).toHaveAttribute("data-contract-proof", "true", { timeout: 30_000 });
    await expect(control).toHaveCSS("outline-style", "dashed");
  }
  await writeSource(stylesheet, afterCss);
  await Promise.all(controls.map(control =>
    expect.poll(() => popoverToken(control), { timeout: 30_000 }).toBe("#30485b"),
  ));
  await expect(portal).toHaveCSS("background-color", "rgb(48, 72, 91)", { timeout: 30_000 });
  const candidate = await capture("candidate");
  expect(candidate.specimen.token).toBe("#30485b");
  expect(candidate.cave.token).toBe("#30485b");
  await restore(button, beforeButton, afterButton);
  await expect(caveButton).not.toHaveAttribute("data-contract-proof", "true");
  await expect(specimenButton).not.toHaveAttribute("data-contract-proof", "true");
  await restore(stylesheet, beforeCss, afterCss);
  await Promise.all(controls.map((control, app) =>
    expect.poll(() => popoverToken(control), { timeout: 30_000 }).toBe(originalTokens[app]),
  ));
  await expect(portal).toHaveCSS("background-color", baseline.fill, { timeout: 30_000 });
  const restored = await capture("restored");
  expect(restored).toEqual(baseline);
  await writeFile(path.join(output, "live-update.json"), JSON.stringify({ readiness: attempts, baseline, candidate, restored }, null, 2) + "\n");
} finally {
  const results = await Promise.allSettled([restore(button, beforeButton, afterButton, ...readinessSources), restore(stylesheet, beforeCss, afterCss, ...readinessStyles), browser.close()]);
  await rm(staging, { recursive: true, force: true });
  for (const result of results) if (result.status === "rejected") throw result.reason;
}
