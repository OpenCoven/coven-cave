import assert from "node:assert/strict";

export async function readChatSse(response: Response) {
  const body = await response.text();
  assert.equal(response.status, 200, body);
  const events = body
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice("data: ".length)));
  return { body, events };
}

export async function readChatSseEvents(response: Response) {
  return (await readChatSse(response)).events;
}
