// Regression guard for React Compiler optimization on core UI surfaces.
// Runs babel-plugin-react-compiler's logger over core components that must
// compile without bailouts, and ensures stale `react-hooks/exhaustive-deps`
// suppressions do not silently skip React Compiler on core surfaces.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "package.json"));
const babel = require("next/dist/compiled/babel/core");
const reactCompiler = require("babel-plugin-react-compiler");

const ZERO_BAILOUT_FILES = [
  "src/components/shell.tsx",
  "src/components/chat-list.tsx",
  "src/components/first-use-provider.tsx",
  "src/components/board-inspector.tsx",
  "src/components/board-inspector/board-inspector-integrations.tsx",
  "src/components/board-inspector/board-inspector-sections.tsx",
  "src/components/board-inspector/board-inspector-enhance.tsx",
  "src/components/github-view.tsx",
  "src/components/github-view/github-profile-popover.tsx",
  "src/components/github-view/github-item-actions.tsx",
  "src/components/github-view/github-comments-checks.tsx",
  "src/components/github-view/github-item-detail.tsx",
  "src/components/group-chat-view.tsx",
  "src/components/workspace.tsx",
  "src/components/chat-view.tsx",
  "src/components/chat-view/chat-view-meta-line.tsx",
  "src/components/chat-view/chat-view-activity.tsx",
  "src/components/chat-view/chat-transcript.tsx",
  "src/components/chat-view/chat-header.tsx",
  "src/components/chat-view/chat-composer-dock.tsx",
  "src/components/chat-view/chat-overlays.tsx",
  "src/components/chat-view/use-chat-transcript-scroll.ts",
  "src/components/chat-view/use-chat-model-controls.ts",
  "src/components/chat-view/use-chat-history.ts",
  "src/components/chat-view/use-chat-find.ts",
  "src/components/chat-view/use-chat-mentions.ts",
  "src/components/chat-view/use-chat-project-context.ts",
];

const NO_STALE_EXHAUSTIVE_DEPS_DISABLE_FILES = [
  ...ZERO_BAILOUT_FILES,
];

for (const rel of ZERO_BAILOUT_FILES) {
  const abs = path.join(root, rel);
  const src = readFileSync(abs, "utf8");
  let compiled = 0;
  const bailouts = [];
  babel.transformSync(src, {
    filename: abs,
    parserOpts: { plugins: ["typescript", "jsx"] },
    plugins: [
      [
        reactCompiler,
        {
          logger: {
            logEvent(_filename, event) {
              if (event.kind === "CompileSuccess") {
                compiled += 1;
              } else if (event.kind === "CompileError") {
                const line = event.detail?.loc?.start?.line ?? event.fnLoc?.start?.line ?? "?";
                const reason = event.detail?.reason ?? event.detail?.description ?? event.kind;
                bailouts.push(`L${line}: ${reason}`);
              }
            },
          },
        },
      ],
    ],
    code: false,
  });
  assert.ok(compiled > 0, `${rel} must compile at least one component/hook with React Compiler`);
  assert.deepEqual(
    bailouts,
    [],
    `${rel} must have 0 React Compiler bailouts (found ${bailouts.length}):\n  ${bailouts.join("\n  ")}`,
  );
}

for (const rel of NO_STALE_EXHAUSTIVE_DEPS_DISABLE_FILES) {
  const src = readFileSync(path.join(root, rel), "utf8");
  assert.doesNotMatch(
    src,
    /eslint-disable(?:-next-line)?\s+react-hooks\/exhaustive-deps/,
    `${rel} must not contain stale react-hooks/exhaustive-deps suppressions (React Compiler bails out on disabled React ESLint rules)`,
  );
}

console.log(
  `react-compiler-bailouts.test.mjs: ok (${ZERO_BAILOUT_FILES.length} core surfaces verified at 0 bailouts)`,
);
