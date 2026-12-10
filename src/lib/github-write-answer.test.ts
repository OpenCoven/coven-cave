// @ts-nocheck
// #6769: whether a GitHub write may have landed, from Cave's status and answer.
import assert from "node:assert/strict";
import { isUncertainGitHubWrite } from "./github-write-answer.ts";

// A readable `ok: true` says Cave reported the write done. A non-2xx status on
// that answer contradicts it, so the outcome is unknown and a blind resend
// could post twice.
assert.equal(isUncertainGitHubWrite(500, { ok: true }), true, "500 with ok: true is uncertain");
assert.equal(isUncertainGitHubWrite(502, { ok: true }), true, "502 with ok: true is uncertain");
assert.equal(isUncertainGitHubWrite(302, { ok: true }), true, "a redirect with ok: true is uncertain");

// A successful status with ok: true is a confirmed write.
assert.equal(isUncertainGitHubWrite(200, { ok: true }), false, "200 with ok: true is confirmed");
assert.equal(isUncertainGitHubWrite(201, { ok: true }), false, "201 with ok: true is confirmed");

// A 4xx is a definite refusal, whatever the body says, unless Cave marks it ambiguous.
assert.equal(isUncertainGitHubWrite(404, { ok: true }), false, "a 4xx stays definite");
assert.equal(isUncertainGitHubWrite(422, { ok: false, error: "Validation failed" }), false);
assert.equal(isUncertainGitHubWrite(409, { ok: false, code: "ambiguous-write" }), true);

// A readable ok: false is a definite failure on any status.
assert.equal(isUncertainGitHubWrite(500, { ok: false }), false, "500 with ok: false is definite");
assert.equal(isUncertainGitHubWrite(200, { ok: false }), false);

// Unchanged: a dropped connection, Cave's ambiguous-write code and unreadable answers stay uncertain.
assert.equal(isUncertainGitHubWrite(0, null), true, "status 0 is uncertain");
assert.equal(isUncertainGitHubWrite(500, { ok: false, code: "ambiguous-write" }), true);
assert.equal(isUncertainGitHubWrite(500, null), true, "an unreadable 5xx is uncertain");
assert.equal(isUncertainGitHubWrite(200, null), true, "an unreadable 200 is uncertain");
assert.equal(isUncertainGitHubWrite(200, { ok: "yes" }), true, "a non-boolean ok is unreadable");

console.log("github-write-answer: ok");
