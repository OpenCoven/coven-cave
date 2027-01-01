// @ts-nocheck
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { CovenPipeError } from "./server/coven-pipe.ts";
import { test } from "node:test";
import { inspectDaemonAddress, reportsDaemonAddressInUse } from "./daemon-socket-occupancy.ts";

function fakeSocket() {
  const socket = Object.assign(new EventEmitter(), {
    destroyed: false,
    destroy() {
      this.destroyed = true;
    },
  });
  return socket;
}

function connectError(code) {
  return Object.assign(new Error(`connect ${code}`), { code });
}

test("a completed connection proves the address is occupied", async () => {
  const socket = fakeSocket();
  const occupancy = inspectDaemonAddress({
    socketPath: "/tmp/coven.sock",
    connectImpl: () => {
      queueMicrotask(() => socket.emit("connect"));
      return socket;
    },
  });
  assert.equal(await occupancy, "occupied");
  assert.equal(socket.destroyed, true, "the probe must not leave a connection open on the daemon");
});

for (const code of ["ECONNREFUSED", "ENOENT"]) {
  test(`${code} means nothing is accepting, so a launch may proceed`, async () => {
    const socket = fakeSocket();
    const occupancy = inspectDaemonAddress({
      socketPath: "/tmp/coven.sock",
      connectImpl: () => {
        queueMicrotask(() => socket.emit("error", connectError(code)));
        return socket;
      },
    });
    assert.equal(await occupancy, "free");
  });
}

for (const code of ["EACCES", "EPERM", undefined]) {
  test(`${code ?? "an unlabelled error"} describes our ability to ask, not the address`, async () => {
    const socket = fakeSocket();
    const occupancy = inspectDaemonAddress({
      socketPath: "/tmp/coven.sock",
      connectImpl: () => {
        queueMicrotask(() => socket.emit("error", code ? connectError(code) : new Error("opaque")));
        return socket;
      },
    });
    assert.equal(await occupancy, "unknown", "an unreadable address must never refuse a launch");
  });
}

test("a synchronous connect throw is classified rather than propagated", async () => {
  const occupancy = await inspectDaemonAddress({
    socketPath: "/tmp/coven.sock",
    connectImpl: () => {
      throw connectError("ENOENT");
    },
  });
  assert.equal(occupancy, "free");
});

test("a silent address is ambiguous, not occupied", async () => {
  const socket = fakeSocket();
  const occupancy = await inspectDaemonAddress({
    socketPath: "/tmp/coven.sock",
    timeoutMs: 1,
    connectImpl: () => socket,
  });
  assert.equal(occupancy, "unknown");
  assert.equal(socket.destroyed, true, "a timed-out probe still releases its socket");
});

test("only the first outcome settles the probe", async () => {
  const socket = fakeSocket();
  const occupancy = inspectDaemonAddress({
    socketPath: "/tmp/coven.sock",
    connectImpl: () => {
      queueMicrotask(() => {
        socket.emit("connect");
        socket.emit("error", connectError("ECONNREFUSED"));
      });
      return socket;
    },
  });
  assert.equal(await occupancy, "occupied", "a post-connect teardown error must not rewrite the verdict");
});

for (
  const output of [
    "listen EADDRINUSE: address already in use",
    "Error: bind failed, address in use",
    "socket /Users/x/.coven/coven.sock in use",
    "port 8787 in use",
  ]
) {
  assert.equal(reportsDaemonAddressInUse(output), true, `launcher output must be recognised: ${output}`);
}

assert.equal(reportsDaemonAddressInUse("daemon exited with status 1"), false);
assert.equal(reportsDaemonAddressInUse(undefined, null, ""), false);
assert.equal(
  reportsDaemonAddressInUse("", "listen EADDRINUSE"),
  true,
  "either captured stream is enough to name the cause",
);

console.log("daemon-socket-occupancy.test.ts: ok");

// Windows: the probe goes through the pipe check too (#7256).
const answer = (error: Error | null, socket?: EventEmitter) => () => (_options: unknown, done: unknown) => {
  (done as (error: Error | null, socket?: unknown) => void)(error, socket);
  return undefined;
};

test("a pipe Cave refused is occupied, so no second Coven starts", async () => {
  for (const code of ["COVEN_PIPE_WRONG_OWNER", "COVEN_PIPE_OPEN_TO_OTHERS"] as const) {
    assert.equal(
      await inspectDaemonAddress({ socketPath: "pipe", connectLocal: answer(new CovenPipeError(code)) }),
      "occupied",
    );
  }
});

test("a checked pipe is occupied, and the probe closes it", async () => {
  let closed = false;
  const socket = Object.assign(new EventEmitter(), { destroy: () => { closed = true; } });
  assert.equal(await inspectDaemonAddress({ socketPath: "pipe", connectLocal: answer(null, socket) }), "occupied");
  assert.equal(closed, true);
});

test("a pipe that isn't there is free, and one Cave couldn't check is unknown", async () => {
  const missing = Object.assign(new Error("none"), { code: "ENOENT" });
  assert.equal(await inspectDaemonAddress({ socketPath: "pipe", connectLocal: answer(missing) }), "free");
  const unchecked = new CovenPipeError("COVEN_PIPE_NO_CHECK");
  assert.equal(await inspectDaemonAddress({ socketPath: "pipe", connectLocal: answer(unchecked) }), "unknown");
});
