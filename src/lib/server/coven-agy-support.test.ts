import assert from "node:assert/strict";
import test from "node:test";
import {
  covenAdapterHelpHasModels,
  covenAgySupportFromAdapterList,
  readCovenAgySupport,
  resetCovenAgySupportCache,
} from "./coven-agy-support.ts";

test("the adapter list decides whether Coven runs AGY", () => {
  const list = (entries: unknown[]) => JSON.stringify(entries);
  assert.equal(covenAgySupportFromAdapterList(list([{ id: "codex", available: true }, { id: "agy", available: true, source: "manifest" }])), "ready");
  assert.equal(covenAgySupportFromAdapterList(list([{ id: "agy", available: false }])), "unavailable");
  // Coven 0.5.2 skips the agy manifest and never lists it.
  assert.equal(covenAgySupportFromAdapterList(list([{ id: "codex", available: true }])), "unsupported");
  assert.equal(covenAgySupportFromAdapterList("not json"), "unsupported");
  assert.equal(covenAgySupportFromAdapterList("{}"), "unsupported");
  assert.equal(covenAgySupportFromAdapterList(list([{ id: "agy", available: "yes" }])), "unavailable");
});

// `coven adapter --help` from Coven 0.5.2 and from main at 8377a2eb.
const HELP_052 = `List and diagnose harness adapters

Usage: coven adapter [OPTIONS] <COMMAND>

Commands:
  list     List configured harness adapters
  doctor   Diagnose all adapters, or one adapter id (exits 1 if any listed adapter is unavailable)
  install  Install a trusted local adapter recipe
  help     Print this message or the help of the given subcommand(s)
`;
const HELP_MAIN = HELP_052.replace(
  "  help     Print",
  "  models   List the models an adapter's CLI reports for the signed-in account (asks the CLI each time)\n  help     Print",
);

test("only a Coven with `adapter models` has the AGY recipe", () => {
  assert.equal(covenAdapterHelpHasModels(HELP_052), false);
  assert.equal(covenAdapterHelpHasModels(HELP_MAIN), true);
  assert.equal(covenAdapterHelpHasModels("Run `coven adapter models agy` after updating."), false);
});

function fakeCoven(state: { help: string | null; list: string | null; calls: number }) {
  return async (args: readonly string[]) => {
    state.calls += 1;
    return args.includes("--help") ? state.help : state.list;
  };
}

test("support is cached for a minute, and a written manifest re-reads it", async () => {
  resetCovenAgySupportCache();
  const state = { help: HELP_MAIN as string | null, list: JSON.stringify([{ id: "codex", available: true }]) as string | null, calls: 0 };
  let wrote = false;
  let clock = 1_000;
  const deps = { runCoven: fakeCoven(state), ensureManifest: async () => wrote, now: () => clock };
  assert.equal(await readCovenAgySupport(deps), "unavailable", "a Coven with the recipe that doesn't list agy");
  state.list = JSON.stringify([{ id: "agy", available: true }]);
  clock += 30_000;
  assert.equal(await readCovenAgySupport(deps), "unavailable", "cached");
  assert.equal(state.calls, 2);
  wrote = true;
  assert.equal(await readCovenAgySupport(deps), "ready", "a new manifest skips the cache");
  assert.equal(state.calls, 4);
  wrote = false;
  state.list = null;
  clock += 61_000;
  assert.equal(await readCovenAgySupport(deps), "unsupported", "Coven that can't run reads as unsupported");
  resetCovenAgySupportCache();
});

test("Coven 0.5.2 lists AGY from Cave's manifest but still reads as unsupported", async () => {
  resetCovenAgySupportCache();
  const state = { help: HELP_052, list: JSON.stringify([{ id: "agy", available: true, source: "manifest" }]), calls: 0 };
  assert.equal(await readCovenAgySupport({ runCoven: fakeCoven(state), ensureManifest: async () => false }), "unsupported");
  resetCovenAgySupportCache();
  state.help = HELP_MAIN;
  state.list = JSON.stringify([{ id: "agy", available: false }]);
  assert.equal(await readCovenAgySupport({ runCoven: fakeCoven(state), ensureManifest: async () => false }), "unavailable");
  resetCovenAgySupportCache();
});

test("a failing manifest write still reads the list", async () => {
  resetCovenAgySupportCache();
  const state = { help: HELP_MAIN, list: JSON.stringify([{ id: "agy", available: true }]), calls: 0 };
  const support = await readCovenAgySupport({
    runCoven: fakeCoven(state),
    ensureManifest: async () => { throw new Error("EACCES"); },
  });
  assert.equal(support, "ready");
  resetCovenAgySupportCache();
});
