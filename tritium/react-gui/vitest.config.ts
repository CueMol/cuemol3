import { resolve } from "path";
import { configDefaults, defineConfig } from "vitest/config";

/**
 * Suites whose code runs without a DOM: the Web Worker half (core and
 * plugins), the main process, and the modules shared with them. They run in
 * the node environment, so worker code that comes to depend on a browser
 * global fails here instead of only in a host that has none.
 */
const NODE_TESTS = [
  "src/main/**/*.test.ts",
  "src/shared/**/*.test.ts",
  "src/renderer/worker/server/**/*.test.ts",
  "src/renderer/worker/shared/**/*.test.ts",
  "src/renderer/worker/testing/**/*.test.ts",
  "src/plugins/*/worker/**/*.test.ts",
  "src/plugins/*/shared/**/*.test.ts",
];

export default defineConfig({
  // Developer-only UI flag, mirroring electron.vite.config.ts. Tests always
  // run with the dev UI present; the release-build behaviour is covered by
  // passing the flag explicitly to the gated builders.
  define: {
    __DEV_UI__: "true",
    __BUILD_DATE__: JSON.stringify("2026-01-01T00:00:00Z"),
  },
  // Mirrors the `paths` maps of tsconfig.web.json / tsconfig.node.json and the
  // `resolve.alias` maps of electron.vite.config.ts. Declared explicitly (not
  // via vite-tsconfig-paths) so a test resolves an alias the same way the
  // production bundle does, regardless of which tsconfig project owns the file
  // under test.
  resolve: {
    alias: {
      "@renderer": resolve(__dirname, "src/renderer"),
      "@shared": resolve(__dirname, "src/shared"),
      "@main": resolve(__dirname, "src/main"),
      "@plugins": resolve(__dirname, "src/plugins"),
    },
  },
  test: {
    globals: false,
    // Tests live next to the module they cover (src/renderer/__test__/ holds
    // shared helpers and fixtures only).
    projects: [
      {
        extends: true,
        test: { name: "node", environment: "node", include: NODE_TESTS },
      },
      {
        extends: true,
        test: {
          name: "dom",
          environment: "jsdom",
          include: ["src/**/*.test.{ts,tsx}"],
          exclude: [...configDefaults.exclude, ...NODE_TESTS],
        },
      },
    ],
    // A measuring tool for sorting out where tests are thin or redundant
    // (`npm run test:coverage`). Not run in CI and deliberately without
    // thresholds: a number to reach invites tests written to reach it.
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "src/**/*.test.{ts,tsx}",
        "src/**/*.d.ts",
        "src/renderer/__test__/**",
        "src/renderer/worker/testing/**",
        "src/renderer/worker/integration/**",
      ],
      // Count files no test loads, too: they are the least covered of all.
      all: true,
      // `json` writes coverage-final.json, which scripts/coverage-diff.mjs
      // compares between two runs.
      reporter: ["text-summary", "json-summary", "json", "html"],
      reportsDirectory: "coverage",
    },
  },
});
