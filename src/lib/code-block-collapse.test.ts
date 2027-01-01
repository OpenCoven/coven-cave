import assert from "node:assert/strict";

const { toggleCodeBlockCollapse, CODE_COLLAPSED_CLASS } = await import("./code-block-collapse.ts");

function makeWrap() {
  const set = new Set<string>();
  return {
    classList: {
      toggle(t: string) { if (set.has(t)) { set.delete(t); return false; } set.add(t); return true; },
      contains: (t: string) => set.has(t),
    },
    has: (t: string) => set.has(t),
  };
}
function makeBtn() {
  const attrs: Record<string, string> = {};
  return { setAttribute: (k: string, v: string) => { attrs[k] = v; }, attrs };
}

// First click collapses; aria reflects collapsed (expanded=false, "Expand code").
{
  const wrap = makeWrap();
  const btn = makeBtn();
  const collapsed = toggleCodeBlockCollapse(wrap, btn);
  assert.equal(collapsed, true, "first toggle collapses");
  assert.ok(wrap.has(CODE_COLLAPSED_CLASS), "collapsed class added");
  assert.equal(btn.attrs["aria-expanded"], "false");
  assert.equal(btn.attrs["aria-label"], "Expand code");
}

// Second click expands; aria reflects expanded (expanded=true, "Collapse code").
{
  const wrap = makeWrap();
  const btn = makeBtn();
  toggleCodeBlockCollapse(wrap, btn);
  const collapsed = toggleCodeBlockCollapse(wrap, btn);
  assert.equal(collapsed, false, "second toggle expands");
  assert.ok(!wrap.has(CODE_COLLAPSED_CLASS), "collapsed class removed");
  assert.equal(btn.attrs["aria-expanded"], "true");
  assert.equal(btn.attrs["aria-label"], "Collapse code");
}

// A labelled block keeps its name through the toggle (#5781).
{
  const classes = new Set<string>();
  const wrap = {
    classList: { toggle: (token: string) => (classes.has(token) ? (classes.delete(token), false) : (classes.add(token), true)) },
    getAttribute: (name: string) => (name === "data-code-label" ? "src/flux.ts" : null),
  };
  const attrs: Record<string, string> = {};
  const btn = { setAttribute: (name: string, value: string) => { attrs[name] = value; } };
  toggleCodeBlockCollapse(wrap, btn);
  assert.equal(attrs["aria-label"], "Expand src/flux.ts");
  toggleCodeBlockCollapse(wrap, btn);
  assert.equal(attrs["aria-label"], "Collapse src/flux.ts");
}

console.log("code-block-collapse.test.ts: ok");
