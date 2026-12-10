import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { researchPackageConfig } from "./scripts/research-package-config.mjs";

const researchAliases = Object.fromEntries(Object.entries(researchPackageConfig().aliases).map(([key, value]) => [
  key, value.startsWith("./") ? fileURLToPath(new URL(value, import.meta.url)) : value,
]));

export default defineConfig({
  test: {
    passWithNoTests: true,
    exclude: [
      "**/.next/**",
      "**/.worktrees/**",
      "**/node_modules/**",
      "**/*.spec.ts",
      "**/src-tauri/gen/**",
      "**/src-tauri/target/**",
    ],
  },
  // Component tests discard stylesheet output (Vitest's default `test.css`),
  // so they do not need the build's PostCSS pipeline. An inline config also
  // keeps Vite from loading postcss.config.mjs: its [plugin, options] pairs
  // are the form Turbopack needs, and Vite's loader rejects them (#6773).
  css: { postcss: { plugins: [] } },
  resolve: {
    alias: {
      ...researchAliases,
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
});
