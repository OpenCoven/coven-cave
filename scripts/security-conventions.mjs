import ts from "typescript";
import { RegExpParser, visitRegExpAST } from "@eslint-community/regexpp";
import { parse } from "yaml";

const parser = new RegExpParser();
const helper = /^(?:escapeHtml(?:Attribute)?|escapeRegExp|escapeRegex)$/i;

function sourceRules(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const results = [];
  function report(node, rule, message) {
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    results.push({ line, key: [rule, node.getText(source)], message });
  }
  function visit(node, encoder = false) {
    if (ts.isFunctionLike(node)) {
      const name = node.name?.getText(source) ?? node.parent?.name?.getText(source) ?? "";
      encoder = encoder || /^(?:escape|encode)/i.test(name);
      if (helper.test(name) && file !== "src/lib/string-literals.ts" && node.body) {
        report(node, "shared", "Import escapeHtml or escapeRegExp from src/lib/string-literals.ts instead of defining another copy.");
      }
    }
    if (encoder && ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
        && node.expression.name.text === "replace") {
      const search = node.arguments[0];
      if (search && (ts.isStringLiteralLike(search) ||
          (ts.isRegularExpressionLiteral(search) && !parser.parseLiteral(search.text).flags.global))) {
        report(node, "encoding", "Use replaceAll or a global pattern in an encoder, or the platform encoder for this output context.");
      }
    }
    if (ts.isRegularExpressionLiteral(node)) {
      // A syntax convention, not an estimate of match complexity. Never run the pattern.
      let depth = 0;
      visitRegExpAST(parser.parseLiteral(node.text), {
        onQuantifierEnter(q) {
          if (q.max === Infinity && ++depth === 2) {
            report(node, "regex", "Keep unbounded repetition to one level. Split the input or use a string operation.");
          }
        },
        onQuantifierLeave(q) { if (q.max === Infinity) depth--; },
      });
    }
    if ((ts.isCallExpression(node) || ts.isNewExpression(node)) && ts.isIdentifier(node.expression)
        && node.expression.text === "RegExp") {
      const pattern = node.arguments?.[0];
      if (pattern && ts.isTemplateExpression(pattern) && pattern.templateSpans.some(({ expression }) =>
        !ts.isCallExpression(expression) || !["escapeRegExp", "RegExp.escape"].includes(expression.expression.getText(source)))) {
        report(pattern, "interpolation", "Use escapeRegExp for literal pattern fragments or use string operations.");
      }
    }
    ts.forEachChild(node, child => visit(child, encoder));
  }
  visit(source);
  return results;
}

function workflowRules(text) {
  const doc = parse(text);
  const jobs = doc?.jobs ?? { composite: doc?.runs };
  const results = [];
  for (const [job, value] of Object.entries(jobs)) {
    const steps = value?.steps ?? [];
    const refs = steps.filter(s => s?.uses?.startsWith("actions/checkout@")).map(s => s.with?.ref ?? "default");
    for (const step of steps) {
      const action = step?.uses?.split("@")[0].toLowerCase();
      if (!action) continue;
      const cache = step.with?.cache;
      if (["actions/cache", "actions/cache/save", "swatinem/rust-cache", "./.github/actions/setup-cave-node"].includes(action)
          || (cache && cache !== "false") || step.with?.["package-manager-cache"] === true) {
        results.push({
          key: ["cache", job, refs, action, step.with],
          message: `Job ${job}: use the cache-free candidate setup in full-validation.yml. Keep shared cache publication out of validation steps.`,
        });
      }
    }
  }
  return results;
}

// Count occurrences, so copying an existing exception is still a new use.
export function additions(file, before, after) {
  const rules = file.startsWith(".github/") ? workflowRules : text => sourceRules(file, text);
  const allowance = new Map();
  for (const { key } of rules(before)) {
    const id = JSON.stringify(key);
    allowance.set(id, (allowance.get(id) ?? 0) + 1);
  }
  return rules(after).filter(({ key }) => {
    const id = JSON.stringify(key);
    if (!allowance.get(id)) return true;
    allowance.set(id, allowance.get(id) - 1);
    return false;
  });
}
