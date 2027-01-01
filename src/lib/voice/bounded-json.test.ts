import assert from "node:assert/strict";
import test from "node:test";
import { JsonBodyTooLargeError, parseBoundedJsonBody } from "./bounded-json.ts";

const post = (body: BodyInit | null, headers: Record<string, string> = {}) =>
  new Request("http://localhost/x", { method: "POST", body, headers, duplex: "half" } as RequestInit);
const chunks = (...parts: string[]) => {
  let pulled = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulled === parts.length) controller.close();
      else controller.enqueue(new TextEncoder().encode(parts[pulled++]));
    },
  }, { highWaterMark: 0 });
  return { stream, pulled: () => pulled };
};

test("a small body is read, also when it arrives in pieces", async () => {
  assert.deepEqual(await parseBoundedJsonBody(post('{"a":1}'), 7), { a: 1 });
  assert.deepEqual(await parseBoundedJsonBody(post(chunks('{"a"', ":1}").stream), 7), { a: 1 });
});

test("a body that says it is too large is refused before it is read", async () => {
  const body = chunks("{}");
  await assert.rejects(parseBoundedJsonBody(post(body.stream, { "content-length": "99" }), 10), JsonBodyTooLargeError);
  assert.equal(body.pulled(), 0);
});

test("a body in pieces cannot go past the limit, and reading stops there", async () => {
  const body = chunks("[1,", "2,3", ",4,5,6,7", "]");
  await assert.rejects(parseBoundedJsonBody(post(body.stream), 5), JsonBodyTooLargeError);
  assert.equal(body.pulled(), 2);
});

test("an empty, broken or badly encoded body is an error", async () => {
  await assert.rejects(parseBoundedJsonBody(post(null), 10), SyntaxError);
  await assert.rejects(parseBoundedJsonBody(post("{"), 10), SyntaxError);
  await assert.rejects(parseBoundedJsonBody(post(new Uint8Array([0x22, 0xff, 0x22])), 10), TypeError);
});
