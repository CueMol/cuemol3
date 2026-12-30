/**
 * The headless bundle: the worker engine and its stand-in window as one
 * CommonJS file, `out/headless/headless.cjs`, which `tritium_cli --headless`
 * loads into its own process (src/renderer/worker/headless/).
 *
 * A build of its own because electron-vite has three targets only (main,
 * preload, renderer), and this is none of them: Node code that uses the
 * renderer's aliases and the worker's `import.meta.glob` service table.
 *
 * CommonJS, because the packaged @cuemol/core ships `src/index.cjs` alone
 * (its `import` condition names a file that is not packaged). That bare
 * specifier is the only npm import left outside: the addon has to be loaded
 * from its own directory (see electron.vite.config.ts). Everything else is
 * bundled, the generated wrappers under `@cuemol/core/src/` included --
 * the packaged app has no node_modules for it to find them in.
 */
import { builtinModules } from 'module'
import { resolve } from 'path'
import { defineConfig } from 'vite'

const NODE_BUILTINS = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)])

export default defineConfig({
  resolve: {
    alias: {
      '@renderer': resolve(__dirname, 'src/renderer'),
      '@shared': resolve(__dirname, 'src/shared'),
      '@plugins': resolve(__dirname, 'src/plugins'),
      // @cuemol/core's own alias, which its sources use.
      '@/': `${resolve(__dirname, '../core/src')}/`,
    },
  },
  define: {
    __DEV_UI__: JSON.stringify(process.env.CUEMOL_RELEASE !== '1'),
    __BUILD_DATE__: JSON.stringify(new Date().toISOString().replace(/\.\d+Z$/, 'Z')),
  },
  ssr: { noExternal: true },
  build: {
    ssr: resolve(__dirname, 'src/renderer/worker/headless/headlessTransport.ts'),
    outDir: 'out/headless',
    emptyOutDir: true,
    minify: false,
    rollupOptions: {
      // Exact names only: `@cuemol/core/src/...` must stay inside.
      external: (id) => id === '@cuemol/core' || NODE_BUILTINS.has(id),
      output: { format: 'cjs', entryFileNames: 'headless.cjs', inlineDynamicImports: true },
    },
  },
})
