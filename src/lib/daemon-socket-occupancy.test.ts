// @ts-nocheck
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { performance } from "node:perf_hooks";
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

for (const event of ["connect", "ECONNREFUSED", "ENOENT"]) {
  test(`late ${event} cannot admit an occupancy verdict before the timer runs`, async (t) => {
    let now = 100;
    t.mock.method(performance, "now", () => now);
    const socket = fakeSocket();
    const result = await inspectDaemonAddress({
      socketPath: "/owned-fixture-only.sock",
      timeoutMs: 10,
      connectImpl: () => {
        now = 111;
        queueMicrotask(() => event === "connect" ? socket.emit("connect") : socket.emit("error", connectError(event)));
        return socket;
      },
    });
    assert.equal(result, "unknown", "elapsed budget wins even when the timer callback has not run");
    assert.equal(socket.destroyed, true);
  });
}

for (const timeoutMs of [0, -1, 0.5, NaN, Infinity, -Infinity, 2_147_483_648]) {
  test(`invalid occupancy budget ${timeoutMs} refuses before connecting`, async () => {
    let connections = 0;
    const result = await inspectDaemonAddress({
      socketPath: "/owned-fixture-only.sock",
      timeoutMs,
      connectImpl: () => {
        connections++;
        const socket = fakeSocket();
        queueMicrotask(() => socket.emit("connect"));
        return socket;
      },
    });
    assert.equal(result, "unknown");
    assert.equal(connections, 0, "invalid budgets must not create a connection or rely on timer coercion");
  });
}

for (const elapsed of [9, 10]) {
  test(`occupancy verdict at elapsed ${elapsed} respects the exact deadline`, async (t) => {
    let now = 100;
    t.mock.method(performance, "now", () => now);
    const socket = fakeSocket();
    const result = await inspectDaemonAddress({
      socketPath: "/owned-fixture-only.sock",
      timeoutMs: 10,
      connectImpl: () => {
        now += elapsed;
        queueMicrotask(() => socket.emit("connect"));
        return socket;
      },
    });
    assert.equal(result, elapsed < 10 ? "occupied" : "unknown");
    assert.equal(socket.destroyed, true);
  });
}

for (const timeoutMs of [1, 2_147_483_647]) {
  test(`valid occupancy budget endpoint ${timeoutMs} still permits a prompt result`, async (t) => {
    t.mock.method(performance, "now", () => 100);
    const socket = fakeSocket();
    assert.equal(await inspectDaemonAddress({
      socketPath: "/owned-fixture-only.sock",
      timeoutMs,
      connectImpl: () => {
        queueMicrotask(() => socket.emit("connect"));
        return socket;
      },
    }), "occupied");
    assert.equal(socket.destroyed, true);
  });
}
