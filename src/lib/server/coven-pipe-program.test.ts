import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { pipeProgramRecorder } from "./coven-pipe-program.ts";
import { clearDaemonDiagnosticEventsForTests, listDaemonDiagnosticEvents } from "./daemon-diagnostics.ts";

const COVEN = "C:\\Users\\sam\\npm\\node_modules\\@opencoven\\cli-windows\\bin\\coven.exe";
const OTHER = "D:\\src\\coven\\target\\release\\coven.exe";
const same = async (file: string) => file;
const recorded = () => listDaemonDiagnosticEvents().map((event) => event.error?.classification);

beforeEach(() => clearDaemonDiagnosticEventsForTests());

test("Cave's own Coven is not worth recording", async () => {
  const check = pipeProgramRecorder({ expected: async () => COVEN, realpath: same });
  await check(COVEN.toUpperCase());
  assert.deepEqual(recorded(), []);
});

test("a link to the same program counts as the same", async () => {
  const check = pipeProgramRecorder({ expected: async () => "C:\\link\\coven.exe", realpath: async () => COVEN });
  await check(COVEN);
  assert.deepEqual(recorded(), []);
});

test("another program is recorded once, without either path", async () => {
  const check = pipeProgramRecorder({ expected: async () => COVEN, realpath: same });
  await Promise.all([check(OTHER), check(OTHER)]);
  await check(OTHER);
  assert.deepEqual(recorded(), ["pipe-program-different"]);
  const text = JSON.stringify(listDaemonDiagnosticEvents());
  assert.ok(!/sam|D:|coven\.exe/.test(text), text);
});

test("a later change of program is recorded again", async () => {
  const check = pipeProgramRecorder({ expected: async () => COVEN, realpath: same });
  await check(OTHER);
  await check(COVEN);
  await check(OTHER);
  assert.deepEqual(recorded(), ["pipe-program-different", "pipe-program-different"]);
});

test("not being able to tell is recorded as that, and never throws", async () => {
  await pipeProgramRecorder({ expected: async () => COVEN, realpath: same })(null);
  await pipeProgramRecorder({ expected: () => Promise.reject(new Error("no Coven")), realpath: same })(OTHER);
  assert.deepEqual(recorded(), ["pipe-program-unknown", "pipe-program-unknown"]);
});

test("a program Cave can't read doesn't start a search for its own", async () => {
  let searched = false;
  const check = pipeProgramRecorder({
    expected: async () => { searched = true; return COVEN; },
    realpath: () => Promise.reject(new Error("unreadable")),
  });
  await check(OTHER);
  assert.equal(searched, false);
  assert.deepEqual(recorded(), ["pipe-program-unknown"]);
});
