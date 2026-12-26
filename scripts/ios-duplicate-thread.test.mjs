import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readIosAppModelSource } from "./lib/read-ios-app-model.mjs";
const read = (rel) => readFile(new URL(`../${rel}`, import.meta.url), "utf8");
const iosRoot = "apps/ios/CovenCave/CovenCave";

const model = readIosAppModelSource();
const familiarThreads = await read(`${iosRoot}/Views/FamiliarThreadsView.swift`);

assert.match(model, /func duplicateThread\(_ thread: ChatThread\) -> ChatThread/, "AppModel should duplicate a thread");
assert.match(model, /title: "\\\(thread\.title\) \(copy\)"/, "the copy's title is suffixed with (copy)");
assert.match(model, /familiarIds: thread\.familiarIds/, "the copy keeps the participants");
assert.match(model, /thread\.messages\.map \{ message in[\s\S]*DisplayMessage\.duplicate\(of: message\)/, "the copy carries fresh message copies and retry controls");
assert.match(model, /let copy = ChatThread\(title:[\s\S]*threads\.insert\(copy, at: 0\)\s*persistThreads\(\)/, "inserts and persists the copy");
// No server session copied — duplicate starts clean.
assert.doesNotMatch(model, /func duplicateThread[\s\S]*sessionIds/, "the duplicate should not copy server sessionIds");

// Duplicating is a thread affordance, so it lives in the session picker; the
// Chats home lists familiars and has no thread rows.
for (const [name, src] of [["FamiliarThreadsView", familiarThreads]]) {
  assert.match(src, /Button \{ app\.duplicateThread\(thread\) \} label: \{[\s\S]*Label\("Duplicate", systemImage: "plus\.square\.on\.square"\)/, `${name} should offer a Duplicate action`);
}

console.log("ios-duplicate-thread.test.mjs: ok");
