// Recharts must stay out of every route's first load.
//
// The rule: only the chart base (src/components/ui/chart.tsx) and a chart body
// named `*.recharts.tsx` may import `recharts` or the chart base, and a chart
// body is only ever reached through `next/dynamic` with `ssr: false`. Anything
// else that imported one of them would pull ~320 KB into its own chunk, which
// is exactly the cost the bundle budgets exist to keep off the first paint.
//
// It also holds the retirement of visx: no import, and no dependency.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const SRC = new URL("../../", import.meta.url).pathname;
const CHART_BASE = "components/ui/chart.tsx";

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(?:tsx?|mjs|jsx?)$/.test(entry) && !/\.test\.[a-z]+$/.test(entry)) out.push(full);
  }
  return out;
}

const files = walk(SRC);
const rel = (file: string) => path.relative(SRC, file).split(path.sep).join("/");
const isChartBody = (file: string) => file.endsWith(".recharts.tsx");
/** Escape every regular-expression metacharacter, backslash included. */
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const IMPORTS_RECHARTS = /(?:from\s+|import\s*\(\s*|require\(\s*)["']recharts(?:\/[^"']*)?["']/;
const IMPORTS_CHART_BASE = /from\s+["'](?:@\/components\/ui\/chart|(?:\.\.?\/)+(?:ui\/)?chart)["']/;
const IMPORTS_VISX = /["']@visx\//;

const rechartsImporters: string[] = [];
const chartBodies: string[] = [];
for (const file of files) {
  const name = rel(file);
  const source = readFileSync(file, "utf8");
  assert.doesNotMatch(source, IMPORTS_VISX, `${name} imports visx, which Cave no longer ships`);
  if (isChartBody(name)) chartBodies.push(name);
  if (IMPORTS_RECHARTS.test(source)) {
    rechartsImporters.push(name);
    assert.ok(
      name === CHART_BASE || isChartBody(name),
      `${name} imports recharts. Only ${CHART_BASE} and a *.recharts.tsx chart body may, so no route pays for it before a chart renders.`,
    );
  }
  if (IMPORTS_CHART_BASE.test(source) && name !== CHART_BASE) {
    assert.ok(
      isChartBody(name),
      `${name} imports the chart base, which imports recharts. Move the chart into a *.recharts.tsx body and load it with next/dynamic.`,
    );
  }
}
assert.ok(rechartsImporters.includes(CHART_BASE), "the chart base is the one place Recharts enters");
assert.ok(chartBodies.length >= 4, `found the chart bodies (${chartBodies.length})`);

// Every chart body is reached only through next/dynamic with ssr off.
for (const body of chartBodies) {
  const base = path.basename(body, ".tsx"); // "bar-chart.recharts"
  const baseSource = escapeRegExp(base);
  const specifier = new RegExp(`["'][^"']*/${baseSource}["']`);
  const importers = files.filter((file) => rel(file) !== body && specifier.test(readFileSync(file, "utf8")));
  assert.ok(importers.length > 0, `${body} is loaded by a facade`);
  for (const importer of importers) {
    const source = readFileSync(importer, "utf8");
    const dynamicImport = new RegExp(
      `dynamic\\(\\s*\\(\\)\\s*=>\\s*import\\(\\s*["'][^"']*/${baseSource}["']\\s*\\)\\s*,\\s*\\{[\\s\\S]{0,200}?ssr:\\s*false`,
    );
    assert.match(source, dynamicImport, `${rel(importer)} loads ${body} with next/dynamic and ssr: false`);
    const staticImport = new RegExp(`^import\\s[^;]*from\\s+["'][^"']*/${baseSource}["']`, "m");
    assert.doesNotMatch(source, staticImport, `${rel(importer)} does not also import ${body} statically`);
  }
}

// ── Dependencies ──
const pkg = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8"));
const deps = { ...pkg.dependencies, ...pkg.devDependencies };
assert.deepEqual(Object.keys(deps).filter((name) => name.startsWith("@visx/")), [], "visx is retired from package.json");
assert.match(deps.recharts ?? "", /^3\.\d+\.\d+$/, "recharts v3 is pinned to an exact version");

console.log(`chart-import-boundary.test.ts: ok (${chartBodies.length} chart bodies, ${files.length} files scanned)`);
