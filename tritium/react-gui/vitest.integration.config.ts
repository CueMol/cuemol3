import { resolve } from "path";
import { defineConfig, type Plugin } from "vitest/config";

const CORE_SRC = resolve(__dirname, "../core/src");

/**
 * The generated wrappers have a class named `Object`. vite-node puts
 * `Object.defineProperty(...)` at the top of each module it transforms, which
 * that class then shadows ("Cannot access 'Object' before initialization").
 * Give the class another local name; its exported name stays.
 */
function renameObjectWrapper(): Plugin {
  return {
    name: "cuemol-rename-object-wrapper",
    enforce: "pre",
    transform(code, id) {
      if (!id.includes("/core/src/wrappers/")) return undefined;
      if (id.endsWith("/Object.ts")) {
        return `${code.replace("export class Object extends", "class CmObject extends")}\nexport { CmObject as Object };\n`;
      }
      if (!code.includes("extends Object {")) return undefined;
      return code
        .replace(
          "import { Object } from './Object';",
          "import { Object as CmObject } from './Object';\ntype Object = CmObject;",
        )
        .replace("extends Object {", "extends CmObject {");
    },
  };
}

/**
 * The integration suite: the worker engine on the real native addon, with no
 * fakes (`npm run test:integration`). Kept out of the default run, which needs
 * no build of the addon.
 */
export default defineConfig({
  plugins: [renameObjectWrapper()],
  define: {
    __DEV_UI__: "true",
    __BUILD_DATE__: JSON.stringify("2026-01-01T00:00:00Z"),
  },
  resolve: {
    alias: {
      "@renderer": resolve(__dirname, "src/renderer"),
      "@shared": resolve(__dirname, "src/shared"),
      "@plugins": resolve(__dirname, "src/plugins"),
      // @cuemol/core's own alias, which its sources use.
      "@/": `${CORE_SRC}/`,
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.itest.ts"],
    // The addon runs its timers on the process's default uv loop, so a test
    // file needs a process of its own, not a worker thread.
    pool: "forks",
    globals: false,
  },
});
