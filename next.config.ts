import type { NextConfig } from "next";
import { researchPackageConfig } from "./scripts/research-package-config.mjs";
import { submissionsBuildConfig } from "./scripts/submissions-build-config.mjs";
import bundleAnalyzer from "@next/bundle-analyzer";
import { MAX_PROXY_BODY_BYTES } from "./src/lib/request-body-limit.ts";

// Opt-in Webpack bundle visualizer retained for `next build --webpack`.
// Turbopack builds use `pnpm analyze:bundle`, which writes Next's interactive
// analysis to `.next/diagnostics/analyze/`. No-op for normal builds.
const withBundleAnalyzer = bundleAnalyzer({
  enabled: process.env.ANALYZE === "1" || process.env.ANALYZE === "true",
});

const daemonlessE2E = process.env.COVEN_CAVE_E2E === "1";

// Fixture-only builds (the iOS job's native TCP server, and the Client v1
// compatibility test's two launch fixtures) may skip Next's own TypeScript
// pass: a dedicated typecheck job runs `tsc --noEmit` on the same commit, and
// on the memory-bound macOS runner that pass alone grew to ~32 minutes and
// pushed those jobs past their limits (#5991, #6036). Every other build,
// including every packaged release artifact, keeps it.
const skipBuildTypecheck = process.env.COVEN_CAVE_SKIP_BUILD_TYPECHECK === "1";

// scripts/next-build.mjs runs that same pass before compiling, where it does
// not compete with Turbopack's retained memory, and sets this only on the
// `next build` that follows a successful check (#6036). The check still runs
// once per build; it is not repeated after compiling.
const typecheckedBeforeCompile =
  process.env.COVEN_CAVE_TYPECHECKED_BEFORE_COMPILE === "1";

const researchPackage = researchPackageConfig();
const submissionsBuild = submissionsBuildConfig();

const uiPreviewAliases: Record<string, string> = process.env.COVEN_UI_PREVIEW === "1" && process.env.NODE_ENV !== "production" ? {
  "@/app/linked-style-revisions.json": "./.coven-ui-dev/style-revisions.json",
  "@/app/globals.css": "./src/app/linked-ui.css",
  "@opencoven/ui": "./.coven-ui-dev/src/index.ts",
  "@opencoven/ui/globals.css": "./.coven-ui-dev/src/styles/globals.css",
  "@opencoven/ui/coven.css": "./.coven-ui-dev/src/styles/coven.css",
  "@opencoven/ui/components/*": "./.coven-ui-dev/src/components/*",
  "@opencoven/ui/blocks/*": "./.coven-ui-dev/src/blocks/*",
  "@opencoven/ui/lib/*": "./.coven-ui-dev/src/lib/*",
} : {};

const nextConfig: NextConfig = {
  transpilePackages: researchPackage.available ? ["@opencoven/research"] : [],
  env: {
    COVEN_RESEARCH_PACKAGE_AVAILABLE: researchPackage.available ? "1" : "0",
    COVEN_CAVE_X_PRODUCTION_CLIENT_ID:
      process.env.COVEN_CAVE_X_PRODUCTION_CLIENT_ID?.trim() ?? "",
    COVEN_CAVE_CLIENT_V1_COMPATIBILITY_CONTROL_ENABLED:
      process.env.COVEN_CAVE_CLIENT_V1_COMPATIBILITY_CONTROL === "1" ? "1" : "0",
  },
  typescript: {
    ignoreBuildErrors: skipBuildTypecheck || typecheckedBeforeCompile,
  },
  // The Next.js dev tools launcher renders in a portal at bottom-left by
  // default, which intercepts taps on Cave's mobile bottom tabs in local dev.
  devIndicators: false,
  // Mobile dev access goes through Tailscale Serve while Next stays bound to
  // loopback. Next 16 blocks cross-origin dev internals unless the browser
  // origin is explicitly allowlisted, so permit tailnet HTTPS hostnames here.
  allowedDevOrigins: ["**.ts.net", "100.66.68.73"],
  // Keep local git-worktree builds scoped to this app checkout instead of
  // letting Next infer a parent workspace root from sibling lockfiles.
  outputFileTracingRoot: process.cwd(),
  turbopack: {
    root: process.cwd(),
    resolveAlias: {
      // Cave highlights code via `src/lib/shiki-highlighter.ts` (`shiki/core` +
      // `shiki/engine/javascript` + 40 explicit languages). Stub bare `shiki` so
      // `@create-markdown/preview`'s unused `shikiPlugin` does not emit all 244
      // grammars, 65 themes, and the 608 KiB Oniguruma WASM chunk.
      shiki: "./src/lib/shiki-disabled-stub.ts",
      ...researchPackage.aliases,
      ...submissionsBuild.aliases,
      ...uiPreviewAliases,
    },
  },
  // Standalone output produces a self-contained Node server at
  // .next/standalone/ that we can bundle as a Tauri sidecar.
  output: "standalone",
  // Cave does not use Next's server-side image optimizer in the packaged app;
  // icon generation happens before build via scripts/generate-pwa-icons.mjs.
  images: { unoptimized: true },
  // node-pty: native PTY bridge. sharp: native libvips raster transcoder used
  // by the familiar avatar route (#2010) — must stay external so Next doesn't
  // trace/strip its platform-specific `.node` binaries out of the bundle.
  serverExternalPackages: ["node-pty", "sharp"],
  // Next.js file tracing otherwise sucks local build state (including Rust
  // target trees) into the standalone bundle. These roots are never runtime
  // inputs; packaged assets are copied explicitly by sidecar-bundle.sh.
  outputFileTracingExcludes: {
    // Turbopack 16.3 applies these to page and API entries only. Its
    // instrumentation trace ignores them (no key reaches it), and Next copies
    // that trace into .next/standalone before scripts/instrumentation-trace.mjs
    // can drop excluded files. scripts/next-build.mjs therefore fails a build
    // whose raw instrumentation trace lists any file matched here (#6082): mark
    // the runtime path that globbed it with /* turbopackIgnore: true */.
    "*": [
      "./.agents/**/*",
      "./.beads/**/*",
      "./.claude/**/*",
      "./.codex/**/*",
      "./.design-sync/**/*",
      // A route whose module graph reaches a `caveHome()`-derived path makes
      // the tracer glob the checkout root, which pulls in every dot-entry it
      // is not told to skip. `./.git/**/*` below covers a normal clone, where
      // `.git` is a directory; in a git WORKTREE `.git` is a plain file, and
      // only this bare entry excludes it.
      "./.git",
      "./.github/**/*",
      "./.gitignore",
      // Lifecycle tests use repo-local mkdtemp roots so the inventory can
      // exercise real Git. A killed test can leave one behind; never let NFT
      // turn that disposable fixture into packaged server input.
      "./.worktree-lifecycle-fixture-*/**/*",
      "./.next/cache/**/*",
      "./.next/dev/**/*",
      "./.tmp/**/*",
      "./src-tauri/**/*",
      "./target/**/*",
      "./target-windows/**/*",
      "./release/**/*",
      "./.git/**/*",
      "./scripts/**/*",
      "./.worktrees/**/*",
      "./artifacts/**/*",
      "./test-results/**/*",
      "./tests/**/*",
      "./src/**/*.test.*",
      // Server routes are compiled into `.next/server`; source files are not
      // runtime inputs. Guard against a dynamic child-process dependency
      // causing NFT to copy the entire checkout into the desktop sidecar.
      "./src/**/*",
      // Checkout content the server never reads at runtime (#6086). Runtime
      // path globs in route graphs matched it anyway: every PNG under these
      // roots via the familiar avatar route, `docs/` specs via the journal and
      // chat routes, `canvas.json` and `package.json` fixtures by name. The
      // sidecar closure already forbids or omits all of it, and
      // scripts/standalone-budget.mjs forbids each root, so a new glob fails
      // the build instead of shipping. `apps/` also covers Xcode's `build*`
      // output: `apps/ios/CovenCave/build-cody-cma81` once put 85.6 MB in the
      // standalone and pushed unpackedBytes past the 480 MiB cap (#4708).
      "./apps/**/*",
      "./assets/**/*",
      "./config/**/*",
      "./docs/**/*",
      "./fixtures/**/*",
      "./output/**/*",
      "./screenshots/**/*",
      "./playwright*.config.ts",
      "./skills-lock.json",
      // Route graphs reached it by name through runtime joins such as
      // `path.join(caveHome(), "config.json")`; the instrumentation graph no
      // longer does, so the #6082 leak guard holds (#6093).
      "./tsconfig.json",
    ],
    // Next's own server trace reaches its dev bundler, whose hot reloaders
    // import `next build`, webpack and Babel modules. Next 16.4 prunes them in
    // an order-dependent pass: Linux and macOS drop all of them, but Windows
    // kept 244 files and overflowed the sidecar budget (#6276). Exclude each
    // one by name: none is a file the Linux or macOS server ships. Naming
    // them, not the 25 runtime files under dist/build, fails safe; a new
    // build module can only cost budget, never a runtime file.
    "next-server": [
      "**/next/dist/server/dev/hot-reloader-rspack.js",
      "**/next/dist/server/dev/hot-reloader-turbopack.js",
      "**/next/dist/server/dev/hot-reloader-webpack.js",
      "**/next/dist/server/dev/on-demand-entry-handler.js",
      "**/next/dist/build/{analysis,analyze,babel,jest,manifests,polyfills,templates}/**/*",
      "**/next/dist/build/{turbopack-analyze,turbopack-build,turborepo-access-trace}/**/*",
      "**/next/dist/build/{webpack,webpack-build,webpack-config-rules}/**/*",
      "**/next/dist/build/segment-config/{middleware,pages}/**/*",
      "**/next/dist/build/adapter/{build-complete,fallback-shell-runs,synthetic-symlinks}.js",
      "**/next/dist/build/{output/index,output/store,static-paths/types}.js",
      "**/next/dist/build/{after-production-compile,browser-variant-modules,build-context}.js",
      "**/next/dist/build/{collect-build-traces,compiler,create-compiler-aliases,entries}.js",
      "**/next/dist/build/{file-classifier,generate-build-id,generate-routes-manifest}.js",
      "**/next/dist/build/{get-babel-config-file,get-babel-loader-config}.js",
      "**/next/dist/build/{get-convention-file-base-name,get-static-info-including-layouts}.js",
      "**/next/dist/build/{handle-entrypoints,handle-externals,index,is-writeable}.js",
      "**/next/dist/build/{load-entrypoint,load-jsconfig,lockfile,next-dir-paths}.js",
      "**/next/dist/build/{normalize-catchall-routes,page-extensions-type,preview-key-utils}.js",
      "**/next/dist/build/{print-build-errors,progress,rendering-mode,route-bundle-stats}.js",
      "**/next/dist/build/{route-discovery,sort-by-page-exts,spinner,type-check}.js",
      "**/next/dist/build/{validate-app-paths,warn-about-edge-runtime,webpack-config}.js",
      "**/next/dist/build/{worker,write-build-id}.js",
    ],
  },
  // No `outputFileTracingIncludes` (#6093). Turbopack 16.3 resolves an include
  // by reading every directory under its first segment: `./node_modules/...`
  // walked all of node_modules for each matching route, even for a literal
  // file path, and one interrupted readdir under load panicked the build.
  // The sidecar copies @swc/helpers and node-pty from the locked install
  // (SIDECAR_DYNAMIC_PACKAGES in scripts/sidecar-runtime-closure.mjs), and
  // Next now traces @swc/helpers itself.
  // React Compiler (cave-n9a8): automatic memoization across the component
  // tree. This codebase concentrates UI in a few very large stateful
  // components (chat-view ~7k lines / ~69 useState; workspace ~47) where
  // hand-memoization can't keep up — the compiler memoizes every component
  // and hook by default, eliminating whole-surface re-render cascades from
  // unrelated state updates. Build-time cost is the accepted tradeoff; the
  // bundle-budget postbuild gate and the e2e suite guard the output.
  reactCompiler: true,
  experimental: {
    // Next otherwise silently truncates inline attachment JSON at 10 MiB,
    // turning valid multi-image sends into an "invalid json body" 400.
    proxyClientMaxBodySize: MAX_PROXY_BODY_BYTES,
    // Routes load on demand; src/instrumentation.ts starts background services.
    preloadEntriesOnStart: false,
    // Next 16.2 enables Turbopack's persistent dev cache by default. In a
    // long-lived desktop session the cache reaches multiple gigabytes, then
    // its SST compaction can starve the PostCSS child-process IPC until
    // Turbopack panics while processing globals.css ("timeout while receiving
    // message from process"). Keep that local-dev workaround intact.
    //
    // Playwright is a different bounded workload: every shard starts cold in
    // an isolated checkout and exits after the suite. Without a persistent
    // cache, shard 3 retained 13.36 GiB in next-server, exhausted a 16 GiB
    // hosted runner plus all 3 GiB of swap, and lost the runner. Persist the
    // short-lived E2E graph so Next 16.3's full eviction mode can reclaim its
    // in-memory copy after each snapshot instead of retaining every compile.
    turbopackFileSystemCacheForDev: daemonlessE2E,
    turbopackMemoryEviction: daemonlessE2E ? "full" : false,
    // Next 16.3 also persists Turbopack's cache at the end of every production
    // build (1.52 GB, ~100 s locally), and `next build` waits for that write
    // after printing the route table. Nothing reuses it: CI and release builds
    // start from a clean checkout and no workflow restores `.next/cache`. On
    // macos-15 the write took 44 min and timed out the iOS job and the
    // release candidate's Client v1 conformance build (#6005).
    turbopackFileSystemCacheForBuild: false,
    // Tree-shake the icon + syntax-highlight kitchens so the per-route
    // bundle only includes the icons and grammars actually referenced.
    // @iconify/react in particular has a flat icon-name surface that
    // can otherwise pull in 200KB+ of icon metadata for one icon.
    optimizePackageImports: ["@iconify/react", "shiki"],
    // Keep the incremental/fetch data cache in memory instead of flushing it
    // to `.next/cache` on disk. The packaged desktop build runs the Next
    // server with its cwd INSIDE the read-only, code-signed `.app` bundle, so
    // any write under `.next/cache` mutates the bundle and breaks its
    // signature seal — which makes Gatekeeper reject the app and stops the
    // in-place auto-updater from replacing it (`Failed to move the new app
    // into place`). An in-memory cache is fine here: the sidecar server is
    // restarted with the app, so there is nothing to persist across runs.
    isrFlushToDisk: false,
  },
};

export default withBundleAnalyzer(nextConfig);
