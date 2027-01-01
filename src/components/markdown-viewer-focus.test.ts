import assert from "node:assert/strict";
import test from "node:test";
import { captureViewerFocus } from "./markdown-viewer-focus.ts";

/** One chat turn or Markdown block, with the buttons now drawn in it. */
class Scope {
  isConnected = true;
  buttons: Button[] = [];
  querySelectorAll() { return this.buttons; }
}
class Button {
  isConnected = true;
  focused = 0;
  readonly scopes: Record<string, Scope>;
  constructor(scopes: Record<string, Scope>) { this.scopes = scopes; }
  closest(selector: string) { return this.scopes[selector] ?? null; }
  focus() { this.focused += 1; }
}
const capture = (button: Button) => captureViewerFocus(button as unknown as HTMLElement, ".expand");

function turnWith(count: number, selector = "[data-turn-id]") {
  const turn = new Scope();
  const draw = () => { turn.buttons = Array.from({ length: count }, () => new Button({ [selector]: turn })); };
  draw();
  return { turn, redraw: () => { for (const button of turn.buttons) button.isConnected = false; draw(); } };
}

test("closing a viewer returns to the button that opened it, even if it has moved", () => {
  const { turn } = turnWith(2);
  const opener = turn.buttons[1];
  const restore = capture(opener);
  turn.buttons.unshift(new Button({}));
  restore();
  assert.equal(opener.focused, 1);
});

for (const selector of ["[data-turn-id]", ".cave-md"]) {
  test(`when ${selector} was drawn again, focus goes to the button in the same place`, () => {
    const { turn, redraw } = turnWith(3, selector);
    const opener = turn.buttons[1];
    const restore = capture(opener);
    redraw();
    restore();
    assert.deepEqual(turn.buttons.map((button) => button.focused), [0, 1, 0]);
    assert.equal(opener.focused, 0);
  });
}

test("the whole turn is searched, not just the block the button sat in", () => {
  const { turn, redraw } = turnWith(2);
  const block = new Scope();
  block.buttons = [turn.buttons[1]];
  turn.buttons[1].scopes[".cave-md"] = block;
  const restore = capture(turn.buttons[1]);
  redraw();
  restore();
  assert.deepEqual(turn.buttons.map((button) => button.focused), [0, 1]);
});

test("nothing is focused when the turn is gone or now holds fewer buttons", () => {
  const gone = turnWith(1);
  const restoreGone = capture(gone.turn.buttons[0]);
  gone.redraw();
  gone.turn.isConnected = false;
  restoreGone();
  assert.equal(gone.turn.buttons[0].focused, 0);

  const shorter = turnWith(2);
  const restoreShorter = capture(shorter.turn.buttons[1]);
  shorter.redraw();
  shorter.turn.buttons.pop();
  assert.doesNotThrow(restoreShorter);
  assert.equal(shorter.turn.buttons[0].focused, 0);
});

test("a button outside any message that has gone is left alone", () => {
  const stray = new Button({});
  const restore = capture(stray);
  stray.isConnected = false;
  assert.doesNotThrow(restore);
  assert.equal(stray.focused, 0);
});
