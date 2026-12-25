import { expect, test, type Page } from "@playwright/test";

// Settings → Antigravity CLI (#6857): install source, version against the
// floor, sign-in, and the Homebrew install and update Cave runs.

test.use({ serviceWorkers: "block" });

type Status = {
  installed: boolean;
  source: "homebrew" | "install-script" | "windows-script" | "other" | "missing";
  version: string | null;
  minimumVersion: string;
  belowFloor: boolean;
  signIn: "signed-in" | "signed-out" | "unknown";
  canInstall: boolean;
  canUpdate: boolean;
  manualCommand: string | null;
  guidance: string;
};

const HOMEBREW_OUTDATED: Status = {
  installed: true,
  source: "homebrew",
  version: "1.5.10",
  minimumVersion: "1.5.22",
  belowFloor: true,
  signIn: "signed-out",
  canInstall: false,
  canUpdate: true,
  manualCommand: "brew upgrade --cask antigravity-cli",
  guidance: "Installed with Homebrew, which keeps it up to date. Cave needs 1.5.22 or later.",
};

const HOMEBREW_CURRENT: Status = {
  ...HOMEBREW_OUTDATED,
  version: "1.5.27",
  belowFloor: false,
  signIn: "signed-in",
  guidance: "Installed with Homebrew, which keeps it up to date.",
};

const MISSING: Status = {
  installed: false,
  source: "missing",
  version: null,
  minimumVersion: "1.5.22",
  belowFloor: false,
  signIn: "unknown",
  canInstall: true,
  canUpdate: false,
  manualCommand: "brew install --cask antigravity-cli",
  guidance: "Install the Antigravity CLI with Homebrew, then sign in.",
};

const SCRIPT: Status = {
  ...HOMEBREW_CURRENT,
  source: "install-script",
  canUpdate: false,
  manualCommand: null,
  guidance: "Installed with the Antigravity installer, which updates the CLI itself. To update now, run the installer from antigravity.google again.",
};

async function setup(page: Page, initial: Status, post?: (body: unknown) => { status: number; json: unknown }) {
  const posts: unknown[] = [];
  let current = initial;
  await page.route("**/api/runtimes/agy", async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      posts.push(body);
      const reply = post?.(body) ?? { status: 200, json: { ok: true, status: current } };
      const status = (reply.json as { status?: Status }).status;
      if (status) current = status;
      await route.fulfill({ status: reply.status, json: reply.json });
      return;
    }
    await route.fulfill({ json: { ok: true, status: current } });
  });
  await page.goto("/settings#agy");
  const card = page.getByRole("group", { name: "Install and sign-in", exact: true });
  await expect(card).toBeVisible();
  await expect(card.getByText("Familiars on the Antigravity CLI edit files only in folders they can write to, and run no shell commands.", { exact: true })).toBeVisible();
  return { card, posts };
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => {
    const card = document.querySelector(".settings-agy__card");
    if (!card) return null;
    return [...card.querySelectorAll("*")].some((node) => node.getBoundingClientRect().right > window.innerWidth + 1);
  });
  expect(overflow).toBe(false);
}

test("an outdated Homebrew install updates with Homebrew and reads its new version (#6857)", async ({ page }) => {
  const { card, posts } = await setup(page, HOMEBREW_OUTDATED, () => ({ status: 200, json: { ok: true, status: HOMEBREW_CURRENT } }));
  await expect(card.getByRole("status").filter({ hasText: "Version 1.5.10 · older than 1.5.22, the oldest Cave supports" })).toBeVisible();
  await expect(card.getByText("Installed with Homebrew (antigravity-cli)", { exact: true })).toBeVisible();
  await expect(card.getByText(HOMEBREW_OUTDATED.guidance, { exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: "Sign in to Antigravity CLI" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Copy `brew upgrade --cask antigravity-cli`" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Install with Homebrew" })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);

  await card.getByRole("button", { name: "Update with Homebrew" }).click();
  await expect(card.getByRole("status").filter({ hasText: "Version 1.5.27 · signed in" })).toBeVisible();
  expect(posts).toEqual([{ action: "update", confirm: true }]);
  await expect(card.getByRole("button", { name: "Sign in to Antigravity CLI" })).toHaveCount(0);
});

test("a missing CLI offers the Homebrew install, and a failure says what to run (#6857)", async ({ page }) => {
  const error = "Homebrew couldn't install the Antigravity CLI. Run `brew install --cask antigravity-cli` in a terminal to see why.";
  const { card, posts } = await setup(page, MISSING, () => ({ status: 502, json: { ok: false, code: "failed", error, status: MISSING } }));
  await expect(card.getByRole("status").filter({ hasText: "Not installed" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Update with Homebrew" })).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Sign in to Antigravity CLI" })).toHaveCount(0);
  await card.getByRole("button", { name: "Install with Homebrew" }).click();
  await expect(card.getByRole("alert")).toHaveText(error);
  expect(posts).toEqual([{ action: "install", confirm: true }]);
  await expect(card.getByRole("button", { name: "Install with Homebrew" })).toBeEnabled();
  await expectNoHorizontalOverflow(page);
});

test("an installer-script install gets guidance only, never a Cave-run update (#6857)", async ({ page }) => {
  const { card, posts } = await setup(page, SCRIPT);
  await expect(card.getByRole("status").filter({ hasText: "Version 1.5.27 · signed in" })).toBeVisible();
  await expect(card.getByText("Installed with the Antigravity installer (~/.local/bin)", { exact: true })).toBeVisible();
  await expect(card.getByText(SCRIPT.guidance, { exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: /Homebrew/ })).toHaveCount(0);
  await expect(card.getByRole("button", { name: /^Copy/ })).toHaveCount(0);
  expect(posts).toEqual([]);
  await expectNoHorizontalOverflow(page);
});

test("signing in opens AGY's own terminal, and closing it checks again (#6857)", async ({ page }) => {
  // Signed out until the terminal opens; the person signs in there.
  let reads = 0;
  let signedIn = false;
  await page.route("**/api/runtimes/agy", async (route) => {
    reads++;
    await route.fulfill({ json: { ok: true, status: signedIn ? HOMEBREW_CURRENT : { ...HOMEBREW_CURRENT, signIn: "signed-out" } } });
  });
  await page.goto("/settings#agy");
  const card = page.getByRole("group", { name: "Install and sign-in", exact: true });
  await expect(card.getByRole("status").filter({ hasText: "Version 1.5.27 · signed out" })).toBeVisible();
  const before = reads;
  await card.getByRole("button", { name: "Sign in to Antigravity CLI" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Antigravity CLI");
  signedIn = true;
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(card.getByRole("status").filter({ hasText: "Version 1.5.27 · signed in" })).toBeVisible();
  expect(reads).toBeGreaterThan(before);
});
