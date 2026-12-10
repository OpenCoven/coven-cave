// PostCSS plugin: undo the color-mix() fallback Tailwind writes (#6773).
//
// @tailwindcss/postcss rewrites every declaration that mixes a variable or
// currentcolor, in Cave's own sheets as well as in utilities:
//
//   .x { background: color-mix(in oklch, var(--accent) 14%, transparent) }
//
// becomes a fallback with the mix removed, plus the original behind a feature
// query:
//
//   .x { background: var(--accent) }
//   @supports (color: color-mix(in lab, red, red)) {
//     .x { background: color-mix(in oklch, var(--accent) 14%, transparent) }
//   }
//
// The fallback is for Safari before 16.2 and Chromium before 111. The build
// targets Chrome 111 and Safari 16.4 (Next's default browserslist), which all
// have color-mix(), so the pair is dead weight: 59 KB of the root stylesheet
// and 119 KB across all CSS when this was written. The plugin has no switch
// for it, so this runs after Tailwind and restores the single declaration.
//
// It only touches a block that matches Tailwind's exact output: the feature
// query above, holding one declaration (or its vendor-prefixed copies),
// directly after the fallback for the same property. Anything else is left
// as written.
"use strict";

const CONDITION = /^\(\s*color\s*:\s*color-mix\(\s*in\s+lab\s*,\s*red\s*,\s*red\s*\)\s*\)$/i;

/** The node before `node`, skipping comments. */
function previous(node) {
  let prev = node.prev();
  while (prev && prev.type === "comment") prev = prev.prev();
  return prev;
}

/** The only child of `container`, ignoring comments; undefined otherwise. */
function onlyChild(container) {
  const nodes = (container.nodes ?? []).filter((node) => node.type !== "comment");
  return nodes.length === 1 ? nodes[0] : undefined;
}

function sameSelector(a, b) {
  return a.selector.replace(/\s+/g, " ").trim() === b.selector.replace(/\s+/g, " ").trim();
}

/**
 * Development shape: Tailwind nests the query inside the rule, right after
 * the fallback declaration.
 */
function restoreNested(atRule) {
  const mixed = onlyChild(atRule);
  if (!mixed || mixed.type !== "decl") return false;
  const fallback = previous(atRule);
  if (!fallback || fallback.type !== "decl" || fallback.prop !== mixed.prop) return false;
  fallback.value = mixed.value;
  fallback.important = mixed.important;
  atRule.remove();
  return true;
}

/**
 * Production shape: Tailwind's optimizer has lifted the query out, so it
 * follows the rule that holds the fallback. Usually that rule has the same
 * selector.
 *
 * When the fallback equals a neighbouring rule the optimizer joins the two
 * (`.border-x, .border-x\/30 { border-color: var(--x) }`), so the fallback is
 * that rule's only declaration and the selector is one of several. There the
 * selector leaves the list and the query's own rule takes its place.
 */
function restoreLifted(atRule) {
  const inner = onlyChild(atRule);
  if (!inner || inner.type !== "rule") return false;
  // One declaration, or the same one repeated with vendor prefixes.
  const mixed = inner.nodes.filter((node) => node.type !== "comment");
  if (mixed.length === 0 || mixed.some((node) => node.type !== "decl")) return false;
  const props = new Set(mixed.map((decl) => decl.prop));
  const before = previous(atRule);
  if (!before || before.type !== "rule") return false;
  const fallbacks = before.nodes.filter((node) => node.type === "decl" && props.has(node.prop));
  if (new Set(fallbacks.map((decl) => decl.prop)).size !== props.size) return false;

  if (sameSelector(before, inner)) {
    // The optimizer moves some declarations (display, flex) to the end of a
    // rule, so a fallback is not always the rule's last declaration. The mix
    // goes at the end of the rule, which is where the query applied it.
    for (const fallback of fallbacks) fallback.remove();
    before.append(mixed);
    atRule.remove();
    return "merged";
  }

  // Joined with a neighbour: the rule must hold nothing but the fallback.
  if (before.nodes.some((node) => node.type !== "comment" && !fallbacks.includes(node))) return false;
  const shared = new Set(inner.selectors);
  const kept = before.selectors.filter((selector) => !shared.has(selector));
  if (kept.length === 0 || kept.length !== before.selectors.length - shared.size) return false;
  before.selectors = kept;
  atRule.replaceWith(inner);
  return "split";
}

/** Fold a rule into the rule before it when both have the same selector. */
function mergeIntoPrevious(rule) {
  const before = rule.prev();
  if (!before || before.type !== "rule" || !sameSelector(before, rule)) return;
  before.append(rule.nodes);
  rule.remove();
}

function dropColorMixFallback() {
  return {
    postcssPlugin: "cave-drop-color-mix-fallback",
    OnceExit(root) {
      const queries = [];
      root.walkAtRules("supports", (atRule) => {
        if (CONDITION.test(atRule.params.trim())) queries.push(atRule);
      });
      for (const atRule of queries) {
        const after = atRule.next();
        const lifted = atRule.parent?.type !== "rule";
        const restored = lifted ? restoreLifted(atRule) : restoreNested(atRule);
        // Lifting split one rule into three. With the query gone the two
        // halves are neighbours again, so rejoin them: nothing sits between.
        if (restored === "merged" && after?.type === "rule") mergeIntoPrevious(after);
      }
    },
  };
}
dropColorMixFallback.postcss = true;

module.exports = dropColorMixFallback;
