import assert from "node:assert/strict";
import test from "node:test";

// Pull requests run desktop Chromium and the targeted WebKit/iPhone projects;
// the full Pixel 5 and iPhone 13 projects run nightly, at release candidate and
// with the ci:full label (#6804). CI says which with CAVE_E2E_PHONE_PROJECTS.
const PHONE_PROJECTS = ["pixel-5", "iphone-13"];

async function projectsWith(value, tag) {
  if (value === undefined) delete process.env.CAVE_E2E_PHONE_PROJECTS;
  else process.env.CAVE_E2E_PHONE_PROJECTS = value;
  return (await import(`../playwright.config.ts?phones-${tag}`)).default.projects;
}

test("CAVE_E2E_PHONE_PROJECTS=false leaves out only the full phone projects", async () => {
  const previous = process.env.CAVE_E2E_PHONE_PROJECTS;
  try {
    const all = (await projectsWith(undefined, "default")).map((project) => project.name);
    for (const name of PHONE_PROJECTS) assert.ok(all.includes(name), `${name} runs by default`);
    assert.deepEqual((await projectsWith("true", "true")).map((project) => project.name), all);

    const pullRequest = await projectsWith("false", "false");
    const names = pullRequest.map((project) => project.name);
    assert.deepEqual(names, all.filter((name) => !PHONE_PROJECTS.includes(name)));
    for (const targeted of ["canonical-dialog-iphone", "composer-options-iphone", "voice-webkit", "tablet", "desktop"]) {
      assert.ok(names.includes(targeted), `${targeted} still runs on pull requests`);
    }
    for (const project of pullRequest) {
      for (const dependency of project.dependencies ?? []) {
        assert.ok(names.includes(dependency), `${project.name} depends on ${dependency}, which must remain`);
      }
    }

    await assert.rejects(() => projectsWith("no", "invalid"), /CAVE_E2E_PHONE_PROJECTS/);
  } finally {
    if (previous === undefined) delete process.env.CAVE_E2E_PHONE_PROJECTS;
    else process.env.CAVE_E2E_PHONE_PROJECTS = previous;
  }
});
