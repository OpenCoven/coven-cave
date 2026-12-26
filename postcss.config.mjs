import dropColorMixFallback from "./scripts/postcss-drop-color-mix-fallback.cjs";

const config = {
  plugins: [
    ["@tailwindcss/postcss", {}],
    // After Tailwind: removes the color-mix() fallback it writes for browsers
    // below the build's own floor (#6773). Passed as a function because
    // Turbopack bundles this file and cannot resolve a relative plugin path.
    [dropColorMixFallback, {}],
  ],
};

export default config;
