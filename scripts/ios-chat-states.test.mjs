import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../apps/ios/CovenCave/CovenCave/", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const states = read("Theme/ChatStates.swift");

test("a failed screen always offers Retry, and its button is full size", () => {
  assert.match(states, /static func failed\(_ title: String, detail: String, retry: @escaping \(\) -> Void\)/);
  assert.match(states, /kind: \.failed, title: title, detail: detail, actionTitle: "Retry", action: retry/);
  assert.match(states, /\.frame\(minWidth: 44, minHeight: 44\)/);
});

test("chat screens share the loading, empty and failed views", () => {
  for (const [path, title] of [
    ["Views/ChatsHomeView.swift", "Couldn’t load chats"],
    ["Views/ConnectorsSettingsView.swift", "Couldn’t load connectors"],
    ["Views/PermissionsView.swift", "Couldn’t load permissions"],
  ]) {
    assert.ok(read(path).includes(`ChatStateView.failed("${title}"`), `${path} uses the shared failure`);
  }
  for (const path of ["Views/ConnectorsSettingsView.swift", "Views/PermissionsView.swift"]) {
    assert.doesNotMatch(read(path), /ProgressView\(\)\.controlSize\(\.large\)/,
      `${path} says what is loading instead of showing a bare spinner`);
  }
});

test("movement on chat screens asks for Reduce Motion first", () => {
  for (const path of ["Views/ChatView.swift", "Views/RootView.swift", "Views/ToastView.swift",
    "Views/ContentZoom.swift", "Views/ChatsHomeView.swift", "Views/NavigationDrawer.swift"]) {
    const source = read(path);
    // A fade (an ease with no movement) is allowed; springs and slides are not.
    for (const [index, line] of source.split("\n").entries()) {
      const moves = /withAnimation\(\.(?:snappy|spring|bouncy)|\.animation\(\.(?:snappy|spring|bouncy)|^\s*\.transition\(\.(?:scale|move)/.test(line);
      assert.ok(!moves, `${path}:${index + 1} moves without checking Reduce Motion: ${line.trim()}`);
    }
  }
  assert.match(states, /static func quick\(reduceMotion: Bool\) -> Animation\? \{\s*reduceMotion \? nil :/);
  assert.match(states, /static func arrival\([^)]*reduceMotion: Bool\) -> AnyTransition \{\s*reduceMotion \? \.opacity/);
  assert.match(states, /static func swap\([^)]*reduceMotion: Bool\) -> AnyTransition \{\s*reduceMotion \? \.opacity/);
});

test("tips describe only what this app does", () => {
  const bubble = read("Views/MessageBubble.swift");
  const hints = bubble.slice(bubble.indexOf("static let hints"), bubble.indexOf("]\n", bubble.indexOf("static let hints")));
  assert.doesNotMatch(hints, /project|task|ritual|conjure|circle|mind/i, "retired screens and in-jokes are not tips");
  assert.ok(hints.split("\n").filter((line) => line.trim().startsWith('"')).length >= 4);
});
