// @ts-check
/**
 * ESLint flat config for @cuemol/react-gui.
 *
 * Two jobs:
 *   1. Catch the bug classes this codebase has repeatedly hit -- floating
 *      promises (an unhandled rejection currently mounts the fatal crash
 *      overlay) and hook misuse.
 *   2. Enforce the process/thread layering documented in
 *      docs/architecture/react-gui-layering.md, so a module cannot import
 *      across a boundary by accident.
 *
 * Severity policy: rules land as `warn` and are promoted to `error` once the
 * existing violations for that rule are cleared. Do not add new warnings; the
 * baseline is tracked in the refactoring plan and `--max-warnings` is tightened
 * as each phase completes.
 *
 * NOTE on flat config: later blocks REPLACE a rule's options rather than
 * merging them. `no-restricted-imports` is therefore configured exactly once
 * per file, by composing pattern lists (see `restrict`) instead of stacking
 * blocks.
 */
import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'

/**
 * Patterns every layer inherits.
 *
 * `allowTypeImports` is what makes the layering enforceable today: a service's
 * arg/result DTO may still be referenced from the UI with `import type`, while
 * a runtime import of the same module -- which would pull worker code into the
 * renderer bundle -- is rejected.
 */
/**
 * `hooks/react/` holds hooks that depend on React and nothing else, so they
 * can be read and tested without knowing anything about CueMol. The rule is
 * what makes that name true: a hook that needs the worker, the main process
 * or a feature belongs in `hooks/cuemol/` or with its owner instead.
 */
const REACT_HOOKS_ONLY_REACT = {
  group: [
    '@renderer/*',
    '@shared/*',
    '@shared/**',
    '@main/*',
    '@cuemol/**',
    '../*',
    '../**',
    'electron',
  ],
  message:
    'hooks/react/ must depend on React only. A hook that needs CueMol, IPC or a feature belongs elsewhere.',
}

const NO_TEST_HELPERS = {
  group: ['**/__test__/**', '**/testHarness*', '**/worker/testing', '**/worker/testing/**'],
  message: 'Test helpers must not be imported from production code.',
}

/**
 * `@/*` belongs to @cuemol/core (it maps onto core's own src/). tsconfig.web
 * declares it so core's sources resolve when they are pulled into our program;
 * react-gui code must never use it.
 */
const NO_CORE_ALIAS = {
  group: ['@/**'],
  message: 'The `@/` prefix is @cuemol/core\'s own alias. Use @renderer/ or @shared/.',
}

/**
 * `h3-kit/` is the design system: the pieces a pane is assembled from. It may
 * be read and changed without knowing which pane uses it, which is only true
 * while it does not import the application back. It did -- five kit modules
 * reached out to `components/AppIcon`, three to the theme context -- and no
 * rule caught it, because none covered the kit's own imports.
 *
 * The kit is allowed React, the icon libraries, other kit modules, the worker
 * transport (the colour picker and the selection widgets genuinely read scene
 * state) and pure helpers under `utils/`. Everything below is application
 * structure and stays out.
 */
const KIT_NO_APP = {
  group: [
    '@renderer/components/**', '@renderer/contexts/**', '@renderer/state/**',
    '@renderer/shell/**', '@renderer/commands/**', '@renderer/dialogs/**',
    '@renderer/data/**', '@renderer/features/**', '@renderer/crash/**',
    '@renderer/App', '@renderer/types',
    '**/components/**', '**/contexts/**', '**/state/**', '**/commands/**',
    '**/shell/**', '**/dialogs/**', '**/features/**',
    '@main/**', '**/main/**', 'electron',
  ],
  message:
    'h3-kit is the design system: it must not import application code. Move the shared piece into the kit, or pass it in as a prop.',
}

/**
 * From outside, the kit is reached through a barrel. Naming a module inside
 * one pins a consumer to a file path the kit is free to change, and it is how
 * the same widget ended up imported under two names.
 */
const KIT_BARREL_ONLY = {
  group: ['@renderer/h3-kit/*/*', '**/h3-kit/*/*'],
  message:
    'Import from the kit barrel (@renderer/h3-kit/form, /list, /primitives, /colorpicker, /MolSelList, /selection), not from a module inside it.',
}

/**
 * Core code may mount the plugin registry, but never reach inside a plugin.
 * A plugin is reachable only through its manifest -- that is what makes
 * disabling one, or dropping it from a build, a local change.
 */
const NO_PLUGIN_INTERNALS = {
  group: ['@plugins/*/**'],
  message:
    'Core code must not import a plugin\'s internals. Contribute through the manifest, or move the shared piece into the core.',
}

/** What a plugin's worker half may not import: it runs in the Web Worker. */
const PLUGIN_WORKER_PATTERNS = [
  {
    group: [
      '@renderer/components/**', '@renderer/hooks/**', '@renderer/contexts/**',
      '@renderer/commands/**', '@renderer/h3-kit/**', '@renderer/plugin-host/**',
      '@plugins/*/renderer/**',
      '**/components/**', '**/hooks/**', '**/contexts/**', '**/h3-kit/**',
    ],
    message: 'A plugin worker service runs in the Web Worker: import DTOs from worker/shared, never from the UI tree.',
  },
  {
    group: ['react', 'react-dom', '@blueprintjs/**', '@renderer/worker/client/**', '**/worker/client/**'],
    message: 'Wrong thread: a plugin worker service may not reach the renderer thread or React.',
  },
  {
    regex: '^@renderer/worker/server/(?!plugin-api/(scene|edit|catalog|actions)$)',
    message:
      'A plugin uses the worker through @renderer/worker/server/plugin-api/{scene,edit,catalog,actions}; export what is missing there.',
  },
]

/** plugin-api re-exports core modules, so core importing it would close a cycle. */
const PLUGIN_API_IS_FOR_PLUGINS = {
  group: ['@renderer/worker/server/plugin-api/**', '**/plugin-api/**'],
  message: 'plugin-api is the entry for plugins; core imports the module itself.',
}

/** A dialect writes through catalog ops, as MCP and the agent do, so that what it does is recorded. */
const DIALECT_WRITES_THROUGH_OPS = {
  group: ['@renderer/worker/server/plugin-api/edit', '@renderer/worker/server/plugin-api/actions'],
  message: 'A dialect changes the scene through op catalog ops (runOp / invokeOp), not through worker services.',
}

/** Relative specifiers that climb three or more levels. */
const NO_DEEP_RELATIVE = {
  group: ['../../../**'],
  message:
    'Use the @renderer/ or @shared/ alias instead of climbing three or more directory levels.',
}

/**
 * Build the single `no-restricted-imports` entry for a layer.
 *
 * `error`, not `warn`: the layering is now clean (Phase 1-4 moved the last
 * cross-boundary modules onto `worker/shared/`), and these rules exist to
 * catch the two that shipped as real bugs -- a dialog importing a worker
 * service at runtime, and the worker bundle pulling in a `components/`
 * module. A warning would not have stopped either.
 */
/** The console does not import the plugins that add dialects to it (it reads them through registration). */
const NO_DIALECT_PLUGINS = {
  group: ['@plugins/pymol-console', '@plugins/pymol-console/**', '@plugins/chimerax-console', '@plugins/chimerax-console/**'],
  message: 'The console reaches a dialect plugin only through its registration (dialect-api / console.dialect), never by import.',
}

/** A dialect plugin reaches the console only through dialect-api (worker) and shared/dialectMeta. */
const CONSOLE_DIALECT_API_ONLY = {
  regex: '^(@plugins/|(\\.\\./)+)console/(?!(worker/dialect-api|shared/dialectMeta)$)',
  message: 'A dialect plugin uses the console through @plugins/console/worker/dialect-api (and shared/dialectMeta) only.',
}

/** What a plugin's renderer half may not import: worker code by value, main, a kit's insides, deep relatives. */
const PLUGIN_RENDERER_PATTERNS = [
  {
    group: ['@renderer/worker/server/**', '**/worker/server/**', '@plugins/*/worker/**'],
    allowTypeImports: true,
    message:
      'Import the DTO with `import type`, or go through the plugin service client; a value import pulls worker code into the renderer bundle.',
  },
  {
    group: ['@main/**', '**/main/**', 'electron'],
    message: 'The renderer talks to main through window.electronAPI only.',
  },
  KIT_BARREL_ONLY,
  NO_DEEP_RELATIVE,
]

/**
 * Browser globals the worker's service, op and dialect code may not touch, so
 * that it runs in any host (the Web Worker today, plain Node in the tests).
 * What belongs to the host is injected: a push to the renderer goes through
 * `ctx.svc.pushMessage`.
 */
const HOST_GLOBALS = [
  'window', 'document', 'navigator', 'self', 'postMessage',
  'OffscreenCanvas', 'requestAnimationFrame', 'cancelAnimationFrame',
].map((name) => ({
  name,
  message:
    'Worker code must not depend on its host. Push through ctx.svc.pushMessage; drawing and the frame loop belong to gfx/.',
}))

/** The Web Worker's own half of worker/server: its entry and the drawing code. */
const DRAWING_HOST = [
  'src/renderer/worker/server/worker_launcher.ts',
  'src/renderer/worker/server/gfx_manager.ts',
  'src/renderer/worker/server/gfx/**',
  'src/renderer/worker/server/textRender.ts',
]

const NO_DRAWING_HOST = {
  group: ['**/gfx_manager', '**/server/gfx/**', './gfx/**', '../gfx/**', '**/textRender'],
  message: 'The engine draws only through the injected ViewHost (types/ViewHost.ts).',
}

/** What code on the worker thread may not import. */
const WORKER_SERVER_PATTERNS = [
  {
    group: [
      '@renderer/components/**', '@renderer/hooks/**', '@renderer/contexts/**',
      '@renderer/commands/**', '@renderer/h3-kit/**',
      '**/components/**', '**/hooks/**', '**/contexts/**', '**/h3-kit/**',
    ],
    message: 'worker/server runs in the Web Worker: import DTOs from worker/shared, never from the UI tree.',
  },
  {
    group: ['react', 'react-dom', '@blueprintjs/**', '@renderer/worker/client/**', '**/worker/client/**', '../client/**'],
    message: 'Wrong thread: worker/server may not reach the renderer thread or React.',
  },
  // The op catalogue lives here and every plugin consumes it; a core
  // module reaching back into one would make that plugin's dialect part
  // of the core interface.
  NO_PLUGIN_INTERNALS,
]

const restrict = (...patterns) => ({
  '@typescript-eslint/no-restricted-imports': [
    'error',
    { patterns: [NO_TEST_HELPERS, NO_CORE_ALIAS, ...patterns] },
  ],
})

export default tseslint.config(
  {
    ignores: [
      'out/**',
      'dist/**',
      'build/**',
      'release/**',
      'node_modules/**',
      'packaging/**',
      'scripts/**',
      '**/*.d.ts',
      'electron.vite.config.ts',
      'vitest.config.ts',
      'vitest.integration.config.ts',
      'eslint.config.mjs',
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.recommended,

  // --- Type-aware setup (required by no-floating-promises) ---
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.web.json', './tsconfig.node.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      // A rejected promise with no handler reaches the global
      // `unhandledrejection` listener, which mounts the crash overlay. Every
      // fire-and-forget call must state its failure policy (`.catch` / `void`).
      '@typescript-eslint/no-floating-promises': 'error',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      // `any` is unavoidable at the generated C++ wrapper boundary and is not
      // what this config is for.
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      // Default for anything not covered by a layer block below.
      ...restrict(),
    },
  },

  // --- Layer: shared/ is the main<->renderer contract and nothing else ---
  {
    files: ['src/shared/**/*.{ts,tsx}'],
    rules: restrict({
      group: ['@renderer/**', '@main/**', '**/renderer/**', '**/main/**', 'electron', 'react', 'react-dom'],
      message: 'shared/ is the main<->renderer contract: it must not depend on either implementation.',
    }),
  },

  // --- Layer: main/ never imports renderer code ---
  {
    files: ['src/main/**/*.ts', 'src/preload/**/*.ts'],
    rules: restrict({
      group: ['@renderer/**', '**/renderer/**'],
      message: 'main/ must not import renderer code. Put the shared type in @shared/ instead.',
    }),
  },

  // --- main pushes through the typed contract ---
  {
    files: ['src/main/**/*.ts'],
    ignores: ['src/main/ipc/sendPush.ts', '**/*.test.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: "CallExpression[callee.property.name='send']", message: 'Push to a window with sendPush() (main/ipc/sendPush.ts), which checks channel and payload.' },
      ],
    },
  },

  // --- Layer: the Web Worker thread has no UI and no DOM ---
  {
    files: ['src/renderer/worker/server/**/*.ts'],
    rules: restrict(...WORKER_SERVER_PATTERNS, PLUGIN_API_IS_FOR_PLUGINS),
  },
  // The engine reaches drawing only through the injected ViewHost.
  {
    files: ['src/renderer/worker/server/**/*.ts'],
    ignores: DRAWING_HOST,
    rules: restrict(...WORKER_SERVER_PATTERNS, PLUGIN_API_IS_FOR_PLUGINS, NO_DRAWING_HOST),
  },

  // --- Worker code does not depend on the browser (see HOST_GLOBALS) ---
  // Only the Web Worker entry and the drawing modules are the host itself.
  {
    files: ['src/renderer/worker/server/**/*.ts', 'src/plugins/*/worker/**/*.ts'],
    ignores: [...DRAWING_HOST, '**/*.test.ts'],
    rules: { 'no-restricted-globals': ['error', ...HOST_GLOBALS] },
  },

  // --- The engine does not depend on the bundler ---
  // Modules are collected in serviceModules.ts, which only a host's entry imports.
  {
    files: ['src/renderer/worker/server/**/*.ts', 'src/plugins/*/worker/**/*.ts'],
    ignores: [
      'src/renderer/worker/server/services/serviceModules.ts',
      'src/renderer/worker/server/worker_launcher.ts',
      '**/*.test.ts',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: 'MetaProperty', message: 'Worker code must not use import.meta; collect modules in services/serviceModules.ts.' },
        { selector: 'ImportDeclaration[source.value=/serviceModules$/]', message: "Only a host's entry imports serviceModules.ts; take the table as an argument." },
        { selector: "ExpressionStatement > CallExpression[callee.name='undoTxnResult']", message: 'undoTxnResult reports a failure only through its result; return it or check it.' },
      ],
    },
  },

  // --- Layer: worker/shared is loaded by BOTH threads ---
  {
    files: ['src/renderer/worker/shared/**/*.ts'],
    rules: restrict({
      group: [
        '@renderer/worker/server/**', '@renderer/worker/client/**',
        '@renderer/components/**', '@renderer/hooks/**',
        '**/worker/server/**', '**/worker/client/**', '../server/**', '../client/**',
        '@cuemol/core', '@cuemol/core/**', 'react', 'electron',
      ],
      allowTypeImports: true,
      message: 'worker/shared holds wire DTOs and pure functions only; it is loaded by both threads.',
    }),
  },

  // --- Layer: the transport facade stays on the renderer thread ---
  {
    files: ['src/renderer/worker/client/**/*.ts'],
    rules: restrict(
      {
        group: ['@renderer/worker/server/**', '**/worker/server/**', '../server/**'],
        allowTypeImports: true,
        message: 'worker/client may reference worker/server types, never its values.',
      },
      {
        group: ['@renderer/components/**', '@renderer/hooks/**', '@renderer/contexts/**', 'react'],
        message: 'No UI in the transport layer.',
      },
    ),
  },

  // --- Layer: the design system does not depend on the application ---
  {
    files: ['src/renderer/h3-kit/**/*.{ts,tsx}'],
    rules: restrict(KIT_NO_APP, NO_DEEP_RELATIVE),
  },

  // --- Layer: UI code reaches the worker only through the client facade ---
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    // The kit and hooks/react have their own blocks below and above; a later
    // block REPLACES a rule's options rather than merging, so they must be
    // excluded here or their narrower rules are silently dropped.
    ignores: ['src/renderer/worker/**', 'src/renderer/h3-kit/**'],
    rules: restrict(
      {
        group: ['@renderer/worker/server/**', '**/worker/server/**'],
        allowTypeImports: true,
        message:
          'Import the DTO with `import type`, or go through cm.invokeService(); a value import pulls worker code into the renderer bundle.',
      },
      {
        group: ['@main/**', '**/main/**', 'electron'],
        message: 'The renderer talks to main through window.electronAPI only.',
      },
      KIT_BARREL_ONLY,
      NO_DEEP_RELATIVE,
      NO_PLUGIN_INTERNALS,
    ),
  },

  // --- Layer: a plugin's worker half runs in the Web Worker ---
  // Same thread as src/renderer/worker/server, so the same rules: a plugin
  // service that pulled in React or a pane would break the worker bundle in
  // exactly the way the core rule exists to prevent.
  {
    files: ['src/plugins/*/worker/**/*.ts'],
    rules: restrict(...PLUGIN_WORKER_PATTERNS),
  },

  // --- The console does not import its dialect plugins ---
  // PyMOL and ChimeraX are plugins of their own that register with the
  // console; it never names them, so either can be switched off or removed.
  {
    files: ['src/plugins/console/worker/**/*.ts'],
    rules: restrict(...PLUGIN_WORKER_PATTERNS, NO_DIALECT_PLUGINS),
  },

  // --- A dialect plugin uses the console's dialect-api only, and not the other plugin ---
  // The PyMOL dialect writes through op catalog ops (runOp), as ChX does; what
  // it reads outside the catalog (op-catalog.md 3.1) comes from plugin-api/scene.
  {
    files: ['src/plugins/pymol-console/worker/**/*.ts'],
    rules: restrict(
      ...PLUGIN_WORKER_PATTERNS,
      CONSOLE_DIALECT_API_ONLY,
      {
        group: ['@plugins/chimerax-console', '@plugins/chimerax-console/**'],
        message: 'The dialect plugins do not import each other.',
      },
      DIALECT_WRITES_THROUGH_OPS,
    ),
  },

  // --- The ChX (ChimeraX) dialect goes through the op catalog ---
  // Its commands run catalog ops (invokeOp), as MCP, the agent and the
  // native console do; what it reads outside the catalog (op-catalog.md 3.1)
  // comes from plugin-api/scene.
  {
    files: ['src/plugins/chimerax-console/worker/**/*.ts'],
    rules: restrict(
      ...PLUGIN_WORKER_PATTERNS,
      CONSOLE_DIALECT_API_ONLY,
      {
        group: ['@plugins/pymol-console', '@plugins/pymol-console/**'],
        message: 'The dialect plugins do not import each other.',
      },
      DIALECT_WRITES_THROUGH_OPS,
    ),
  },

  // --- Layer: a plugin's renderer half is renderer code ---
  {
    files: ['src/plugins/**/*.{ts,tsx}'],
    ignores: ['src/plugins/*/worker/**'],
    rules: restrict(...PLUGIN_RENDERER_PATTERNS),
  },
  // The console's renderer half: the same, and no import of its dialect
  // plugins (a later block replaces a rule's options, hence restated here).
  {
    files: ['src/plugins/console/**/*.{ts,tsx}'],
    ignores: ['src/plugins/console/worker/**'],
    rules: restrict(...PLUGIN_RENDERER_PATTERNS, NO_DIALECT_PLUGINS),
  },

  // What the console shares between its halves runs in any host too: no React,
  // no plugin host, no browser global. The app comes in as a SubmissionHost.
  {
    files: ['src/plugins/console/shared/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      ...restrict(...PLUGIN_WORKER_PATTERNS, NO_DIALECT_PLUGINS, {
        group: ['@renderer/worker/server/**', '../worker/**', '../renderer/**', '../calls', '@shared/ipcChannels', '@main/**', 'electron'],
        message: 'console/shared is loaded by any host: take what the app provides as an argument (SubmissionHost).',
      }),
      'no-restricted-globals': ['error', ...HOST_GLOBALS],
    },
  },

  // --- Tests may reach anywhere ---
  {
    files: ['src/renderer/hooks/react/**'],
    ignores: ['src/renderer/hooks/react/**/*.test.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        { patterns: [REACT_HOOKS_ONLY_REACT] },
      ],
    },
  },
  {
    files: [
      'src/**/*.test.{ts,tsx}',
      'src/**/__test__/**',
      'src/renderer/worker/testing/**',
      'src/renderer/worker/integration/**',
    ],
    rules: {
      '@typescript-eslint/no-restricted-imports': 'off',
      '@typescript-eslint/no-floating-promises': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      'react-hooks/rules-of-hooks': 'off',
      // `const self = this` in the hand-rolled mock Worker classes, and
      // literal runs of spaces in fixture-matching regexes.
      '@typescript-eslint/no-this-alias': 'off',
      'no-regex-spaces': 'off',
    },
  },
  // --- A test lives next to its module; __test__/ holds shared helpers only ---
  {
    files: ['src/**/__test__/**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: 'Program', message: 'Put the test next to the module it covers, not in __test__/.' },
      ],
    },
  },
)
