// @ts-nocheck
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { SLASH_COMMANDS, matchSlash, canonicalize, inlineSlashInvocation } from "./slash-commands.ts";

const canvas = SLASH_COMMANDS.find((c) => c.name === "/canvas");
assert.ok(canvas, "/canvas is registered");
assert.ok(canvas.argPlaceholder, "/canvas advertises an argument");
assert.ok(matchSlash("/can").some((c) => c.name === "/canvas"), "/can autocompletes to /canvas");
assert.equal(canonicalize("/canvas"), "/canvas", "/canvas canonicalizes to itself");

const image = SLASH_COMMANDS.find((c) => c.name === "/image");
assert.ok(image, "/image is registered");
assert.ok(image.argPlaceholder, "/image advertises an argument");
assert.equal(image.section, "chat", "/image lives in the chat section");
assert.ok(matchSlash("/ima").some((c) => c.name === "/image"), "/ima autocompletes to /image");
assert.equal(canonicalize("/img"), "/image", "/img aliases to /image");
assert.equal(canonicalize("/imagine"), "/image", "/imagine aliases to /image");

const diagram = SLASH_COMMANDS.find((c) => c.name === "/diagram");
assert.ok(diagram, "/diagram is registered");
assert.ok(diagram.argPlaceholder, "/diagram advertises an optional starting brief");
assert.equal(diagram.section, "chat", "/diagram lives in the chat section");
assert.ok(matchSlash("/dia").some((c) => c.name === "/diagram"), "/dia autocompletes to /diagram");
assert.equal(canonicalize("/diagram"), "/diagram", "/diagram canonicalizes to itself");

// A second line ends the command. With the slash at the very start, the search
// for an earlier one used to find it again for ever and freeze the page. The
// vm limit turns a loop into a failure instead of a hung run.
const invocationIn = (text: string) =>
  runInNewContext("run()", { run: () => inlineSlashInvocation(text, text.length) }, { timeout: 2_000 }) as ReturnType<typeof inlineSlashInvocation>;
for (const text of ["/save\n", "/canvas a poster\nwith stars", "/\n\n"]) {
  assert.equal(invocationIn(text), null, JSON.stringify(text));
}
assert.equal(invocationIn("/save one\n/can")?.commandToken, "/can", "a command on the second line still opens the menu");

console.log("slash-commands: ok");
