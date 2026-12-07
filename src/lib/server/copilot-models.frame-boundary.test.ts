// Actual decoder source; every process/env/launch dependency is forbidden.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createContext, runInContext } from "node:vm";
import { test } from "node:test";
import { transformSync } from "esbuild";
const forbidden = () => { throw new Error("Provider/process/environment admission forbidden"); };
const module = { exports: {} as { CopilotRpcFrameDecoder: new (options?: Record<string, number>) => { push(chunk: Buffer | string): unknown[] } } };
const source = transformSync(readFileSync(new URL("./copilot-models.ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;
const mocks: Record<string, unknown> = {
  "node:child_process": { spawn: forbidden }, "node:crypto": { createHash },
  "../copilot-models.ts": { normalizeCopilotModels: forbidden }, "../copilot-stream.ts": { copilotStreamSpec: forbidden },
  "../harness-spawn-env.ts": { harnessSpawnEnv: forbidden, warmHarnessSpawnPath: forbidden },
  "./copilot-runtime-launch.ts": { resolveCopilotRuntimeLaunch: forbidden },
};
runInContext(source, createContext({ module, exports: module.exports, Buffer, TextDecoder, JSON, setTimeout: forbidden, clearTimeout: forbidden, require(name: string) { assert.ok(Object.hasOwn(mocks, name), name); return mocks[name]; } }));
const Decoder = module.exports.CopilotRpcFrameDecoder;
const frame = (body: Buffer | string, header?: Buffer) => { const bytes = Buffer.isBuffer(body) ? body : Buffer.from(body); return Buffer.concat([header ?? Buffer.from(`Content-Length: ${bytes.length}`), Buffer.from("\r\n\r\n"), bytes]); };
for (const key of ["maxHeaderBytes", "maxBodyBytes", "maxTotalBytes"]) for (const value of [-1, Number.NaN, Number.POSITIVE_INFINITY, 1.5, Number.MAX_SAFE_INTEGER + 1]) test(`Copilot decoder rejects ${key} budget ${String(value)}`, () => {
  assert.throws(() => new Decoder({ [key]: value }), /budget|limit/i);
});
test("Copilot decoder refuses malformed UTF8 instead of a replacement model name", () => {
  const bytes = Buffer.concat([Buffer.from('{"model":"'), Buffer.from([0xff]), Buffer.from('"}')]);
  assert.throws(() => new Decoder().push(frame(bytes)), /JSON|UTF/i);
});
test("Copilot decoder refuses high-bit aliases in header names", () => {
  const header = Buffer.from("Content-Length: 2"); header[0] = header[0]! | 0x80;
  assert.throws(() => new Decoder().push(frame("{}", header)), /header|frame/i);
});
test("Copilot decoder refuses control bytes in header values", () => {
  assert.throws(() => new Decoder().push(frame("{}", Buffer.from("Content-Length:\v2"))), /header|frame/i);
});
test("Copilot decoder refuses malformed duplicate Content-Length", () => {
  assert.throws(() => new Decoder().push(frame("{}", Buffer.from("Content-Length: 2\r\nContent-Length: nope"))), /header|frame/i);
});
test("Copilot decoder admits an exact-limit header at every delimiter split", () => {
  const header = Buffer.from("Content-Length: 2"), bytes = frame("{}", header);
  for (let split = 0; split <= bytes.length; split++) {
    const decoder = new Decoder({ maxHeaderBytes: header.length, maxBodyBytes: 2, maxTotalBytes: bytes.length });
    const values = [...decoder.push(bytes.subarray(0, split)), ...decoder.push(bytes.subarray(split))];
    assert.deepEqual(JSON.parse(JSON.stringify(values)), [{}], `split ${split}`);
  }
});
test("Copilot decoder rejects unsafe declared frame-end arithmetic", () => {
  const decoder = new Decoder({ maxBodyBytes: Number.MAX_SAFE_INTEGER, maxTotalBytes: Number.MAX_SAFE_INTEGER });
  assert.throws(() => decoder.push(frame("", Buffer.from(`Content-Length: ${Number.MAX_SAFE_INTEGER}`))), /large|frame/i);
});
test("Copilot decoder preserves split UTF8 and coalesced frames with ordinary headers", () => {
  const first = frame('{"model":"猫"}', Buffer.from('Content-Type: application/vscode-jsonrpc; charset=utf-8\r\nContent-Length: 15'));
  const second = frame('{"model":"owned"}');
  const bytes = Buffer.concat([first, second]);
  const decoder = new Decoder(), values: unknown[] = [];
  for (const byte of bytes) values.push(...decoder.push(Buffer.from([byte])));
  assert.deepEqual(JSON.parse(JSON.stringify(values)), [{ model: "猫" }, { model: "owned" }]);
});
test("Copilot decoder treats zero as a finite empty byte budget", () => {
  for (const key of ["maxHeaderBytes", "maxBodyBytes", "maxTotalBytes"]) {
    const decoder = new Decoder({ [key]: 0 }); assert.equal(decoder.push(Buffer.alloc(0)).length, 0);
    assert.throws(() => decoder.push(frame("{}")), /large|header|frame/i);
  }
});

test("Copilot decoder cannot reset its cumulative budget after overflow refusal", () => {
  const bytes = frame("{}"), decoder = new Decoder({ maxTotalBytes: bytes.length });
  assert.throws(() => decoder.push(Buffer.alloc(bytes.length + 1)), /large/i);
  assert.throws(() => decoder.push(bytes), /large/i);
});
