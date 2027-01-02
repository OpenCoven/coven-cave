import { expect, test } from "@playwright/test";
import { openMemoriesFixture } from "./fixtures/memories";
import { installChatContext } from "./chat-context-fixture";
import { createDefaultPreferences } from "../src/lib/preferences-schema";
import { THEME_IDS } from "../src/lib/theme-palettes";

test.use({ serviceWorkers: "block" });

test("the packed composer retains named palettes, local fonts and body portal focus", async ({ page, isMobile }, info) => {
  const renderingErrors: string[] = [];
  page.on("pageerror", error => renderingErrors.push(error.message));
  page.on("console", event => {
    if (event.type() === "error" && /hydration|server rendered HTML|invalid hook call|encountered a script tag/i.test(event.text())) renderingErrors.push(event.text());
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await installChatContext(page);
  await page.route("**/api/sessions/list**", route => route.fulfill({ json: { ok: true, sessions: [] } }));
  await page.goto("/");
  if (isMobile) await page.getByRole("button", { name: "New session", exact: true }).click();
  const composer = page.getByTestId("chat-main").locator(".cave-composer-panel:visible");
  await expect(composer).toBeVisible({ timeout: 45_000 });
  const trigger = composer.getByRole("button", { name: "Tools", exact: true });
  // This class comes from the installed TabsTrigger. Read its name from the
  // rendered control so the test source cannot seed the Tailwind scanner.
  const activeTab = page.getByRole("tablist", { name: "Composer mode" }).getByRole("tab", { selected: true });
  const hasPackedUtilities = await activeTab.evaluate(el => {
    const utility = [...el.classList].find(name => name.startsWith("data-active:shadow-") && name.includes("--elevation-1"));
    if (!utility) return false;
    const selector = "." + CSS.escape(utility);
    const containsRule = (rules: CSSRuleList): boolean => Array.from(rules).some(rule =>
      (rule instanceof CSSStyleRule && rule.selectorText.includes(selector) && rule.cssText.includes("box-shadow")) ||
      ("cssRules" in rule && containsRule((rule as CSSGroupingRule).cssRules)));
    return [...document.styleSheets].some(sheet => containsRule(sheet.cssRules));
  });
  expect(hasPackedUtilities, "the installed tabs component contributes its active elevation utility").toBe(true);
  await trigger.click();
  const menu = page.locator('[data-slot="menu-surface"].composer-actions__panel:visible');
  await expect(menu).toBeVisible();
  const samples: Array<{ theme?: string; mode?: string; fill: string }> = [];
  for (const theme of THEME_IDS) {
    for (const mode of ["light", "dark"]) {
      // Preference hydration can finish while the first palette is being sampled.
      await expect(async () => {
        const sample = await menu.evaluate(async (el, state) => {
          const root = document.documentElement;
          root.dataset.theme = state.theme;
          root.dataset.mode = state.mode;
          // WebKit applies the new token to composited portal paint on the next frame.
          await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
          await document.fonts.ready;
          const style = getComputedStyle(el);
          const surface = document.createElement("span");
          surface.style.backgroundColor = "var(--popover)";
          el.append(surface);
          const expectedFill = getComputedStyle(surface).backgroundColor;
          surface.remove();
          const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
          const luminance = (token: string) => {
            const paint = style.getPropertyValue(token).trim();
            if (!CSS.supports("color", paint)) throw new Error(`Missing color for ${token}`);
            canvas.fillStyle = paint;
            canvas.fillRect(0, 0, 1, 1);
            const [r, g, b] = Array.from(canvas.getImageData(0, 0, 1, 1).data, byte => {
              const c = byte / 255;
              return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          };
          const ink = luminance("--primary-foreground");
          const hover = luminance("--oc-action-hover");
          const bodyStyle = getComputedStyle(document.body);
          // Next serves script-specific subsets as separate font families. Check
          // the primary face for the actual label, without demanding every script.
          const primaryFont = "400 14px " + bodyStyle.fontFamily.split(",")[0];
          const faces = await document.fonts.load(primaryFont, "Chat");
          return {
            theme: root.dataset.theme,
            mode: root.dataset.mode,
            primaryHoverContrast: (Math.max(ink, hover) + 0.05) / (Math.min(ink, hover) + 0.05),
            portal: el.parentElement?.parentElement === document.body,
            fill: style.backgroundColor,
            expectedFill,
            ink: style.color,
            radius: style.borderRadius,
            fonts: bodyStyle.fontFamily,
            textAvailable: faces.some(face => face.status === "loaded") && document.fonts.check(primaryFont, "Chat"),
            reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
          };
        }, { theme, mode });
        expect([sample.theme, sample.mode]).toEqual([theme, mode]);
        expect(sample.primaryHoverContrast, `${theme} ${mode} primary hover`).toBeGreaterThanOrEqual(4.5);
        expect(sample.portal).toBe(true);
        expect(sample.fill, `${theme} ${mode} menu surface`).toBe(sample.expectedFill);
        expect(sample.fill).not.toBe("rgba(0, 0, 0, 0)");
        expect(sample.fill).not.toBe(sample.ink);
        expect(sample.textAvailable).toBe(true);
        expect(sample.reducedMotion).toBe(true);
        samples.push(sample);
      }).toPass({ timeout: 5000 });
    }
  }
  const coven = samples.filter(s => s.theme === "coven");
  expect(coven[0].fill).not.toBe(coven[1].fill);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
  expect(renderingErrors).toEqual([]);
  await info.attach("theme-samples", { body: JSON.stringify(samples, null, 2), contentType: "application/json" });
});

// The package's Coven sheet loads after Cave's and still ships older colours, so
// only a browser can say which palette wins (issue 7180).
test("the Coven theme paints the OpenCoven UI v2 canon in both modes", async ({ page }) => {
  await installChatContext(page);
  await page.goto("/?mode=chat", { waitUntil: "domcontentloaded" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "coven");
  const canon = {
    dark: {
      "--background": "#131313", "--card": "#1b1b1b", "--popover": "#1b1b1b", "--secondary": "#232323", "--accent": "#2c2c2c",
      "--foreground": "#f1eff4", "--muted-foreground": "#c0bbc7", "--text-muted": "#9c97a4", "--border": "#333333", "--input": "#747474",
      "--accent-presence": "#b3a7e6", "--oc-action-hover": "#c5bcef", "--ring-focus": "#c9bff2", "--presence": "#a99de0",
      "--color-success": "#93e0b0", "--color-warning": "#f3cd7c", "--color-danger": "#ffb1a8",
    },
    // Light subtle text is a touch darker than the canon; coven-canon-palette.test.ts says why.
    light: {
      "--background": "#f7f6f8", "--card": "#ffffff", "--popover": "#ffffff", "--secondary": "#f0eef2", "--accent": "#e6e1ee",
      "--foreground": "#1c1a21", "--muted-foreground": "#56515d", "--text-muted": "#65606c", "--border": "#dedae3", "--input": "#8a8493",
      "--accent-presence": "#5d4d9f", "--oc-action-hover": "#4d3f88", "--ring-focus": "#5d4d9f", "--presence": "#8a7dc6",
      "--color-success": "#17683a", "--color-warning": "#6e4a00", "--color-danger": "#8a1c1c",
    },
  };
  for (const mode of ["dark", "light"] as const) {
    // Preference hydration can finish while the palette is being sampled.
    await expect(async () => {
      const painted = await page.evaluate(([mode, tokens]) => {
        document.documentElement.dataset.mode = mode;
        const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
        return Object.fromEntries(tokens.map(token => {
          context.clearRect(0, 0, 1, 1);
          context.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
          context.fillRect(0, 0, 1, 1);
          const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
          return [token, "#" + [r, g, b].map(channel => channel.toString(16).padStart(2, "0")).join("")];
        }));
      }, [mode, Object.keys(canon[mode])] as const);
      expect(painted, mode).toEqual(canon[mode]);
    }).toPass({ timeout: 10_000 });
  }
});

// Chromium drops the hue of a low-chroma colour it converts to oklch, so a mix
// of two neutrals written as hex comes out pink. Written as oklch they keep it.
test("Coven's neutrals mix to graphite, never pink", async ({ page }) => {
  await installChatContext(page);
  await page.goto("/?mode=chat", { waitUntil: "domcontentloaded" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "coven");
  const warm = await page.evaluate(() => {
    const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const probe = document.body.appendChild(document.createElement("i"));
    const pairs = ["--bg-base", "--bg-panel", "--bg-elevated", "--bg-hover"].flatMap(ground =>
      ["--foreground", "--text-secondary", "--text-muted", "--border-hairline", "--border-strong"].map(ink => [ground, ink]));
    const found: string[] = [];
    for (const mode of ["dark", "light"]) {
      document.documentElement.dataset.mode = mode;
      for (const [ground, ink] of pairs) for (const share of [10, 30, 60]) {
        probe.style.color = `color-mix(in oklch, var(${ink}) ${share}%, var(${ground}))`;
        context.fillStyle = getComputedStyle(probe).color;
        context.fillRect(0, 0, 1, 1);
        const [red, , blue] = context.getImageData(0, 0, 1, 1).data;
        if (red > blue) found.push(`${mode}: ${share}% ${ink} on ${ground} is ${red - blue} redder than blue`);
      }
    }
    probe.remove();
    return found;
  });
  expect(warm).toEqual([]);
});

// The canon keeps its third surface for selected and hovered things (issue
// 7180). An accent tint over it would take the rail's small text below 4.5:1.
test("chats in the rail rest on Coven's quiet fill, and wear the selected one when pointed at or open", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones open on the full chat list, not the rail");
  await installChatContext(page);
  await page.goto("/?mode=chat", { waitUntil: "domcontentloaded" });
  const row = page.locator(".workspace-sidebar .cnav__thread:not(.is-active):visible").first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  for (const mode of ["dark", "light"] as const) {
    const [quiet, selected] = await page.evaluate(mode => {
      document.documentElement.dataset.mode = mode;
      const probe = document.body.appendChild(document.createElement("i"));
      const fills = ["--bg-elevated", "--bg-hover"].map(token => {
        probe.style.backgroundColor = `var(${token})`;
        return getComputedStyle(probe).backgroundColor;
      });
      probe.remove();
      return fills;
    }, mode);
    expect(quiet, mode).not.toBe(selected);
    await page.mouse.move(0, 0);
    await expect(row, mode).toHaveCSS("background-color", quiet);
    await row.hover();
    await expect(row, `${mode}, pointed at`).toHaveCSS("background-color", selected);
  }
  await row.locator(".cnav__thread-main").click();
  const open = page.locator(".workspace-sidebar .cnav__thread.is-active:visible").first();
  await page.mouse.move(0, 0);
  const selected = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.backgroundColor = "var(--bg-hover)";
    const fill = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return fill;
  });
  await expect(open, "open").toHaveCSS("background-color", selected);
});

test("a state colour keeps its hue when it tints one of Coven's surfaces", async ({ page }) => {
  await installChatContext(page);
  await page.goto("/?mode=chat", { waitUntil: "domcontentloaded" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "coven");
  const drifted = await page.evaluate(() => {
    const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const probe = document.body.appendChild(document.createElement("i"));
    const paint = (color: string) => {
      probe.style.color = color;
      context.fillStyle = getComputedStyle(probe).color;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data];
    };
    const found: string[] = [];
    for (const mode of ["dark", "light"]) {
      document.documentElement.dataset.mode = mode;
      // The tint recipe: a faint fill on a surface, a stronger border on the hairline.
      for (const [ground, share] of [["--bg-base", 12], ["--bg-raised", 12], ["--bg-elevated", 12], ["--border-hairline", 38]] as const) {
        const mix = (state: string) => paint(`color-mix(in oklab, var(--color-${state}) ${share}%, var(${ground}))`);
        const [danger, warning, success] = ["danger", "warning", "success"].map(mix);
        if (danger[0] <= danger[2]) found.push(`${mode} danger ${share}% on ${ground}: ${danger.slice(0, 3)}`);
        if (warning[0] <= warning[2]) found.push(`${mode} warning ${share}% on ${ground}: ${warning.slice(0, 3)}`);
        if (success[1] <= success[0] || success[1] <= success[2]) found.push(`${mode} success ${share}% on ${ground}: ${success.slice(0, 3)}`);
      }
    }
    probe.remove();
    return found;
  });
  expect(drifted).toEqual([]);
});

test("editing one colour of the Coven theme leaves its state and chart colours alone", async ({ page }) => {
  await installChatContext(page);
  const prefs = createDefaultPreferences(true);
  type SavedTheme = { custom?: { cssVars?: Record<string, Record<string, string>> } };
  let saved: SavedTheme | undefined;
  await page.route("**/api/preferences", async route => {
    if (route.request().method() === "PATCH") {
      const theme = route.request().postDataJSON().appearance?.theme;
      if (theme) saved = theme;
      Object.assign(prefs.appearance.theme, theme);
    }
    await route.fulfill({ json: { ok: true, preferences: prefs } });
  });
  // The edit is also published to the server's own theme file, where it would
  // outlive this test and change the theme under the next one.
  await page.route("**/api/theme**", route => route.fulfill({ json: { ok: true, theme: null } }));
  await page.goto("/settings#appearance", { waitUntil: "domcontentloaded" });
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-theme", "coven");
  await page.getByRole("tab", { name: "Colors", exact: true }).click({ timeout: 30_000 });
  const pick = page.getByRole("button", { name: "Pick Muted text color" });
  await expect(pick).toBeVisible();
  const paint = () => page.evaluate(() => {
    const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const probe = document.body.appendChild(document.createElement("i"));
    const colours = ["--color-success", "--color-warning", "--color-danger", "--chart-1", "--chart-2", "--chart-3", "--chart-4", "--chart-5"].map(token => {
      probe.style.color = `var(${token})`;
      context.fillStyle = getComputedStyle(probe).color;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
    });
    probe.remove();
    return { state: colours.slice(0, 3), charts: colours.slice(3) };
  });
  const before = await paint();
  await pick.click();
  const hex = page.getByRole("textbox", { name: "Hex color value" });
  await hex.fill("#8f8a99");
  await hex.press("Enter");
  await page.keyboard.press("Escape");
  await expect(html).toHaveAttribute("data-theme", "custom");
  const after = await paint();
  expect(after.state).toEqual(before.state);
  // An edited theme is saved as sRGB hex, which rounds the charts' wide-gamut
  // inputs by a few steps. Mixing them from Coven's inks would move them by 99.
  const moved = after.charts.flatMap((colour, slot) => colour.map((channel, i) => Math.abs(channel - before.charts[slot][i])));
  expect(Math.max(...moved)).toBeLessThanOrEqual(8);
  // Both modes are saved with the edit, so switching later keeps them too.
  await expect.poll(() => saved?.custom?.cssVars?.light?.["--color-warning"]).toBe("#6e4a00");
  expect(saved?.custom?.cssVars?.dark?.["--color-warning"]).toBe("#f3cd7c");
});

test("Chat task pages preserve keyboard focus at both ends @canonical-chat-pager", async ({ page, isMobile }, info) => {
  await installChatContext(page);
  const now = new Date().toISOString();
  const cards = Array.from({ length: 5 }, (_, index) => ({
    id: `pager-${index}`, title: `Review task ${index + 1}`, status: "inbox",
    priority: "medium", familiarId: "cody", projectId: null, cwd: null, createdAt: now, updatedAt: now,
  }));
  await page.route("**/api/board**", route => route.fulfill({ json: { ok: true, cards } }));
  await page.route("**/api/sessions/list**", route => route.fulfill({ json: { ok: true, sessions: [] } }));
  await page.goto("/?mode=chat");
  if (isMobile) await page.getByRole("button", { name: "New session", exact: true }).click();

  const dashboard = page.getByTestId("chat-main").getByTestId("chat-new-dashboard");
  const pager = dashboard.getByRole("group", { name: "Tasks pages" });
  const next = pager.getByRole("button", { name: "Next start-from page" });
  const previous = pager.getByRole("button", { name: "Previous start-from page" });
  // One list is not a choice, so it is a named group and not a tab (#7312).
  const deck = dashboard.getByRole("group", { name: "Tasks", exact: true });
  await expect(previous).toBeDisabled();
  await expect(next).toHaveAttribute("data-slot", "button");
  const first = await deck.innerText();

  await next.focus();
  await page.keyboard.press("Enter");
  await expect(pager).toContainText("2 / 2");
  await expect(deck).not.toHaveText(first, { useInnerText: true });
  await expect(next).toBeDisabled();
  await expect(previous).toBeFocused();
  await page.keyboard.press("Space");
  await expect(previous).toBeDisabled();
  await expect(next).toBeFocused();
  await expect(deck).toHaveText(first, { useInnerText: true });
  await pager.screenshot({ path: info.outputPath("start-from-pager.png") });
});

test("transcript search keeps its filters, hit navigation and composer draft @canonical-transcript-find", async ({ page }, info) => {
  await installChatContext(page);
  await page.goto("/?mode=chat");
  await expect(page.locator(".chat-surface")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:agents-open-session", {
    detail: { sessionId: "context-a", familiarId: "cody" },
  })));
  const chat = page.getByTestId("chat-main");
  await expect(chat.locator('[data-turn-id="context-a-999"]')).toBeAttached();
  const composer = chat.getByRole("textbox", { name: "Message", exact: true });
  await composer.fill("Keep this draft");
  await composer.press("ControlOrMeta+f");
  const search = chat.getByRole("search", { name: "Find in conversation" });
  const query = search.getByRole("searchbox", { name: "Find in conversation" });
  await expect(query).toBeFocused();
  await expect(query.locator("..")).toHaveAttribute("data-slot", "search-field");
  await query.fill("context-a message");
  const next = search.getByRole("button", { name: "Next match" });
  await expect(search.getByRole("list", { name: "Search results" }).getByRole("button").first()).toHaveAttribute("data-slot", "button");
  await next.click();
  await expect(search.locator("[aria-live=polite]")).toHaveText("2/1000");
  await query.press("Shift+Enter");
  await expect(search.locator("[aria-live=polite]")).toHaveText("1/1000");

  const options = search.getByRole("group", { name: "Match options" });
  const matchCase = options.getByRole("button", { name: "Match case" });
  await matchCase.click();
  await expect(matchCase).toHaveAttribute("aria-pressed", "true");
  await query.fill("CONTEXT-A MESSAGE");
  await expect(next).toBeDisabled();
  await search.getByRole("status").getByRole("button", { name: "Match case" }).click();
  await expect(next).toBeEnabled();
  const word = options.getByRole("button", { name: "Whole word" });
  await word.click();
  await expect(word).toHaveAttribute("aria-pressed", "true");
  const controls = search.getByRole("group", { name: /^Match (options|navigation)$/ }).getByRole("button");
  const sizes = await controls.evaluateAll(elements => elements.map(element => element.getBoundingClientRect().toJSON()));
  expect(sizes).toHaveLength(5);
  const coarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
  for (const rect of sizes) {
    expect(rect.x).toBeGreaterThanOrEqual(0);
    expect(rect.right).toBeLessThanOrEqual(page.viewportSize()!.width);
    if (coarse) {
      expect(Math.min(rect.height, rect.width)).toBeGreaterThanOrEqual(44);
    }
  }
  for (const control of [query, search.getByRole("button", { name: "Later matches" })]) {
    await expect.poll(() => control.evaluate(element => {
      const box = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    })).toBe(true);
  }
  await search.screenshot({ path: info.outputPath("transcript-search.png"), animations: "disabled" });
  await word.press("Escape");
  await expect(search).toHaveCount(0);
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue("Keep this draft");
});

test.describe("Canvas sketch composer", () => {
  // WebKit must send intercepted saves through Playwright for this offline fixture.
  test.use({ serviceWorkers: "block" });

  test("Canvas suggestions, code drafts and save recovery survive shared controls @canonical-canvas-draft", async ({ page }, info) => {
    await page.addInitScript(() => {
      localStorage.setItem("cave:active-familiar", "nova");
      localStorage.setItem("cave:onboarding:dismissed", "1");
      localStorage.setItem("cave:first-use:suppressed", "1");
    });
    await page.route("**/api/familiars**", route => route.fulfill({ json: { ok: true, familiars: [{ id: "nova", display_name: "Nova", status: "active", harness: "codex" }] } }));
    await page.route("**/api/sessions/list**", route => route.fulfill({ json: { ok: true, sessions: [] } }));
    const writes: { id: string; title: string; code: string; createdAt: string }[] = [];
    let confirm!: () => void;
    const held = new Promise<void>(resolve => { confirm = resolve; });
    await page.route("**/api/canvas", async route => {
      if (route.request().method() === "GET") return route.fulfill({ json: { ok: true, artifacts: [], positions: {} } });
      const { artifact, expectedAbsent } = route.request().postDataJSON();
      expect(expectedAbsent).toBe(true);
      writes.push(artifact);
      if (writes.length === 1) return route.fulfill({ status: 503, json: { ok: false } });
      if (writes.length === 2) await held;
      return route.fulfill({ json: { ok: true, artifacts: [artifact], savedId: artifact.id } });
    });
    await page.goto("/?mode=canvas");
    await page.getByRole("button", { name: "New sketch", exact: true }).first().click();
    const tile = page.locator(".chat-canvas-add--expanded");
    const suggestion = tile.getByRole("button", { name: "Use starting suggestion: A pricing page with three plans" });
    const create = tile.getByRole("button", { name: "Create preview", exact: true });
    await expect(create).toBeDisabled();
    await suggestion.press("Enter");
    const description = tile.locator("textarea");
    await expect(description).toHaveValue("A pricing page with three plans");
    await expect(description).toBeFocused();
    await expect(suggestion).toHaveAttribute("data-slot", "button");
    await expect(create).toHaveAttribute("data-variant", "primary");
    const bounds = await tile.boundingBox();
    const primaryBounds = await create.boundingBox();
    const suggestionBounds = await suggestion.boundingBox();
    expect(primaryBounds!.x + primaryBounds!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width + 1);
    const touch = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
    expect(suggestionBounds!.height).toBeGreaterThanOrEqual(touch ? 44 : 24);
    await tile.screenshot({ path: info.outputPath("sketch-composer.png"), animations: "disabled" });
    const source = tile.getByRole("button", { name: "Start from code" });
    await source.press("Enter");
    await expect(page.getByRole("menu", { name: "Start from code" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(source).toBeFocused();
    await source.click();
    await page.getByRole("menuitem", { name: /Paste code/ }).click();
    const code = tile.getByRole("textbox", { name: "Paste sketch code" });
    const title = tile.getByRole("textbox", { name: "Sketch title" });
    const save = tile.getByRole("button", { name: "Add to Canvas" });
    await expect(save).toBeDisabled();
    await code.fill("<main>Sketch</main>");
    await title.fill("First sketch");
    await tile.getByRole("button", { name: "Back to description" }).click();
    await expect(description).toHaveValue("A pricing page with three plans");
    await source.click();
    await page.getByRole("menuitem", { name: /Paste code/ }).click();
    await expect(code).toHaveValue("<main>Sketch</main>");
    await save.click();
    await expect(tile.getByRole("alert")).toHaveText("Couldn’t save this code to Canvas. Try again.");
    await save.press("Enter");
    try {
      await expect(tile.getByRole("button", { name: "Saving…" })).toBeDisabled();
      await title.fill("Edited during save");
    } finally {
      confirm();
    }
    await expect(save).toBeEnabled();
    await expect(title).toHaveValue("Edited during save");
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual(writes[0]);
    await save.click();
    await expect(tile).toHaveCount(0);
    expect(writes).toHaveLength(3);
    expect(writes[2].id).not.toBe(writes[0].id);
    expect(writes[2].title).toBe("Edited during save");
  });
});

test("familiar analytics keeps session paging labelled and bounded @canonical-labelled-action", async ({ page }, info) => {
  const now = Date.now();
  const sessions = Array.from({ length: 7 }, (_, index) => ({
    id: `audit-${index}`, title: `Audit conversation ${index}`, familiarId: "sage",
    harness: "codex", status: "completed", origin: "chat", exit_code: 0,
    created_at: new Date(now - (index + 1) * 60_000).toISOString(),
    updated_at: new Date(now - index * 60_000).toISOString(),
  }));
  await page.route("**/api/familiars", route => route.fulfill({ json: { ok: true, familiars: [
    { id: "sage", display_name: "Sage", role: "Scribe", status: "active", icon: "ph:sparkle" },
  ] } }));
  await page.route("**/api/sessions/list?**", route => route.fulfill({ json: { ok: true, sessions } }));
  await page.goto("/dashboard/familiars/sage/analytics");
  await page.getByRole("tab", { name: /^Sessions/ }).click();
  const previous = page.getByRole("button", { name: "Previous page of sessions" });
  const next = page.getByRole("button", { name: "Next page of sessions" });
  await expect(previous).toHaveAttribute("data-slot", "button");
  await expect(previous).toHaveText("Prev");
  await expect(previous).toBeDisabled();
  await expect(next).toHaveText("Next");
  await next.press("Enter");
  await expect(next).toBeDisabled();
  await expect(previous).toBeEnabled();
  await expect(page.locator(".fa-pager__label")).toHaveText("2 / 2");
  await previous.click();
  await expect(previous).toBeDisabled();
  await expect(next).toBeEnabled();
  await page.locator(".fa-pager").screenshot({ path: info.outputPath("session-pager.png"), animations: "disabled" });
});

test("corner radius follows a saved preference that arrives after Settings opens", async ({ page }) => {
  const saved = createDefaultPreferences(true);
  saved.appearance.cornerRadius = "sharp";
  const ready = Promise.withResolvers<void>();
  await page.route("**/api/preferences", async route => {
    await ready.promise;
    await route.fulfill({ json: { ok: true, preferences: saved } });
  });
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:active-familiar", "nova");
  });
  const group = page.getByRole("group", { name: "Corner radius", exact: true });
  try {
    await page.goto("/settings#appearance", { waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: "Interface", exact: true }).click();
    await expect(group.getByRole("button", { name: "Corner radius: Default" })).toHaveAttribute("aria-pressed", "true");
  } finally {
    ready.resolve();
  }
  await expect(group.getByRole("button", { name: "Corner radius: Sharp" })).toHaveAttribute("aria-pressed", "true");
  await expect(group).toHaveCSS("border-top-left-radius", "2px");
});

test("reading and corner radius preferences replay after another tab saves them", async ({ page }) => {
  const preferences = [
    ["cave:reading-leading", "relaxed", "normal", "--cave-reading-leading", "2"],
    ["cave:reading-tracking", "wide", "normal", "--cave-reading-tracking", "0.02em"],
    ["cave:reading-align", "justify", "left", "--cave-reading-align", "justify"],
    ["cave:reading-width", "narrow", "full", "--cave-reading-width", "50ch"],
    ["cave:reading-weight", "light", "normal", "--cave-reading-weight", "300"],
    ["cave:reading-hyphens", "on", "off", "--cave-reading-hyphens", "auto"],
    ["cave:corner-radius", "sharp", "default", "--radius-control", "2px"],
  ];
  await page.route("**/api/preferences", route => route.fulfill({ status: 503, json: { ok: false } }));
  await page.goto("/settings#appearance", { waitUntil: "domcontentloaded" });
  await page.getByRole("tab", { name: "Interface", exact: true }).click();
  await expect(page.getByRole("group", { name: "Corner radius", exact: true })).toBeVisible();
  const readOverrides = () => page.evaluate(names =>
    names.map(name => document.documentElement.style.getPropertyValue(name)),
    preferences.map(([, , , name]) => name),
  );
  await expect.poll(readOverrides).toEqual(preferences.map(() => ""));

  const writer = await page.context().newPage();
  try {
    await writer.route("**/test-appearance-storage", route =>
      route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Appearance storage fixture</title>" }),
    );
    await writer.goto(new URL("/test-appearance-storage", page.url()).href);
    await writer.evaluate(values => {
      for (const [key, value] of values) localStorage.setItem(key, value);
    }, preferences);
    await expect.poll(readOverrides).toEqual(preferences.map(([, , , , value]) => value));
    await writer.evaluate(values => {
      for (const [key, , fallback] of values) localStorage.setItem(key, fallback);
    }, preferences);
    await expect.poll(readOverrides).toEqual(preferences.map(() => ""));
  } finally {
    await writer.close();
  }
});

test("Backdrop saves slider edits and profile axes wait for Save changes", async ({ page }) => {
  const preferences = createDefaultPreferences(true);
  Object.assign(preferences.appearance.theme, { id: "claymorphism", modePreference: "light", resolvedMode: "light" });
  Object.assign(preferences.appearance.backdrop, { enabled: true, style: "waves", intensity: 40 });
  await page.route("**/api/preferences", async route => {
    if (route.request().method() === "PATCH") {
      Object.assign(preferences.appearance.backdrop, route.request().postDataJSON().appearance?.backdrop);
    }
    await route.fulfill({ json: { ok: true, preferences } });
  });
  const profile = { firstName: "Nova", links: [], personality: { type: "INTJ", tuned: false, axes: { ei: 75, sn: 25, tf: 25, jp: 25 } } };
  let profileWrites = 0;
  await page.route("**/api/profile", async route => {
    if (route.request().method() === "PATCH") {
      profileWrites++;
      Object.assign(profile, route.request().postDataJSON());
    }
    await route.fulfill({ json: { ok: true, profile, avatar: { present: false } } });
  });
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:active-familiar", "nova");
  });
  await page.goto("/settings#appearance");
  const intensity = page.getByRole("slider", { name: "Backdrop intensity" });
  await expect(intensity).toHaveAttribute("data-slot", "range-input");
  await expect(intensity).toHaveValue("40");
  await intensity.focus();
  await intensity.press("ArrowRight");
  await expect.poll(() => preferences.appearance.backdrop.intensity).toBe(41);
  await page.reload();
  await expect(intensity).toHaveValue("41");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "claymorphism");
  await expect(page.locator("html")).toHaveAttribute("data-mode", "light");
  const accent = await intensity.evaluate(el => {
    const reference = document.createElement("span");
    reference.style.color = "var(--presence)";
    el.after(reference);
    const color = getComputedStyle(reference).color;
    reference.remove();
    return color;
  });
  await expect(intensity).toHaveCSS("accent-color", accent);

  await page.goto("/settings#profile");
  await page.getByRole("button", { name: "Fine-tune axes" }).click();
  const axis = page.getByRole("slider", { name: "Extraversion to Introversion" });
  await expect(axis).toHaveAttribute("data-slot", "range-input");
  const before = Number(await axis.inputValue());
  await axis.focus();
  await axis.press("ArrowLeft");
  await expect(axis).toHaveValue(String(before - 1));
  expect(profileWrites).toBe(0);
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect.poll(() => profileWrites).toBe(1);
  expect(profile.personality.axes.ei).toBe(before - 1);
});

test("notification actions share the canonical button and restore row focus @canonical-notification-actions", async ({ page, isMobile }, info) => {
  const now = new Date().toISOString();
  const title = "Review the new workspace";
  const items = [{ id: "review", title, kind: "agent", status: "fired", source: "system", createdAt: now, updatedAt: now, firedAt: now, readAt: null, recurrence: { type: "none" } }];
  await installChatContext(page);
  await page.route("**/api/inbox", route => route.fulfill({ json: { ok: true, items } }));
  await page.route("**/api/inbox/stream", route => route.fulfill({
    contentType: "text/event-stream",
    body: `data: ${JSON.stringify({ type: "snapshot", items })}\n\n`,
  }));
  // Routines holds the bell on desktop; phones keep it in the top bar.
  await page.goto("/?mode=inbox");
  await page.locator(".notification-bell__trigger:visible").click();
  const panel = page.getByRole("dialog", { name: "Notifications", exact: true });
  const row = panel.getByRole("listitem").filter({ hasText: title });
  const more = row.getByRole("button", { name: `More actions: ${title}` });
  const snooze = row.getByRole("button", { name: `Snooze: ${title}` });
  if (isMobile) {
    await more.click();
    const actions = row.getByRole("group", { name: `Actions for ${title}` });
    for (const action of await actions.getByRole("button").all()) {
      await expect(action).toHaveAttribute("data-slot", "button");
      expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    const read = row.getByRole("button", { name: "Mark read", exact: true });
    await expect(read).toBeFocused();
    const [request] = await Promise.all([
      page.waitForRequest(req => req.method() === "POST" && new URL(req.url()).pathname === "/api/inbox/bulk"),
      read.press("Enter"),
    ]);
    expect(request.postDataJSON()).toMatchObject({ action: "read", ids: ["review"] });
    await expect(more).toBeFocused();
    await more.press("Enter");
    await row.getByRole("button", { name: "Snooze…" }).click();
  } else {
    await snooze.click();
  }
  const choices = row.getByRole("group", { name: `Snooze ${title} for` });
  const buttons = choices.getByRole("button");
  await expect(buttons.first()).toBeFocused();
  for (const choice of await buttons.all()) {
    await expect(choice).toHaveAttribute("data-slot", "button");
    if (isMobile) expect((await choice.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  const summary = await row.locator(".notification-row__main").boundingBox();
  const tray = await choices.boundingBox();
  expect(tray!.y).toBeGreaterThanOrEqual(summary!.y + summary!.height - 1);
  await panel.screenshot({ path: info.outputPath("notification-snooze.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(choices).toHaveCount(0);
  await expect(isMobile ? more : snooze).toBeFocused();
});

test("Memories views share keyboard selection and fit the header @canonical-memories-navigation", async ({ page, isMobile }, info) => {
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:first-use:suppressed", "1");
  });
  await page.goto("/?mode=grimoire&demo=1");
  const views = page.getByRole("tablist", { name: "Memories view" });
  await expect(views).toHaveAttribute("data-slot", "tabs-list");
  const library = views.getByRole("tab", { name: "Library", exact: true });
  const journal = views.getByRole("tab", { name: "Journal", exact: true });
  const relations = views.getByRole("tab", { name: "Relations", exact: true });
  await library.click();
  await library.press("ArrowRight");
  await expect(journal).toBeFocused();
  await expect(library).toHaveAttribute("aria-selected", "true");
  await journal.press("Space");
  await expect(journal).toHaveAttribute("aria-selected", "true");
  await journal.press("ArrowRight");
  await relations.press("Enter");
  await expect(relations).toHaveAttribute("aria-selected", "true");
  await library.click();
  await expect(views.getByRole("tab", { selected: true })).toHaveText("Library");
  await expect(page.getByRole("button", { name: "More Memories actions" })).toBeVisible();

  const box = await views.boundingBox();
  expect(box).not.toBeNull();
  for (const button of [library, journal, relations]) {
    const item = await button.boundingBox();
    expect(item).not.toBeNull();
    expect(item!.x).toBeGreaterThanOrEqual(box!.x);
    expect(item!.x + item!.width).toBeLessThanOrEqual(box!.x + box!.width + 1);
    if (isMobile) expect(Number(item!.height.toFixed(3))).toBeGreaterThanOrEqual(44);
  }
  await views.screenshot({ path: info.outputPath("memories-views.png") });
});

test("opening a collapsed Memories section moves keyboard focus to its heading", async ({ page }) => {
  await openMemoriesFixture(page);
  for (const section of ["Stitches", "Memory files"]) {
    const collapse = page.getByRole("button", { name: "Collapse Memories sidebar" });
    await collapse.click();
    const shortcut = page.getByRole("button", { name: `Open ${section} navigator` });
    await shortcut.focus();
    await shortcut.press("Enter");
    const heading = page.getByRole("region", { name: section, exact: true }).getByRole("heading").first().getByRole("button");
    await expect(heading).toHaveAttribute("aria-expanded", "true");
    await expect(heading).toBeFocused();
    await heading.press("ArrowDown");
    const sectionRows = page.getByRole("region", { name: section, exact: true }).locator("[data-rail-item]");
    await expect(sectionRows.nth(1)).toBeFocused();
    // Direct focus (pointer or assistive technology) can differ from the stored tab stop.
    await heading.focus();
    await page.keyboard.press("ArrowDown");
    await expect(sectionRows.nth(1)).toBeFocused();
  }
});

test("Splash cursor is opt-in, persists, and pauses for reduced motion", async ({ page }) => {
  await installChatContext(page);
  const preferences = createDefaultPreferences(true);
  await page.route("**/api/preferences", async route => {
    if (route.request().method() === "PATCH") {
      Object.assign(preferences.appearance, route.request().postDataJSON().appearance);
    }
    await route.fulfill({ json: { ok: true, preferences } });
  });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/settings#appearance", { waitUntil: "domcontentloaded" });
  await page.getByRole("tab", { name: "Interface" }).click();
  const toggle = page.getByRole("switch", { name: "Splash cursor" });
  const canvas = page.locator(".splash-cursor canvas");
  await expect(toggle).not.toBeChecked();
  await expect(canvas).toHaveCount(0);
  await toggle.click();
  await expect(canvas).toBeVisible({ timeout: 20000 });
  await expect(canvas).toHaveCSS("pointer-events", "none");
  await expect.poll(() => preferences.appearance.splashCursor).toBe(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(canvas).toBeVisible({ timeout: 20000 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(canvas).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(canvas).toBeVisible({ timeout: 20000 });
  await page.getByRole("tab", { name: "Interface" }).click();
  await toggle.click();
  await expect(canvas).toHaveCount(0);
});

for (const [label, style] of [["Gradient Waves", "waves"], ["Letter Glitch", "letter-glitch"]] as const) {
  test(`${label} persists from Appearance into the chat backdrop`, async ({ page }) => {
    await installChatContext(page);
    await page.route("**/api/familiars/*/backdrop", route => route.fulfill({ status: 204 }));
    const prefs = createDefaultPreferences(true);
    await page.route("**/api/preferences", async route => {
      if (route.request().method() === "PATCH") {
        Object.assign(prefs.appearance.backdrop, route.request().postDataJSON().appearance?.backdrop);
      }
      await route.fulfill({ json: { ok: true, preferences: prefs } });
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/settings#appearance", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: `Backdrop style: ${label}` }).click();
    await expect.poll(() => prefs.appearance.backdrop.style).toBe(style);
    await page.goto("/?mode=chat", { waitUntil: "domcontentloaded" });
    const canvas = page.locator(`.cave-backdrop-layer[data-backdrop-style="${style}"][data-on="true"] canvas`);
    await expect(canvas).toBeVisible({ timeout: 30000 });
    await expect(canvas).toHaveCSS("pointer-events", "none");
    if (style === "letter-glitch") {
      const shaderAccent = () => canvas.evaluate(element => {
        const gl = (element as HTMLCanvasElement).getContext("webgl2");
        const program = gl?.getParameter(gl.CURRENT_PROGRAM);
        if (!gl || !program) return null;
        const location = gl.getUniformLocation(program, "uColors[0]");
        if (!location) return null;
        const color: Float32Array = gl.getUniform(program, location);
        return Array.from(color, channel => Math.round(channel * 255));
      });
      // A live theme edit must reach the shader even when motion is paused.
      for (const [themeColor, rgb] of [["#9386d0", [147, 134, 208]], ["#5fb0ff", [95, 176, 255]]] as const) {
        await page.evaluate(color => document.documentElement.style.setProperty("--accent-presence", color), themeColor);
        await expect.poll(shaderAccent, { timeout: 15000 }).toEqual(rgb);
      }
    }

  });
}

test("fresh appearance starts still and previews each backdrop at full width", async ({ page }) => {
  await installChatContext(page);
  const prefs = createDefaultPreferences(true);
  await page.route("**/api/preferences", async route => {
    if (route.request().method() === "PATCH") Object.assign(prefs.appearance.backdrop, route.request().postDataJSON().appearance?.backdrop);
    await route.fulfill({ json: { ok: true, preferences: prefs } });
  });
  await page.route("**/api/preferences/backdrop", route => route.fulfill({ status: 204 }));
  await page.goto("/settings#appearance", { waitUntil: "domcontentloaded" });
  const preview = page.locator(".cave-backdrop-preview");
  await expect(preview).toHaveAccessibleName("Default backdrop preview", { timeout: 30000 });
  await expect(preview.locator("canvas")).toHaveCount(0);
  for (const label of ["Ripple", "Galaxy", "Blaze"]) {
    await expect(page.getByRole("button", { name: `Backdrop style: ${label}`, exact: true })).toHaveCount(0);
  }
  for (const label of ["Gradient Waves", "Letter Glitch", "Image", "Default"]) {
    await page.getByRole("button", { name: `Backdrop style: ${label}`, exact: true }).click();
    await expect(preview).toHaveAccessibleName(`${label} backdrop preview`);
    if (["Gradient Waves", "Letter Glitch"].includes(label)) await expect(preview.locator("canvas")).toBeVisible({ timeout: 20000 });
  }
  await expect(preview.locator("canvas")).toHaveCount(0);
  const saved = page.locator(".ui-save-toast");
  await expect(saved).toContainText("Saved automatically.");
  // Every pick above saves, and the last save swaps the toast. Measure one that
  // is on screen, not the gap between the two.
  await expect(async () => {
    const toastSize = await saved.boundingBox();
    expect(toastSize).not.toBeNull();
    expect(toastSize!.width).toBeLessThan(250);
    expect(toastSize!.height).toBeLessThan(48);
  }).toPass({ timeout: 5_000 });
  await saved.getByRole("button", { name: "Dismiss saved notification" }).click();
  await expect(saved).toHaveCount(0);
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const size = await preview.evaluate(el => {
      const parent = el.parentElement!;
      const style = getComputedStyle(parent);
      return { width: el.clientWidth + 2, available: parent.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight), height: el.getBoundingClientRect().height };
    });
    expect(Math.abs(size.width - size.available)).toBeLessThanOrEqual(2);
    expect(size.height).toBe(120);
  }
});
