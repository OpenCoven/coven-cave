// @ts-nocheck
// Coven's answer arrives in chunks that can end in the middle of a character.
// A real child process writes one that way; the answer must come back whole (#6303).
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const home = await mkdtemp(path.join(tmpdir(), "oneshot-decoding-"));
const previous = { HOME: process.env.HOME, COVEN_HOME: process.env.COVEN_HOME, COVEN_BIN: process.env.COVEN_BIN };
const answer = "Très bien 🌙 夜";

try {
  process.env.HOME = home;
  process.env.COVEN_HOME = path.join(home, ".coven");
  const coven = path.join(home, "coven");
  // One byte per write, with a pause, so every multi-byte character is split.
  await writeFile(coven, `#!${process.execPath}
const bytes = Buffer.from(${JSON.stringify(answer)});
let at = 0;
const next = () => {
  if (at === bytes.length) return;
  process.stdout.write(bytes.subarray(at, ++at), () => setTimeout(next, 5));
};
next();
`, { mode: 0o755 });
  process.env.COVEN_BIN = coven;

  const { runCovenOneShot } = await import("./coven-oneshot.ts");
  assert.equal(await runCovenOneShot(["answer"], new AbortController().signal, home), answer);
} finally {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(home, { recursive: true, force: true });
}

console.log("coven-oneshot-decoding.test.ts: ok");
