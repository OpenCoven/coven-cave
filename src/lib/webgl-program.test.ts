import assert from "node:assert/strict";
import test, { mock } from "node:test";

import { createWebGlProgram } from "./webgl-program.ts";

/** A graphics context that records what is still held on the card. */
function fakeGl(fails: { compile?: string; link?: boolean; program?: boolean } = {}) {
  const held = new Set<object>();
  const sources = new Map<object, string>();
  const attached: string[] = [];
  const bound: unknown[] = [];
  const make = () => { const made = {}; held.add(made); return made; };
  const gl: Partial<WebGL2RenderingContext> = {
    createShader: () => make(),
    shaderSource: (shader, source) => { sources.set(shader, source); },
    compileShader: () => {},
    getShaderParameter: (shader) => sources.get(shader) !== fails.compile,
    getShaderInfoLog: (shader) => `cannot compile ${sources.get(shader)}`,
    deleteShader: (shader) => { if (shader) held.delete(shader); },
    createProgram: () => (fails.program ? null : make()) as WebGLProgram,
    attachShader: (_program, shader) => { attached.push(sources.get(shader) ?? ""); },
    bindAttribLocation: (_program, index, name) => { bound.push([index, name]); },
    linkProgram: () => {},
    getProgramParameter: () => !fails.link,
    deleteProgram: (program) => { if (program) held.delete(program); },
  };
  return { gl: gl as WebGL2RenderingContext, held, attached, bound };
}

test("a linked program uses both shaders and keeps only itself", () => {
  const { gl, held, attached, bound } = fakeGl();
  const program = createWebGlProgram(gl, "vertex", "fragment", { positionAttribute: "position" });
  assert.ok(program);
  assert.deepEqual([...held], [program]);
  assert.deepEqual(attached, ["vertex", "fragment"]);
  assert.deepEqual(bound, [[0, "position"]]);
});

test("every failure gives no program and leaves nothing on the card", () => {
  for (const fails of [{ compile: "vertex" }, { compile: "fragment" }, { link: true }, { program: true }]) {
    const { gl, held } = fakeGl(fails);
    assert.equal(createWebGlProgram(gl, "vertex", "fragment"), null, JSON.stringify(fails));
    assert.equal(held.size, 0, JSON.stringify(fails));
  }
});

test("a shader error is printed only when asked for", () => {
  const print = mock.method(console, "error", () => {});
  try {
    createWebGlProgram(fakeGl({ compile: "fragment" }).gl, "vertex", "fragment");
    assert.equal(print.mock.callCount(), 0);
    createWebGlProgram(fakeGl({ compile: "fragment" }).gl, "vertex", "fragment", { logShaderErrors: true });
    assert.deepEqual(print.mock.calls.map((call) => call.arguments), [["cannot compile fragment"]]);
  } finally {
    print.mock.restore();
  }
});
