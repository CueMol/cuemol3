import { resolve } from "path";
import { defineConfig } from "vitest/config";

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
    environment: "jsdom",
    // Tests live next to the module they cover; the renderer suite is still
    // being migrated out of src/renderer/__test__/.
    include: ["src/**/*.test.{ts,tsx}"],
    globals: false,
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
      ],
      // Count files no test loads, too: they are the least covered of all.
      all: true,
      reporter: ["text-summary", "json-summary", "html"],
      reportsDirectory: "coverage",
    },
  },
});
