import assert from "node:assert/strict";
import { test } from "node:test";
import { paletteGroup, shortProjectRoot } from "./command-palette-grouping.ts";

test("a long project folder shows its last two parts", () => {
  assert.equal(shortProjectRoot("/Users/val/code/cave"), "…/code/cave");
  assert.equal(shortProjectRoot("/Users/val/code/cave//"), "…/code/cave");
});

test("a short project folder stays whole", () => {
  assert.equal(shortProjectRoot("/work/cave"), "/work/cave");
  assert.equal(shortProjectRoot("/"), "/");
  assert.equal(shortProjectRoot(""), "");
});

test("browsing splits commands into places, projects and the rest", () => {
  assert.equal(paletteGroup({ id: "surface:board", kind: "command" }, true), "Go to");
  assert.equal(paletteGroup({ id: "project:/work/cave", kind: "command" }, true), "Projects");
  assert.equal(paletteGroup({ id: "toggle-theme", kind: "command" }, true), "Commands");
  assert.equal(paletteGroup({ id: "new", kind: "create-task" }, true), "Actions");
});

test("searching puts rows under the same names as the filter buttons", () => {
  assert.equal(paletteGroup({ id: "surface:board", kind: "command" }, false), "Actions");
  assert.equal(paletteGroup({ id: "s1", kind: "session" }, false), "Chats");
  assert.equal(paletteGroup({ id: "nova", kind: "familiar" }, false), "Chats");
  assert.equal(paletteGroup({ id: "c1", kind: "card" }, false), "Tasks");
});
