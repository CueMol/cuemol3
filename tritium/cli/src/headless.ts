/**
 * @file headless.ts
 * @description `tritium_cli --headless`: the engine in this process, with no
 * app and no window.
 *
 * The engine is not part of this bundle. It ships with the app (and with the
 * Linux tarball) as `headless.cjs`, a bundle of react-gui's worker, at a
 * place fixed relative to this file. Loading it loads the native addon at
 * once, so what has to happen first happens here: the CPU check, and
 * quieting the engine's own logging.
 */

import * as fs from 'node:fs'
import * as path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import type { ConsoleTransport } from './transport'

export interface HeadlessStart {
  /** The size views get, in pixels (there is no window to take it from). */
  size: { width: number; height: number }
  /** Print the engine's own log lines (to stderr). */
  verbose: boolean
}

/** The view size when `--size` is not given. */
export const DEFAULT_VIEW_SIZE = { width: 1280, height: 720 }

const BUNDLE = 'headless.cjs'

/** Where the engine bundle is, relative to the directory of this script. */
const BUNDLE_DIRS = [
  // In the app: <resources>/cli -> <resources>/app/out/headless
  '../app/out/headless',
  // In the Linux tarball: lib -> lib/headless
  'headless',
  // In the repository: cli/dist -> react-gui/out/headless
  '../../react-gui/out/headless',
]

/** The engine bundle that belongs to the script at `scriptDir`, or null. */
export function findBundle(scriptDir: string, exists: (p: string) => boolean = fs.existsSync): string | null {
  for (const dir of BUNDLE_DIRS) {
    const p = path.resolve(scriptDir, dir, BUNDLE)
    if (exists(p)) return p
  }
  return null
}

/** The x86-64-v3 instructions the Linux build of the engine is compiled for. */
const X86_64_V3_FLAGS = ['avx2', 'bmi2', 'fma', 'movbe']

/**
 * Why this CPU cannot run the engine, or null when it can (or cannot be
 * told). Loading the addon on an older CPU ends in an illegal instruction
 * with no message, e.g. on an old compute node after installing on a new
 * login node.
 *
 * @param cpuinfo - the text of /proc/cpuinfo
 */
export function unsupportedCpu(cpuinfo: string): string | null {
  const line = cpuinfo.split('\n').find((l) => l.startsWith('flags'))
  if (!line) return null
  const flags = new Set(line.slice(line.indexOf(':') + 1).trim().split(/\s+/))
  const missing = X86_64_V3_FLAGS.filter((f) => !flags.has(f))
  return missing.length > 0 ? `this CPU lacks ${missing.join(', ')} (x86-64-v3 is required)` : null
}

/**
 * Start the engine in this process.
 *
 * @returns the transport to it, or an Error saying why there is none
 */
export function startHeadless(opts: HeadlessStart): ConsoleTransport | Error {
  const bundle = findBundle(path.dirname(fs.realpathSync(fileURLToPath(import.meta.url))))
  if (!bundle) {
    return new Error('--headless needs the engine that comes with the CueMol3 app or its Linux tarball; this tritium_cli has none beside it.')
  }
  if (process.platform === 'linux' && process.arch === 'x64') {
    let cpuinfo = ''
    try {
      cpuinfo = fs.readFileSync('/proc/cpuinfo', 'utf8')
    } catch {
      // Not readable: let the engine try.
    }
    const why = unsupportedCpu(cpuinfo)
    if (why) return new Error(`CueMol cannot run here: ${why}.`)
  }
  // stdout is for what the commands print. `console` is one object for the
  // whole process, so this also reaches the engine bundle; this command's own
  // output is written to the streams directly.
  const sink = opts.verbose ? (...args: unknown[]) => console.error(...args) : () => {}
  console.log = sink
  console.info = sink
  console.debug = sink
  try {
    // require, not import(): the bundle is CommonJS and its exports are read by name.
    const mod = createRequire(import.meta.url)(bundle) as {
      createHeadlessTransport: (o: { viewSize: { width: number; height: number } }) => ConsoleTransport
    }
    return mod.createHeadlessTransport({ viewSize: opts.size })
  } catch (e) {
    return new Error(`could not start the engine (${bundle}): ${(e as Error).message}`)
  }
}
