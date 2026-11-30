// Opt-in production browser regression for #6592. Build Cave first, then run
// node scripts/verify-chat-reload.mjs <new evidence directory>.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";

const repo = fileURLToPath(new URL("../", import.meta.url));
assert.equal(process.argv.length, 3, "Supply a new evidence directory");
const evidence = path.resolve(process.argv[2]);
await mkdir(evidence, { mode: 0o700 });
const prompt = "Read marker.txt in this project and tell me what it says.";
const browser = await chromium.launch();

async function openChat(page, connection) {
  const absolute = (url) => new URL(url, connection.origin).href;
  const { familiarId, project } = connection;
  await page.context().addInitScript(({ familiarId, projectId }) => {
    if (sessionStorage.getItem("reload-fixture-ready")) return;
    sessionStorage.setItem("reload-fixture-ready", "1");
    localStorage.setItem("cave:shell:nav-open", "0");
    localStorage.setItem("cave:shell:nav-open:source", "user");
    localStorage.setItem(`cave:familiar:${familiarId}:last-surface`, "home");
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:active-familiar", familiarId);
    localStorage.setItem("cave:workspace:project-scope:v1", JSON.stringify(projectId));
    localStorage.setItem("cave:workspace:familiar-scope-by-project:v1", JSON.stringify({ [projectId]: [familiarId] }));
    localStorage.setItem("cave:chat-composer-controls:v1", JSON.stringify({ permissionMode: "full" }));
  }, { familiarId, projectId: project.id });
  await page.goto(absolute(`/?mode=home#covenCaveToken=${encodeURIComponent(connection.adminToken)}`));
  await page.evaluate(async ({ projectId, familiarId }) => {
    const url = "/api/onboarding/journey";
    let journey = await (await fetch(url)).json();
    for (const action of [
      { kind: "choose-assistant", familiarId },
      { kind: "finish-setup", defaults: { projectId, familiarIds: [familiarId], actingFamiliarId: familiarId }, permissionMode: "full" },
    ]) {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: journey.state.revision, action }) });
      if (!response.ok) throw new Error(`Fixture onboarding failed (${response.status})`);
      journey = await response.json();
    }
  }, { projectId: project.id, familiarId });
  await page.reload({ waitUntil: "domcontentloaded" });
  const composer = page.getByRole("textbox", { name: "Chat message", exact: true });
  await expect(composer).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Loading setup...", { exact: true })).toBeHidden();
  const picker = page.getByRole("button", { name: /All projects|Browser activity fixture/ }).first();
  if (await picker.isVisible()) {
    await picker.click();
    const projectOption = page.getByRole("option", { name: /Browser activity fixture/ })
      .or(page.getByRole("menuitemradio", { name: /Browser activity fixture/ }))
      .or(page.getByRole("menuitem", { name: /Browser activity fixture/ })).first();
    if (await projectOption.isVisible()) await projectOption.click();
    else await page.keyboard.press("Escape");
  }
  const chooseFamiliar = page.getByText("Choose familiar", { exact: true }).first();
  if (await chooseFamiliar.isVisible()) {
    await chooseFamiliar.click();
    await page.getByRole("option", { name: /Activity fixture/ })
      .or(page.getByRole("menuitemradio", { name: /Activity fixture/ }))
      .or(page.getByRole("menuitem", { name: /Activity fixture/ })).first().click();
  }
  await composer.fill(prompt);
  const [sent] = await Promise.all([
    page.waitForRequest(req => req.method() === "POST" && new URL(req.url()).pathname === "/api/chat/send"),
    page.getByRole("button", { name: "Send message", exact: true }).click(),
  ]);
  const runId = sent.postDataJSON().runId;
  assert.ok(runId);
  await expect(page.getByText("read_file", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  return runId;
}

async function verify(timing) {
  const directory = path.join(evidence, timing);
  await mkdir(directory, { mode: 0o700 });
  const fixtureDir = path.join(directory, "fixture");
  const fixture = spawn(process.execPath, ["--experimental-strip-types", "--import", "./scripts/test-alias-register.mjs",
    "scripts/runtime-activity-browser-fixture.mjs", "--execute", fixtureDir], { cwd: repo, stdio: ["pipe", "pipe", "inherit"] });
  const exited = once(fixture, "exit");
  const events = createInterface({ input: fixture.stdout });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const continueWatch = Promise.withResolvers();
  try {
    const [line] = await once(events, "line", { signal: AbortSignal.timeout(90_000) });
    const ready = JSON.parse(line);
    assert.equal(ready.phase, "ready", "fixture must start with a real scratch daemon");
    const connection = JSON.parse(await readFile(ready.connection, "utf8"));
    const page = await context.newPage();
    const absolute = (url) => new URL(url, ready.origin).href;
    await context.addCookies([{ name: "cave_onboarding_dismissed", value: "1", url: ready.origin }]);
    const runId = await openChat(page, connection);
    const sessionId = decodeURIComponent(new URL(page.url()).hash.slice("#chat-".length));
    assert.ok(sessionId);
    const route = absolute(`/api/chat/conversation/${encodeURIComponent(sessionId)}`);
    const getConversation = () => page.evaluate(async url => (await (await fetch(url, { cache: "no-store" })).json()).conversation, route);
    const answer = "Done: " + connection.marker;
    const header = page.locator(".cave-chat-meta-line");
    const row = page.locator(".cnav__thread-copy").filter({ hasText: "Read marker.txt in this project" });
    const rail = row.getByText("Working", { exact: true });
    const transcript = page.getByRole("log", { name: "Conversation" });
    const watch = page.waitForRequest(req => req.url() === route + "?watch=settlement");
    if (timing === "during-reattachment") {
      // Hold the actual request in transit. Let the real provider and save
      // finish first, then deliver it unchanged to the production server.
      await page.route(route + "?watch=settlement", async intercepted => {
        await continueWatch.promise;
        await intercepted.continue();
      });
    }
    await page.reload({ waitUntil: "domcontentloaded" });
    await watch;
    await expect(header).toHaveAttribute("data-lifecycle", "streaming");
    await expect(header).toContainText(/running/i);
    await expect(rail).toBeVisible();
    await expect(transcript.getByRole("status")).toContainText(/running|reconnecting/i);
    await expect(transcript.getByText(prompt, { exact: true })).toBeVisible();
    const pending = await getConversation();
    assert.deepEqual(pending.turns.map(t => t.role), ["user"]);
    await page.screenshot({ path: path.join(directory, "reloaded.png") });
    if (timing === "after-reattachment") {
      await expect.poll(async () => {
        return page.evaluate(async id => {
          const res = await fetch("/api/chat/stream/status?runId=" + encodeURIComponent(id));
          return (await res.json()).status?.liveTails;
        }, runId);
      }, { timeout: 10_000 }).toBeGreaterThan(0);
    }
    fixture.stdin.write("release\n");
    await expect.poll(async () => (await getConversation()).turns.filter(t => t.role === "assistant" && t.text.includes(answer)).length,
      { timeout: 15_000 }).toBe(1);
    continueWatch.resolve();
    const reply = transcript.locator("[data-turn-id]").filter({ hasText: answer });
    await expect(reply).toHaveCount(1, { timeout: 20_000 });
    assert.equal((await reply.innerText()).split(answer).length - 1, 1);
    await expect(header).toHaveAttribute("data-lifecycle", "complete");
    await expect(rail).toHaveCount(0, { timeout: 30_000 });
    await expect(row).toBeVisible();
    await expect(header).toContainText(/completed/i);
    await expect(reply).toHaveCount(1);
    await expect(transcript.getByRole("status").filter({ hasText: /waiting for the running response/i })).toHaveCount(0);
    await page.screenshot({ path: path.join(directory, "settled.png") });
    fixture.stdin.write("finish\n");
    assert.equal((await exited)[0], 0);
    const result = JSON.parse(await readFile(path.join(fixtureDir, "result.json"), "utf8"));
    assert.ok(result.fixturePassed && result.serverStopped && result.daemonStopped && result.fixtureRootRemoved);
    assert.equal(result.providerRequests, 1);
    assert.equal(result.toolInvocations, 1);
    const receipt = { timing, ...result.candidate, providerRequests: result.providerRequests, toolReads: result.toolInvocations,
      displayedAnswers: 1, savedAnswers: 1, header: ["running", "completed"], railWorking: [true, false] };
    await writeFile(path.join(directory, "receipt.json"), JSON.stringify(receipt, null, 2) + "\n");
    console.log(JSON.stringify(receipt));
  } catch (error) {
    const page = context.pages()[0];
    if (page && !page.isClosed()) await page.screenshot({ path: path.join(directory, "first-failure.png"), timeout: 4000 }).catch(() => {});
    throw error;
  } finally {
    continueWatch.resolve();
    fixture.stdin.end();
    await context.close();
    await exited;
    events.close();
  }
}

try {
  await verify("after-reattachment");
  await verify("during-reattachment");
} finally {
  await browser.close();
}
