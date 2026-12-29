// @ts-nocheck
import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { act, create } from "react-test-renderer";
await import("../../../scripts/test-alias-register.mjs");
const { AutomationOccurrences } = await import("./automation-occurrences.tsx");
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const text = (node) => typeof node === "string" ? node : (node?.children ?? []).map(text).join("");
const button = (renderer, pattern) => renderer.root.findAllByType("button").find((node) => pattern.test(text(node)));

// Cave's own projection of what Coven 0.4.10 recorded for a Run now with no runtime binary.
const occurrence = {
  id: "occ-3ef12c9439ef478aacc4e863682088a7", automationRevision: 2, scheduledFor: "2026-10-18T08:31:46.886Z", kind: "manual",
  state: "claimed", fenceGeneration: 1, leaseExpiresAt: null, reasonRecorded: true,
  createdAt: "2026-10-18T08:31:46.886Z", updatedAt: "2026-10-18T08:31:47.199Z",
};
const done = { ...occurrence, id: "occ-older", state: "succeeded", kind: "scheduled", reasonRecorded: false };
const run = {
  id: "run-0ce1422cb4c24b87b33dfd1834a3edf7", status: "running", automationRevision: 2, startedAt: "2026-10-18T08:31:46.897Z",
  finishedAt: null, timeoutAt: "2026-10-18T08:36:46.897Z", exitCode: null, runtime: "coven-code", familiarId: null,
  sessionId: "session-2aaabc1cef394d7ea0da9a6961cdf966", receiptRecorded: false,
  attempts: [{
    id: "attempt-run-0ce1422cb4c24b87b33dfd1834a3edf7-1", attemptNumber: 1, state: "failed", failureClass: "runtime_unavailable",
    retryClassification: "initial", priorDisposition: null, dispatchGeneration: 1, notBefore: "2026-10-18T08:31:46.897Z",
    openedAt: "2026-10-18T08:31:46.897Z", settledAt: "2026-10-18T08:31:47.199Z", reasonRecorded: true,
  }],
};
const pageAnswer = { kind: "available", readAt: "2026-10-18T08:32:00.000Z", occurrences: [occurrence, done], nextCursor: null };
const detailAnswer = { kind: "available", readAt: "2026-10-18T08:32:01.000Z", occurrence: { ...occurrence, runs: [run], runsTruncated: false } };

function mount(props = {}) {
  const watched = [];
  return { watched, element: (extra = {}) => createElement(AutomationOccurrences, { automationId: "nightly", refreshNonce: 0, onWatchStreams: (streams) => watched.push(streams), ...props, ...extra }) };
}

test("occurrences, runs and attempts each keep their own state, and free text never renders", async () => {
  const original = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    return { ok: true, json: async () => String(url).endsWith("/occurrences") ? pageAnswer : detailAnswer };
  };
  const { watched, element } = mount();
  let renderer;
  try {
    await act(async () => { renderer = create(element()); });
    assert.equal(requests[0], "/api/coven-automations/nightly/occurrences");
    const listed = text(renderer.toJSON());
    assert.match(listed, /Run now: Claimed/);
    assert.match(listed, /Scheduled: Succeeded/);
    assert.match(listed, /Read at/);
    assert.deepEqual(watched.at(-1), [{ kind: "occurrence", id: occurrence.id }], "only the open occurrence is followed");

    await act(async () => { button(renderer, /Run now: Claimed/).props.onClick(); });
    assert.equal(requests[1], `/api/coven-automations/nightly/occurrences/${occurrence.id}`);
    const expanded = text(renderer.toJSON());
    assert.match(expanded, /Run: Running/);
    assert.match(expanded, /Attempt 1: Failed/);
    assert.match(expanded, /Runtime unavailable/);
    assert.match(expanded, /no attempt is in progress/);
    assert.match(expanded, /Coven recorded a reason for this state/);
    assert.doesNotMatch(expanded, /spawn|automation:run/);
    assert.equal(button(renderer, /Run now: Claimed/).props["aria-expanded"], true);
    assert.deepEqual(watched.at(-1), [{ kind: "occurrence", id: occurrence.id }, { kind: "run", id: run.id }]);
  } finally { await act(async () => renderer?.unmount()); globalThis.fetch = original; }
  assert.deepEqual(watched.at(-1), [], "unmounting stops following");
});

test("a failed re-read keeps the earlier answer, visibly stale", async () => {
  const original = globalThis.fetch;
  let fail = false;
  globalThis.fetch = async () => fail
    ? { ok: false, json: async () => ({ kind: "unavailable" }) }
    : { ok: true, json: async () => pageAnswer };
  const { element } = mount();
  let renderer;
  try {
    await act(async () => { renderer = create(element()); });
    fail = true;
    await act(async () => { button(renderer, /Re-read now/).props.onClick(); });
    const shown = text(renderer.toJSON());
    assert.match(shown, /Couldn't read occurrences/);
    assert.match(shown, /from the earlier read and may be stale/);
    assert.match(shown, /Run now: Claimed/);
  } finally { await act(async () => renderer?.unmount()); globalThis.fetch = original; }
});

test("a changefeed signal re-reads at once, and older pages load from the cursor", async () => {
  const original = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    if (String(url).includes("cursor=")) return { ok: true, json: async () => ({ ...pageAnswer, occurrences: [{ ...done, id: "occ-oldest", state: "skipped" }], nextCursor: null }) };
    return { ok: true, json: async () => ({ ...pageAnswer, nextCursor: "page-2" }) };
  };
  const { element } = mount();
  let renderer;
  try {
    await act(async () => { renderer = create(element()); });
    await act(async () => { renderer.update(element({ refreshNonce: 1 })); });
    assert.equal(requests.length, 2);
    await act(async () => { button(renderer, /Show older/).props.onClick(); });
    assert.equal(requests[2], "/api/coven-automations/nightly/occurrences?cursor=page-2");
    assert.match(text(renderer.toJSON()), /Scheduled: Skipped/);
    assert.equal(button(renderer, /Show older/), undefined);
  } finally { await act(async () => renderer?.unmount()); globalThis.fetch = original; }
});

test("an empty history says how occurrences appear", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ...pageAnswer, occurrences: [] }) });
  const { element } = mount();
  let renderer;
  try {
    await act(async () => { renderer = create(element()); });
    assert.match(text(renderer.toJSON()), /Coven has no occurrences for this cron yet/);
  } finally { await act(async () => renderer?.unmount()); globalThis.fetch = original; }
});

const answer = (value) => ({ ok: true, json: async () => value });

test("closing the reader aborts its pending older-page request", async () => {
  const original = globalThis.fetch;
  const pending = Promise.withResolvers();
  let signal;
  globalThis.fetch = async (url, options) => {
    if (String(url).includes("cursor=")) { signal = options?.signal; return pending.promise; }
    return answer({ ...pageAnswer, nextCursor: "page-2" });
  };
  const { element } = mount();
  let renderer;
  try {
    await act(async () => { renderer = create(element()); });
    await act(async () => { button(renderer, /Show older/).props.onClick(); });
    await act(async () => { renderer.unmount(); });
    assert.equal(signal?.aborted, true, "the read belongs to the open reader");
  } finally {
    await act(async () => { pending.resolve(answer({ ...pageAnswer, nextCursor: null })); renderer?.unmount(); });
    globalThis.fetch = original;
  }
});

test("a superseded older response cannot append data or clear a newer refresh failure", async () => {
  const original = globalThis.fetch;
  const pending = Promise.withResolvers();
  let refreshed = false;
  let signal;
  globalThis.fetch = async (url, options) => {
    if (String(url).includes("cursor=")) { signal = options?.signal; return pending.promise; }
    return refreshed ? { ok: false, json: async () => ({ kind: "unavailable" }) } : answer({ ...pageAnswer, nextCursor: "page-2" });
  };
  const { element } = mount();
  let renderer;
  try {
    await act(async () => { renderer = create(element()); });
    await act(async () => { button(renderer, /Show older/).props.onClick(); });
    refreshed = true;
    await act(async () => { renderer.update(element({ refreshNonce: 1 })); });
    // Deliberately complete even if aborted: a transport can already have read the response.
    await act(async () => { pending.resolve(answer({ ...pageAnswer, occurrences: [{ ...done, state: "cancelled" }], nextCursor: null })); });
    const shown = text(renderer.toJSON());
    assert.match(shown, /Couldn't read occurrences/);
    assert.doesNotMatch(shown, /Scheduled: Cancelled/);
    assert.equal(button(renderer, /Re-read now/).props.disabled, false);
    assert.equal(signal?.aborted, true);
  } finally {
    await act(async () => { pending.resolve(answer(pageAnswer)); renderer?.unmount(); });
    globalThis.fetch = original;
  }
});

test("two older-page clicks before React commits share one owned request", async () => {
  const original = globalThis.fetch;
  const pending = Promise.withResolvers();
  let olderReads = 0;
  globalThis.fetch = async (url) => {
    if (String(url).includes("cursor=")) { olderReads += 1; return pending.promise; }
    return answer({ ...pageAnswer, nextCursor: "page-2" });
  };
  const { element } = mount();
  let renderer;
  try {
    await act(async () => { renderer = create(element()); });
    const showOlder = button(renderer, /Show older/).props.onClick;
    await act(async () => { showOlder(); showOlder(); });
    assert.equal(olderReads, 1);
  } finally {
    await act(async () => { pending.resolve(answer({ ...pageAnswer, nextCursor: null })); renderer?.unmount(); });
    globalThis.fetch = original;
  }
});

test("paging keeps the newest and one older page and stops following discarded details", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const value = String(url);
    if (value.endsWith("/occ-old-2")) return answer({ ...detailAnswer, occurrence: { ...occurrence, id: "occ-old-2", runs: [run], runsTruncated: false } });
    if (value.includes("cursor=page-2")) return answer({ ...pageAnswer, occurrences: [{ ...occurrence, id: "occ-old-2", state: "running" }], nextCursor: "page-3" });
    if (value.includes("cursor=page-3")) return answer({ ...pageAnswer, occurrences: [{ ...done, id: "occ-old-3", state: "skipped" }], nextCursor: null });
    return answer({ ...pageAnswer, nextCursor: "page-2" });
  };
  const { element, watched } = mount();
  let renderer;
  try {
    await act(async () => { renderer = create(element()); });
    await act(async () => { button(renderer, /Show older/).props.onClick(); });
    await act(async () => { button(renderer, /Run now: Running/).props.onClick(); });
    assert.ok(watched.at(-1).some((stream) => stream.kind === "run"));
    await act(async () => { button(renderer, /Show older/).props.onClick(); });
    const shown = text(renderer.toJSON());
    assert.match(shown, /Scheduled: Skipped/);
    assert.match(shown, /Run now: Claimed/);
    assert.doesNotMatch(shown, /Run now: Running/);
    assert.equal(renderer.root.findAllByType("li").length, 3, "two newest rows plus one older row, not accumulated pages");
    assert.deepEqual(watched.at(-1), [{ kind: "occurrence", id: occurrence.id }]);
  } finally { await act(async () => renderer?.unmount()); globalThis.fetch = original; }
});

test("an older page that repeats its requested cursor is refused without duplicate rows", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => answer({ ...pageAnswer, nextCursor: "page-2" });
  const { element } = mount();
  let renderer;
  try {
    await act(async () => { renderer = create(element()); });
    await act(async () => { button(renderer, /Show older/).props.onClick(); });
    assert.match(text(renderer.toJSON()), /checkpoint didn't advance/);
    assert.equal(renderer.root.findAllByType("li").length, 2);
  } finally { await act(async () => renderer?.unmount()); globalThis.fetch = original; }
});

test("a successful older read does not mark a failed newest-page read as fresh", async () => {
  const original = globalThis.fetch;
  let failNewest = false;
  globalThis.fetch = async (url) => {
    if (String(url).includes("cursor=")) return answer({ ...pageAnswer, occurrences: [{ ...done, id: "occ-older-success", state: "skipped" }], nextCursor: null });
    return failNewest ? { ok: false, json: async () => ({ kind: "unavailable" }) } : answer({ ...pageAnswer, nextCursor: "page-2" });
  };
  const { element } = mount();
  let renderer;
  try {
    await act(async () => { renderer = create(element()); });
    failNewest = true;
    await act(async () => { button(renderer, /Re-read now/).props.onClick(); });
    await act(async () => { button(renderer, /Show older/).props.onClick(); });
    const shown = text(renderer.toJSON());
    assert.match(shown, /Scheduled: Skipped/);
    assert.match(shown, /from the earlier read and may be stale/);
  } finally { await act(async () => renderer?.unmount()); globalThis.fetch = original; }
});

for (const [destination, expectedCalls, name] of [
  ["button", 1, "a final older page returns focus from its removed button to Re-read now"],
  ["body", 1, "a final older page repairs the browser's fallback to body focus"],
  ["field", 0, "a final older page does not take focus from a user-selected field"],
]) {
  test(name, async (t) => {
    const original = globalThis.fetch;
    const pending = Promise.withResolvers();
    globalThis.fetch = async (url) => String(url).includes("cursor=")
      ? pending.promise : answer({ ...pageAnswer, nextCursor: "page-2" });
    // Only the DOM focus boundary is substituted; real state, reads and effects run.
    const ownerDocument = { body: {}, activeElement: null };
    // The shared button forwards DOM refs only in a client environment.
    globalThis.document = ownerDocument;
    t.after(() => { delete globalThis.document; });
    let focusCalls = 0;
    const rereadNode = { ownerDocument, focus() { focusCalls += 1; ownerDocument.activeElement = this; } };
    const olderNode = { ownerDocument };
    const selectedField = {};
    const { element } = mount();
    let renderer;
    try {
      await act(async () => {
        renderer = create(element(), { createNodeMock: (node) => {
          if (node.type !== "button") return null;
          if (node.props.children.includes("Re-read now") || node.props.children.includes("Retry")) return rereadNode;
          if (node.props.children.includes("Show older")) return olderNode;
          return null;
        } });
      });
      ownerDocument.activeElement = olderNode;
      await act(async () => { button(renderer, /Show older/).props.onClick(); });
      if (destination === "field") ownerDocument.activeElement = selectedField;
      if (destination === "body") ownerDocument.activeElement = ownerDocument.body;
      await act(async () => { pending.resolve(answer({ ...pageAnswer, occurrences: [{ ...done, id: "occ-last-page" }], nextCursor: null })); });
      assert.equal(button(renderer, /Show older/), undefined);
      assert.equal(focusCalls, expectedCalls);
      assert.equal(ownerDocument.activeElement, destination === "field" ? selectedField : rereadNode);
    } finally {
      await act(async () => { pending.resolve(answer(pageAnswer)); renderer?.unmount(); });
      globalThis.fetch = original;
    }
  });
}

for (const [action, automatic] of [["Show older", false], ["Re-read now", false], ["Show older", true], ["Re-read now", true]]) {
  for (const movedToField of [false, true]) {
    test(`${automatic ? "automatic refresh of " : ""}${action} ${movedToField ? "preserves a user-selected field" : "repairs disabled-button focus"}`, async (t) => {
      const original = globalThis.fetch;
      const pending = Promise.withResolvers();
      let initial = true;
      globalThis.fetch = async () => {
        if (initial) { initial = false; return answer({ ...pageAnswer, nextCursor: "page-2" }); }
        return pending.promise;
      };
      const ownerDocument = { body: {}, activeElement: null };
      // The shared button forwards DOM refs only in a client environment.
      globalThis.document = ownerDocument;
      t.after(() => { delete globalThis.document; });
      const nodes = Object.fromEntries(["Show older", "Re-read now"].map((label) => [label, {
        ownerDocument, focus() { ownerDocument.activeElement = this; },
      }]));
      const field = {};
      const { element } = mount();
      let renderer;
      try {
        await act(async () => {
          renderer = create(element(), { createNodeMock: (node) => {
            if (node.type !== "button") return null;
            if (node.props.children.includes("Retry")) return nodes["Re-read now"];
            return Object.entries(nodes).find(([label]) => node.props.children.includes(label))?.[1] ?? null;
          } });
        });
        ownerDocument.activeElement = nodes[action];
        await act(async () => {
          if (automatic) renderer.update(element({ refreshNonce: 1 }));
          else button(renderer, new RegExp(action)).props.onClick();
        });
        assert.equal(button(renderer, new RegExp(action)).props.disabled, true);
        // A real browser blurs a newly disabled control; selecting a field is intentional.
        ownerDocument.activeElement = movedToField ? field : ownerDocument.body;
        await act(async () => { pending.resolve(answer({ ...pageAnswer, nextCursor: "page-3" })); });
        assert.equal(button(renderer, new RegExp(action)).props.disabled, false);
        assert.equal(ownerDocument.activeElement, movedToField ? field : nodes[action]);
      } finally {
        await act(async () => { pending.resolve(answer(pageAnswer)); renderer?.unmount(); });
        globalThis.fetch = original;
      }
    });
  }
}

const text2 = (renderer) => text(renderer.toJSON());
const allowed = { ...detailAnswer, canCancel: true };

/** Mounts the section with the claimed run open; `answers` are the replies to each cancel in turn. */
async function openForCancel(detail, answers, run) {
  const original = globalThis.fetch;
  const originalUuid = globalThis.crypto.randomUUID;
  const posts = [];
  let current = detail;
  let uuids = 0;
  globalThis.crypto.randomUUID = () => `00000000-0000-4000-8000-00000000000${++uuids}`;
  globalThis.fetch = async (url, init) => {
    if (init?.method === "POST") {
      posts.push([String(url), JSON.parse(init.body)]);
      const answer = answers.shift();
      if (answer instanceof Error) throw answer;
      if (answer.after) current = answer.after;
      if (answer.kind === "cancelled") current = { ...detail, occurrence: { ...detail.occurrence, state: "cancelled" } };
      return { ok: true, status: 200, json: async () => answer };
    }
    return { ok: true, json: async () => String(url).endsWith("/occurrences") ? pageAnswer : current };
  };
  const asked = [];
  const answersTo = { confirm: true };
  let renderer;
  try {
    await act(async () => {
      renderer = create(mount({ confirmCommand: async (options) => { asked.push(options.title); return answersTo.confirm; }, resendMs: 0 }).element());
    });
    await act(async () => { button(renderer, /Run now: Claimed/).props.onClick(); });
    await run({ renderer, posts, asked, answersTo, press: (pattern) => act(async () => { await button(renderer, pattern).props.onClick(); await new Promise((resolve) => setTimeout(resolve, 20)); }) });
  } finally {
    await act(async () => { renderer?.unmount(); });
    globalThis.fetch = original;
    globalThis.crypto.randomUUID = originalUuid;
  }
}

test("Cancel run asks first, sends once, and says cancelled only when Coven does", async () => {
  await openForCancel(allowed, [{ kind: "cancelled" }], async ({ renderer, posts, asked, answersTo, press }) => {
    answersTo.confirm = false;
    await press(/^Cancel run$/);
    assert.equal(asked.length, 1);
    assert.equal(posts.length, 0, "backing out sends nothing");
    answersTo.confirm = true;
    await press(/^Cancel run$/);
    assert.deepEqual(posts, [[`/api/coven-automations/nightly/occurrences/${occurrence.id}`, { command: "cancel", adoptionKey: "cave-00000000-0000-4000-8000-000000000001" }]]);
    assert.match(text2(renderer), /Run cancelled\./);
    assert.equal(button(renderer, /^Cancel run$/), undefined, "a finished run has nothing to cancel");
  });
});

test("Cancel run is absent when Coven doesn't accept it or the run has ended", async () => {
  for (const detail of [detailAnswer, { ...allowed, occurrence: { ...allowed.occurrence, state: "failed" } }, { ...allowed, occurrence: { ...allowed.occurrence, state: "recovery_required" } }]) {
    await openForCancel(detail, [], async ({ renderer }) => {
      assert.match(text2(renderer), /Run: Running/);
      assert.equal(button(renderer, /Cancel run/), undefined);
    });
  }
});

test("a request Coven can move forward is repeated under the same key", async () => {
  await openForCancel(allowed, [{ kind: "pending", resend: true }, { kind: "cancelled" }], async ({ renderer, posts, press }) => {
    await press(/^Cancel run$/);
    assert.equal(posts.length, 2);
    assert.equal(posts[0][1].adoptionKey, posts[1][1].adoptionKey);
    assert.match(text2(renderer), /Run cancelled\./);
  });
});

test("a pending cancel Coven has stored is not repeated, and the next press is a new request", async () => {
  await openForCancel(allowed, [{ kind: "pending", resend: false }, { kind: "cancelled" }], async ({ renderer, posts, press }) => {
    await press(/^Cancel run$/);
    assert.equal(posts.length, 1);
    assert.match(text2(renderer), /Cancel requested\. Coven hasn't stopped this run yet\./);
    assert.doesNotMatch(text2(renderer), /Run cancelled/);
    await press(/^Cancel run$/);
    assert.notEqual(posts[0][1].adoptionKey, posts[1][1].adoptionKey);
  });
});

test("a lost answer says it isn't confirmed, and trying again repeats the same request", async () => {
  await openForCancel(allowed, [new Error("dropped"), new Error("dropped"), { kind: "cancelled" }], async ({ renderer, posts, press }) => {
    await press(/^Cancel run$/);
    assert.equal(posts.length, 2, "resent once on its own");
    assert.match(text2(renderer), /couldn't confirm whether Coven got the request/);
    await press(/^Cancel run$/);
    assert.equal(new Set(posts.map((post) => post[1].adoptionKey)).size, 1);
    assert.match(text2(renderer), /Run cancelled\./);
  });
});

const failedAttempt = { ...detailAnswer.occurrence.runs[0].attempts[0], attemptNumber: 1, state: "failed", settledAt: "2026-10-18T08:31:00.000Z" };
const withAttempts = (attempts, state = "claimed", timeoutAt = "2999-01-01T00:00:00.000Z") => ({
  ...detailAnswer, canCancel: true, canRetry: true,
  occurrence: { ...detailAnswer.occurrence, state, runs: [{ ...detailAnswer.occurrence.runs[0], status: "running", finishedAt: null, timeoutAt, attempts }] },
});
const heldRun = withAttempts([failedAttempt]);
const retriedRun = withAttempts([failedAttempt, { ...failedAttempt, id: "attempt-second", attemptNumber: 2, state: "adopted", settledAt: null }], "planned");

test("Retry run asks first, names the failed attempt, and says when the next one starts", async () => {
  await openForCancel(heldRun, [{ kind: "retried", attemptNumber: 2, after: retriedRun }], async ({ renderer, posts, asked, answersTo, press }) => {
    answersTo.confirm = false;
    await press(/^Retry run$/);
    assert.deepEqual(asked, ["Retry this run?"]);
    assert.equal(posts.length, 0, "backing out sends nothing");
    answersTo.confirm = true;
    await press(/^Retry run$/);
    assert.deepEqual(posts.map((post) => post[1]), [{
      command: "retry", adoptionKey: "cave-00000000-0000-4000-8000-000000000001", runId: heldRun.occurrence.runs[0].id, attemptNumber: 1, disposition: "failed",
    }]);
    assert.match(text2(renderer), /Attempt 2 starts within about a minute\./);
    assert.equal(button(renderer, /^Retry run$/), undefined, "a run that is planned again has nothing to retry");
  });
});

test("Retry run is absent when Coven doesn't accept it, the deadline has passed or an attempt is working", async () => {
  for (const detail of [
    { ...heldRun, canRetry: false }, withAttempts([failedAttempt], "claimed", "2020-01-01T00:00:00.000Z"),
    withAttempts([{ ...failedAttempt, state: "started", settledAt: null }]),
  ]) {
    await openForCancel(detail, [], async ({ renderer }) => {
      assert.equal(button(renderer, /Retry run/), undefined);
      assert.ok(button(renderer, /^Cancel run$/), "Cancel is still there");
    });
  }
});

test("a lost retry answer is repeated under the same key and the same attempt", async () => {
  await openForCancel(heldRun, [new Error("dropped"), new Error("dropped"), { kind: "retried", attemptNumber: 2, after: retriedRun }], async ({ renderer, posts, press }) => {
    await press(/^Retry run$/);
    assert.equal(posts.length, 2, "resent once on its own");
    assert.match(text2(renderer), /couldn't confirm whether Coven got the retry/);
    await press(/^Retry run$/);
    assert.equal(new Set(posts.map((post) => JSON.stringify(post[1]))).size, 1);
  });
});

test("the start note goes away once the new attempt is running", async () => {
  const running = withAttempts([failedAttempt, { ...failedAttempt, id: "attempt-second", attemptNumber: 2, state: "started", settledAt: null }], "running");
  await openForCancel(heldRun, [{ kind: "retried", attemptNumber: 2, after: running }], async ({ renderer, press }) => {
    await press(/^Retry run$/);
    assert.doesNotMatch(text2(renderer), /starts within about a minute/);
  });
});
