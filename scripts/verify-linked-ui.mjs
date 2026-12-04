import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";

const [upstream, specimenOrigin, caveOrigin, output] = process.argv.slice(2);
if (!output) throw new Error("Usage: node scripts/verify-linked-ui.mjs <disposable-ui-worktree> <specimen-origin> <cave-origin> <evidence-directory>");
const button = path.resolve(upstream, "packages/ui/src/components/ui/button.tsx");
const stylesheet = path.resolve(upstream, "packages/ui/src/styles/coven.css");
const beforeButton = await readFile(button, "utf8");
const beforeCss = await readFile(stylesheet, "utf8");
const afterButton = beforeButton.replace('data-slot="button"', 'data-slot="button" data-contract-proof="true" style={{ outline: "3px dashed magenta" }}');
const afterCss = beforeCss.replace(/(:root\[data-theme="coven"\]\[data-mode="dark"\]\s*\{[^}]*?--popover:\s*)[^;]+/, "$1#30485b");
if (beforeButton === afterButton || beforeCss === afterCss) throw new Error("The probe needs a distinct button and dark surface value");
const readinessLabels = ["first", "second", "reconnected"];
const readinessStyles = readinessLabels.map(label => beforeCss + `\n:root { --coven-link-readiness: ${label}; }\n`);
const readinessSources = readinessLabels.map(label =>
  beforeButton.replace('data-slot="button"', `data-slot="button" data-link-readiness="${label}"`),
);
await mkdir(output, { recursive: true });
const browser = await chromium.launch();

async function restore(filename, before, ...ownedValues) {
  const current = await readFile(filename, "utf8");
  if (ownedValues.includes(current)) await writeFile(filename, before);
  else if (current !== before) throw new Error("Concurrent source edit preserved in " + filename);
}

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", colorScheme: "dark" });
  await context.addInitScript(() => {
    Object.defineProperty(window, "__covenPreviewDocument", { value: crypto.randomUUID() });
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:first-use:suppressed", "1");
  });
  const [specimen, cave] = await Promise.all([context.newPage(), context.newPage()]);
  await Promise.all([
    specimen.goto(new URL("/#button", specimenOrigin).href),
    cave.goto(new URL("/?mode=home&demo=1", caveOrigin).href),
  ]);
  const specimenButton = specimen.locator('#button [role="tabpanel"] [data-slot="button"]:visible').first();
  const caveButton = cave.getByRole("button", { name: "Composer actions" }).first();
  // A cold Turbopack session can capture an early edit as its initial module
  // version. Prove that the tabs are receiving updates before measuring one.
  const attempts = [];
  const controls = [specimenButton, caveButton];
  const cssReadiness = control => control.evaluate(el => getComputedStyle(el).getPropertyValue("--coven-link-readiness").trim());
  let previousSource = beforeButton;
  let previousStyles = beforeCss;
  for (const [index, label] of readinessLabels.entries()) {
    if (label === "reconnected") await cave.reload();
    if (await readFile(button, "utf8") !== previousSource || await readFile(stylesheet, "utf8") !== previousStyles) {
      throw new Error("Concurrent source edit preserved during preview initialization");
    }
    previousSource = readinessSources[index];
    previousStyles = readinessStyles[index];
    await Promise.all([writeFile(button, previousSource), writeFile(stylesheet, previousStyles)]);
    try {
      await Promise.all(controls.flatMap(control => [
        expect(control).toHaveAttribute("data-link-readiness", label, { timeout: 10_000 }),
        expect.poll(() => cssReadiness(control), { timeout: 10_000 }).toBe(label),
      ]));
      attempts.push({ label, observed: true });
      break;
    } catch (error) {
      attempts.push({ label, observed: false });
      console.warn(`Linked preview readiness marker "${label}" did not reach both pages.`);
      if (index === readinessSources.length - 1) throw error;
    }
  }
  await Promise.all([restore(button, beforeButton, previousSource), restore(stylesheet, beforeCss, previousStyles)]);
  for (const control of controls) {
    await expect.poll(() => cssReadiness(control), { timeout: 30_000 }).toBe("");
    await expect(control).not.toHaveAttribute("data-link-readiness", /.+/, { timeout: 30_000 });
  }
  const pages = [specimen, cave];
  const documentIds = () => Promise.all(pages.map(page => page.evaluate(() => window.__covenPreviewDocument)));
  const originalDocuments = await documentIds();
  await caveButton.click();
  const portal = cave.locator('[data-slot="menu-surface"].composer-plus__panel:visible');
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
    return result;
  }
  const baseline = await capture("before");
  expect(baseline.portaled).toBe(true);
  if (await readFile(button, "utf8") !== beforeButton || await readFile(stylesheet, "utf8") !== beforeCss) {
    throw new Error("Concurrent source edit preserved before the measured change");
  }
  await writeFile(button, afterButton);
  await writeFile(stylesheet, afterCss);
  for (const control of [specimenButton, caveButton]) {
    await expect(control).toHaveAttribute("data-contract-proof", "true", { timeout: 30_000 });
    await expect(control).toHaveCSS("outline-style", "dashed");
  }
  await expect(portal).toHaveCSS("background-color", "rgb(48, 72, 91)", { timeout: 30_000 });
  const candidate = await capture("candidate");
  expect(candidate.specimen.token).toBe("#30485b");
  expect(candidate.cave.token).toBe("#30485b");
  await restore(button, beforeButton, afterButton);
  await restore(stylesheet, beforeCss, afterCss);
  await expect(caveButton).not.toHaveAttribute("data-contract-proof", "true");
  await expect(specimenButton).not.toHaveAttribute("data-contract-proof", "true");
  await expect(portal).toHaveCSS("background-color", baseline.fill, { timeout: 30_000 });
  const restored = await capture("restored");
  expect(restored).toEqual(baseline);
  await writeFile(path.join(output, "live-update.json"), JSON.stringify({ readiness: attempts, baseline, candidate, restored }, null, 2) + "\n");
} finally {
  const results = await Promise.allSettled([restore(button, beforeButton, afterButton, ...readinessSources), restore(stylesheet, beforeCss, afterCss, ...readinessStyles), browser.close()]);
  for (const result of results) if (result.status === "rejected") throw result.reason;
}
