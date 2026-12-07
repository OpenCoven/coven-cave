// Read-only, conservative static summaries. This is not execution/contract proof.
import { createHash } from "node:crypto";
import path from "node:path";
import ts from "typescript";

const MODES = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
const symbol = (name) => `symbol:${name}`;
const exported = (name) => `export:${name}`;
const text = (node) => node && (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) ? node.text : null;
const modifier = (node, kind) => node?.modifiers?.some((m) => m.kind === kind);
const each = (node, fn) => { fn(node); ts.forEachChild(node, (child) => each(child, fn)); };

export function javascriptModuleFacts(file, ast, aliases, resolve, invocationTarget, moduleCapability = () => null) {
  const facts = { file, seeds: new Map(), edges: [], links: [], namespaces: [], stars: [], exports: new Set(), specifiers: new Set(), calls: [], captures: [] };
  const functions = new Map();
  const point = (node) => {
    const p = ast.getLineAndCharacterOfPosition(node.getStart(ast));
    return { line: p.line + 1, column: p.character + 1 };
  };
  const edge = (from, to) => facts.edges.push([from, to]);
  const expose = (name, targets) => { if (typeof name !== "string") return; facts.exports.add(name); for (const target of targets) edge(exported(name), target); };
  const seed = (node, caps) => {
    const set = facts.seeds.get(node) ?? new Set();
    for (const cap of caps) set.add(cap);
    facts.seeds.set(node, set);
  };
  for (const [name, caps] of aliases) seed(symbol(name), caps);
  each(ast, (node) => { if (ts.isFunctionLike(node) && node.body) functions.set(node, `function:${node.getStart(ast)}`); });
  function references(node) {
    return referencePaths(node, false);
  }
  function referencePaths(node, qualifiedOnly) {
    if (!node) return [];
    const descend = (part) => referencePaths(part, qualifiedOnly);
    if (functions.has(node)) return [functions.get(node)];
    if (ts.isIdentifier(node)) return [symbol(node.text)];
    if (ts.isParenthesizedExpression(node) || ts.isAwaitExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node)) return descend(node.expression);
    if (ts.isSpreadElement(node) || ts.isSpreadAssignment(node)) return descend(node.expression);
    if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap(descend);
    if (ts.isObjectLiteralExpression(node)) return node.properties.flatMap((part) => {
      if (ts.isPropertyAssignment(part)) return descend(part.initializer);
      if (ts.isShorthandPropertyAssignment(part)) return descend(part.name);
      if (ts.isSpreadAssignment(part)) return descend(part.expression);
      return functions.has(part) ? descend(part) : [];
    });
    if (ts.isConditionalExpression(node)) return [...descend(node.whenTrue), ...descend(node.whenFalse)];
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.CommaToken) return descend(node.right);
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.QuestionQuestionEqualsToken, ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.AmpersandAmpersandEqualsToken].includes(node.operatorToken.kind)) {
      return [...descend(node.left), ...descend(node.right)];
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const key = ts.isPropertyAccessExpression(node) ? node.name.text : text(node.argumentExpression);
      const base = descend(node.expression);
      if (!key || ["bind", "call", "apply"].includes(key)) return base;
      // Project only the qualified chain, never every retained fallback.
      // Re-projecting fallbacks manufactures exponentially many subsequences.
      const qualified = qualifiedOnly ? base : referencePaths(node.expression, true);
      const projected = qualified.filter((r) => r.startsWith("symbol:")).map((r) => `${r}.${key}`);
      return qualifiedOnly ? projected : [...base, ...projected];
    }
    if (ts.isCallExpression(node)) {
      if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "bind") return descend(node.expression.expression);
      if (resolve(node.expression).has("util.promisify")) return descend(node.arguments[0]);
    }
    return [];
  }
  function pattern(name, refs, qualifiedRefs = refs) {
    if (ts.isIdentifier(name)) { for (const ref of refs) edge(symbol(name.text), ref); }
    else if (ts.isBinaryExpression(name) && name.operatorToken.kind === ts.SyntaxKind.EqualsToken) pattern(name.left, [...refs, ...references(name.right)], [...qualifiedRefs, ...referencePaths(name.right, true)]);
    else if (ts.isObjectBindingPattern(name)) {
      for (const part of name.elements) {
        const key = !part.dotDotDotToken && text(part.propertyName ?? part.name);
        const projected = key ? qualifiedRefs.filter((r) => r.startsWith("symbol:")).map((r) => `${r}.${key}`) : [];
        const qualified = part.dotDotDotToken ? qualifiedRefs : projected;
        pattern(part.name, [...refs, ...projected, ...references(part.initializer)], [...qualified, ...referencePaths(part.initializer, true)]);
      }
    } else if (ts.isArrayBindingPattern(name) || ts.isArrayLiteralExpression(name)) {
      for (const [index, part] of name.elements.entries()) {
        if (ts.isOmittedExpression(part)) continue;
        const binding = ts.isBindingElement(part);
        const rest = binding ? part.dotDotDotToken : ts.isSpreadElement(part);
        const target = binding ? part.name : ts.isSpreadElement(part) ? part.expression : part;
        const properties = rest ? [] : qualifiedRefs.filter((r) => r.startsWith("symbol:")).map((r) => `${r}.${index}`);
        pattern(target, [...refs, ...properties, ...(binding ? references(part.initializer) : [])], [...(rest ? qualifiedRefs : properties), ...(binding ? referencePaths(part.initializer, true) : [])]);
      }
    } else if (ts.isObjectLiteralExpression(name)) {
      for (const part of name.properties) {
        if (ts.isPropertyAssignment(part)) {
          const key = text(part.name);
          const projected = key ? qualifiedRefs.filter((r) => r.startsWith("symbol:")).map((r) => `${r}.${key}`) : [];
          pattern(part.initializer, [...refs, ...projected], projected);
        } else if (ts.isShorthandPropertyAssignment(part)) {
          const projected = qualifiedRefs.filter((r) => r.startsWith("symbol:")).map((r) => `${r}.${part.name.text}`);
          pattern(part.name, [...refs, ...projected, ...references(part.objectAssignmentInitializer)], [...projected, ...referencePaths(part.objectAssignmentInitializer, true)]);
        } else if (ts.isSpreadAssignment(part)) pattern(part.expression, refs, qualifiedRefs);
      }
    }
  }
  const localLoad = (node) => {
    while (node && (ts.isAwaitExpression(node) || ts.isParenthesizedExpression(node))) node = node.expression;
    if (!node || !ts.isCallExpression(node)) return null;
    if (node.expression.kind !== ts.SyntaxKind.ImportKeyword && !resolve(node.expression).has("@module-loader")) return null;
    return text(node.arguments[0]);
  };
  const bindModule = (patternNode, specifier, callableDefault = false) => {
    if (ts.isIdentifier(patternNode)) facts.namespaces.push({ prefix: patternNode.text, specifier, callableDefault });
    else if (ts.isObjectBindingPattern(patternNode)) {
      for (const part of patternNode.elements) {
        const name = !part.dotDotDotToken && text(part.propertyName ?? part.name);
        if (name && ts.isIdentifier(part.name)) facts.links.push({ from: symbol(part.name.text), specifier, name });
      }
    }
  };
  each(ast, (node) => {
    // Dependency sealing is broader than supported value propagation. Even a
    // side-effect import or unsupported namespace re-export evaluates a module.
    if ((ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) || (ts.isExportDeclaration(node) && !node.isTypeOnly)) {
      const specifier = text(node.moduleSpecifier);
      if (specifier) facts.specifiers.add(specifier);
    }
    if (ts.isCallExpression(node)) {
      const specifier = localLoad(node);
      if (specifier) facts.specifiers.add(specifier);
    }
    if (ts.isFunctionDeclaration(node) && functions.has(node)) {
      if (node.name) edge(symbol(node.name.text), functions.get(node));
      if (modifier(node, ts.SyntaxKind.ExportKeyword)) expose(modifier(node, ts.SyntaxKind.DefaultKeyword) ? "default" : node.name?.text, [functions.get(node)]);
    }
    if (ts.isParameter(node)) pattern(node.name, references(node.initializer));
    if (ts.isVariableDeclaration(node)) {
      pattern(node.name, references(node.initializer));
      const load = localLoad(node.initializer);
      if (load) bindModule(node.name, load, true);
      if (modifier(node.parent?.parent, ts.SyntaxKind.ExportKeyword) && ts.isIdentifier(node.name)) expose(node.name.text, [symbol(node.name.text)]);
    }
    if (ts.isImportDeclaration(node) && node.importClause && !node.importClause.isTypeOnly) {
      const specifier = text(node.moduleSpecifier), clause = node.importClause;
      if (!specifier) return;
      if (clause.name) facts.links.push({ from: symbol(clause.name.text), specifier, name: "default" });
      if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) facts.namespaces.push({ prefix: clause.namedBindings.name.text, specifier });
      if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) for (const part of clause.namedBindings.elements) {
        if (!part.isTypeOnly) facts.links.push({ from: symbol(part.name.text), specifier, name: (part.propertyName ?? part.name).text });
      }
    }
    if (ts.isImportEqualsDeclaration(node) && !node.isTypeOnly && ts.isExternalModuleReference(node.moduleReference)) {
      const specifier = text(node.moduleReference.expression);
      if (specifier) { facts.specifiers.add(specifier); facts.namespaces.push({ prefix: node.name.text, specifier, callableDefault: true }); }
    }
    if (ts.isExportDeclaration(node) && !node.isTypeOnly) {
      const specifier = text(node.moduleSpecifier);
      const primitive = specifier && moduleCapability(specifier);
      if (!node.exportClause && specifier) {
        facts.stars.push(specifier);
        if (primitive) seed("wildcard-exports", [primitive]);
      }
      if (node.exportClause && ts.isNamespaceExport(node.exportClause) && specifier) {
        facts.exports.add(node.exportClause.name.text);
        facts.links.push({ from: exported(node.exportClause.name.text), specifier, namespace: true });
        if (primitive) seed(exported(node.exportClause.name.text), [primitive]);
      }
      if (node.exportClause && ts.isNamedExports(node.exportClause)) for (const part of node.exportClause.elements) {
        if (part.isTypeOnly) continue;
        facts.exports.add(part.name.text);
        if (primitive) seed(exported(part.name.text), [`${primitive}.${(part.propertyName ?? part.name).text}`]);
        if (specifier) facts.links.push({ from: exported(part.name.text), specifier, name: (part.propertyName ?? part.name).text });
        else edge(exported(part.name.text), symbol((part.propertyName ?? part.name).text));
      }
    }
    if (ts.isExportAssignment(node)) expose("default", references(node.expression));
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsToken, ts.SyntaxKind.QuestionQuestionEqualsToken, ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.AmpersandAmpersandEqualsToken].includes(node.operatorToken.kind)) {
      const refs = references(node.right);
      pattern(node.left, refs);
      const left = node.left.getText(ast);
      if (/^(?:module\.exports\.|exports\.)[A-Za-z_$][\w$]*$/.test(left)) expose(left.split(".").at(-1), refs);
      if (left === "module.exports") {
        expose("default", refs);
        if (ts.isObjectLiteralExpression(node.right)) for (const part of node.right.properties) {
          if (ts.isShorthandPropertyAssignment(part)) expose(part.name.text, [symbol(part.name.text)]);
          else if (ts.isPropertyAssignment(part) && text(part.name)) expose(text(part.name), references(part.initializer));
        }
      }
    }
  });
  function walk(node, owner = "module") {
    if (functions.has(node)) owner = functions.get(node);
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const original = resolve(node.expression);
      const target = invocationTarget(node, original);
      const refs = target === node.expression ? references(target) : [...references(node.expression), ...references(target)];
      const direct = target === node.expression ? original : new Set([...original, ...resolve(target)]);
      seed(owner, direct);
      for (const ref of refs) edge(owner, ref);
      // Inline expressions can contain commands, credentials or paths. Source
      // position plus syntax kind identifies the site without copying values.
      facts.calls.push({ ...point(node), refs, direct, label: ts.SyntaxKind[node.expression.kind] });
      for (const argument of node.arguments ?? []) {
        const argumentRefs = references(argument);
        // A caller can delegate execution through a callback (including a
        // Promise executor). Retain that capability in its own summary too.
        for (const ref of argumentRefs) edge(owner, ref);
        facts.captures.push({ ...point(argument), refs: argumentRefs, kind: "escape", label: "wrapper-argument-delegation" });
      }
    }
    if ((ts.isReturnStatement(node) && node.expression) || (ts.isArrowFunction(node) && !ts.isBlock(node.body))) {
      const value = ts.isReturnStatement(node) ? node.expression : node.body;
      const refs = references(value);
      // Returning a capability can delegate later execution to a consumer.
      // Retain it conservatively without claiming the factory executes it.
      for (const ref of refs) edge(owner, ref);
      facts.captures.push({ ...point(node), refs, kind: "escape", label: "wrapper-return-delegation" });
    }
    if (ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node)) {
      const parts = ts.isArrayLiteralExpression(node) ? node.elements : node.properties.flatMap((p) => ts.isPropertyAssignment(p) ? [p.initializer] : ts.isShorthandPropertyAssignment(p) ? [p.name] : functions.has(p) ? [p] : []);
      facts.captures.push({ ...point(node), refs: parts.flatMap(references), kind: "source-review", label: "wrapper-container-delegation" });
    }
    if (ts.isVariableDeclaration(node) && node.initializer && ts.isCallExpression(node.initializer) && !references(node.initializer).length) facts.captures.push({ ...point(node), refs: references(node.initializer.expression), kind: "source-review", label: "wrapper-result-delegation" });
    ts.forEachChild(node, (child) => walk(child, owner));
  }
  walk(ast);
  return facts;
}

/** Only resolve among the source units already read by the owning scanner. */
export function connectJavascriptModules(models, { maxInsertions = 2_000_000, resolutionContext = [], aliasPaths = { "@/*": ["./src/*"] } } = {}) {
  if (!Number.isSafeInteger(maxInsertions) || maxInsertions < 0 || maxInsertions > 2_000_000) throw new RangeError("Invalid static graph propagation budget");
  const graph = new Map(), reverse = new Map(), dependencies = new Map(), exports = new Map();
  const id = (file, local) => `${file}\0${local}`;
  const caps = (node) => { if (!graph.has(node)) graph.set(node, new Set()); return graph.get(node); };
  const link = (from, to) => { const set = reverse.get(to) ?? new Set(); set.add(from); reverse.set(to, set); caps(from); caps(to); };
  function resolveModule(file, specifier) {
    if (!specifier) return [];
    const bases = [];
    if (specifier.startsWith(".")) bases.push(path.posix.join(path.posix.dirname(file), specifier));
    else for (const [pattern, targets] of Object.entries(aliasPaths)) {
      if (!Array.isArray(targets)) continue;
      const star = pattern.indexOf("*");
      let capture;
      if (star < 0) { if (pattern !== specifier) continue; capture = ""; }
      else {
        if (pattern.indexOf("*", star + 1) >= 0) continue;
        const prefix = pattern.slice(0, star), suffix = pattern.slice(star + 1);
        if (!specifier.startsWith(prefix) || !specifier.endsWith(suffix) || specifier.length < prefix.length + suffix.length) continue;
        capture = specifier.slice(prefix.length, specifier.length - suffix.length);
      }
      for (const target of targets) if (typeof target === "string" && target.split("*").length <= 2) bases.push(target.replace("*", capture));
    }
    const names = [];
    for (const raw of bases) {
      const base = path.posix.normalize(raw);
      names.push(base);
      if (/\.(?:js|mjs|cjs)$/.test(base)) names.push(...MODES.map((ext) => base.replace(/\.(?:js|mjs|cjs)$/, ext)));
      if (!path.posix.extname(base)) names.push(...MODES.map((ext) => `${base}${ext}`), ...MODES.map((ext) => `${base}/index${ext}`));
    }
    return [...new Set(names.filter((name) => models.has(name)))];
  }
  for (const [file, model] of models) {
    exports.set(file, new Set(model.exports));
    const specs = [...model.specifiers, ...model.links.map((r) => r.specifier), ...model.namespaces.map((r) => r.specifier), ...model.stars];
    dependencies.set(file, new Set(specs.flatMap((s) => resolveModule(file, s))));
  }
  // Export-name sets are finite, including cyclic barrel graphs.
  let changed;
  do {
    changed = false;
    for (const [file, model] of models) for (const specifier of model.stars) for (const target of resolveModule(file, specifier)) for (const name of exports.get(target)) {
      if (name !== "default" && !exports.get(file).has(name)) { exports.get(file).add(name); changed = true; }
    }
  } while (changed);
  for (const [file, model] of models) {
    for (const [local, seeds] of model.seeds) for (const cap of seeds) caps(id(file, local)).add(cap);
    for (const [from, to] of model.edges) link(id(file, from), id(file, to));
    for (const ref of model.links) for (const target of resolveModule(file, ref.specifier)) {
      // Namespace re-exports carry the finite union of known target exports.
      if (ref.namespace) {
        for (const name of exports.get(target)) link(id(file, ref.from), id(target, exported(name)));
        link(id(file, ref.from), id(target, "wildcard-exports"));
      } else {
        link(id(file, ref.from), id(target, exported(ref.name)));
        // export-star carries named exports, never the default export.
        if (ref.name !== "default") link(id(file, ref.from), id(target, "wildcard-exports"));
      }
    }
    for (const ref of model.namespaces) for (const target of resolveModule(file, ref.specifier)) {
      // Propagate namespace identity only through finite plain-name aliases.
      // Arbitrary member projections remain delegation obligations, not an
      // unbounded expansion such as a = b.field; b = a.
      const prefixes = new Set([symbol(ref.prefix)]);
      let more;
      do {
        more = false;
        for (const [from, to] of model.edges) if (from.startsWith("symbol:") && !from.slice(7).includes(".") && prefixes.has(to) && !prefixes.has(from)) { prefixes.add(from); more = true; }
      } while (more);
      for (const prefix of prefixes) link(id(file, prefix), id(target, "wildcard-exports"));
      for (const prefix of prefixes) for (const name of exports.get(target)) {
        link(id(file, `${prefix}.${name}`), id(target, exported(name)));
        // An unresolved computed selector may choose any known export. Keep
        // that finite capability union on the namespace itself as well.
        link(id(file, prefix), id(target, exported(name)));
      }
      if (ref.callableDefault) link(id(file, symbol(ref.prefix)), id(target, exported("default")));
    }
    for (const specifier of model.stars) for (const target of resolveModule(file, specifier)) {
      link(id(file, "wildcard-exports"), id(target, "wildcard-exports"));
      for (const name of exports.get(target)) if (name !== "default") link(id(file, exported(name)), id(target, exported(name)));
    }
  }
  const queue = [...graph.keys()];
  let insertions = 0, limited = false;
  propagation: for (let cursor = 0; cursor < queue.length; cursor++) {
    const node = queue[cursor];
    for (const consumer of reverse.get(node) ?? []) {
      let added = false;
      for (const cap of caps(node)) if (!caps(consumer).has(cap)) {
        if (insertions >= maxInsertions) { limited = true; break propagation; }
        caps(consumer).add(cap); added = true; insertions++;
      }
      if (added) queue.push(consumer);
    }
  }
  const dependencyHashes = new Map(), rows = [];
  for (const [file, model] of models) {
    const reachable = new Set(), pending = [file];
    while (pending.length) { const current = pending.pop(); if (reachable.has(current)) continue; reachable.add(current); for (const next of dependencies.get(current) ?? []) pending.push(next); }
    dependencyHashes.set(file, createHash("sha256").update(JSON.stringify({ resolutionContext, sources: [...reachable].sort().map((name) => [name, models.get(name).sourceHash]) })).digest("hex"));
    if (limited) rows.push({ file, line: 1, column: 1, kind: "source-review", capability: "javascript-wrapper-analysis-limit" });
    const summary = (refs) => new Set(refs.flatMap((ref) => [...caps(id(file, ref))]));
    for (const call of model.calls) {
      const found = summary(call.refs);
      if ([...found].some((cap) => !call.direct.has(cap))) rows.push({ file, line: call.line, column: call.column, kind: "call", capability: `local-wrapper:${call.label} => ${[...found].sort().join(" | ")}` });
    }
    for (const capture of model.captures) {
      const found = summary(capture.refs);
      if (found.size) rows.push({ file, line: capture.line, column: capture.column, kind: capture.kind, capability: `${capture.label}:${[...found].sort().join(" | ")}` });
    }
  }
  return { rows, dependencyHashes };
}
