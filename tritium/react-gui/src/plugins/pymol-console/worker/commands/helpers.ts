/**
 * @file plugins/pymol-console/worker/commands/helpers.ts
 * @description What every command needs: PyMOL's arguments arrive as strings,
 * so one place turns them into numbers, flags and paths, and every write to
 * the scene goes through `runOp`.
 *
 * This file imports none of its siblings. Names and selections are resolved
 * in `names.ts`, what a representation shows is in `shown.ts`, colours in
 * `colours.ts`, and edits on a whole object in `objects.ts`.
 */

import { globToRegExp, parseBoolText, parseNumberText } from '@renderer/worker/server/plugin-api/catalog'
import type { OpArgsMap, OpName } from '@renderer/worker/server/plugin-api/catalog'
import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'
import { runOp as runConsoleOp } from '@plugins/console/worker/dialect-api'
import type { CmdContext, OpRun } from '@plugins/console/worker/dialect-api'
import { pymolColourValue } from './pymolColors'

/** PyMOL's name for every object at once. */
export const ALL = 'all'

/** PyMOL name patterns are the native console's: `*` and `?` are wildcards. */
export { globToRegExp }

export { resolvePath } from '@plugins/console/worker/dialect-api'

/**
 * A file's name without its directory or extension, as PyMOL names what it
 * loads. Unlike `@shared/fileExt`'s `fileStem`, a compression suffix goes too.
 */
export function pymolFileStem(filePath: string): string {
  const base = filePath.split(/[\\/]/).pop() ?? filePath
  // `1crn.pdb.gz` is `1crn`, as in PyMOL: a compression suffix goes too.
  return base.replace(/\.(gz|bz2|xz|zip)$/i, '').replace(/\.[^.]+$/, '')
}

/** Parse a number argument, or null when it is not one. */
export const toNumber = parseNumberText

/** Parse PyMOL's loose booleans (`1`/`0`, `on`/`off`, `yes`/`no`, `true`/`false`). */
export const toBoolean = parseBoolText

/**
 * Whether an argument was left at a default that means "not asked for".
 *
 * PyMOL's defaults are sentinels as often as values (`state=0`, `dpi=-1.0`,
 * `animate=-1`), and a command should only warn about an argument it cannot
 * honour when the user actually gave one.
 */
export function isDefaulted(raw: string | undefined, defaultValue: string): boolean {
  return raw === undefined || raw.trim() === defaultValue
}

/** Render a list of names the way PyMOL prints one. */
export function formatNameList(names: readonly string[]): string {
  return `[${names.map((n) => `'${n}'`).join(', ')}]`
}

/** PyMOL's spelling of "everything": `all`, `(all)`, `*`, or nothing at all. */
export function isAllSelection(raw: string): boolean {
  const t = raw.trim().replace(/^\((.*)\)$/, '$1').trim()
  return t === '' || t === ALL || t === '*'
}

/**
 * Run a catalog op as part of a PyMOL command. Every write to the scene goes
 * through one (docs/architecture/console-pymol-dialect.md section 1), so it is
 * checked, logged and undone the way the native console's is.
 */
export async function runOp<K extends OpName>(ctx: WorkerContext, cc: CmdContext, name: K, args: OpArgsMap[K]): Promise<OpRun> {
  const colourArg: string | undefined = COLOUR_ARGS[name]
  const colour = colourArg === undefined ? undefined : (args as Record<string, unknown>)[colourArg]
  if (typeof colour === 'string') await definePymolColour(ctx, cc, colour)
  return runConsoleOp(ctx, cc, 'pym', name, args)
}

/** The scene-local style set PyMOL's colour names are defined in (and `set_color` writes). */
export const PYM_STYLE_SET = 'pym'

/** The argument of each op the console hands a colour name to. */
const COLOUR_ARGS: Readonly<Partial<Record<OpName, string>>> = {
  set_node_prop: 'value',
  add_paint: 'color',
  set_atom_colors: 'color',
}

/**
 * Define a PyMOL colour name in the scene's `pym` style set, from PyMOL's
 * table, unless a style set of the scene already has it (so a `set_color`
 * redefinition, also one read back from a saved scene, is kept). Anything
 * that is not a PyMOL name is left alone.
 */
async function definePymolColour(ctx: WorkerContext, cc: CmdContext, name: string): Promise<void> {
  const value = pymolColourValue(name)
  if (typeof value !== 'string') return
  const key = name.trim().toLowerCase()
  if (sceneColourNames(ctx, cc.sceneId).has(key)) return
  await runConsoleOp(ctx, cc, 'pym', 'define_color', { name: key, color: value, styleSet: PYM_STYLE_SET })
}

/** The colour names the scene's own style sets define, in lower case. */
export function sceneColourNames(ctx: WorkerContext, sceneId: number): Set<string> {
  try {
    const names = JSON.parse(ctx.styleMgr.getColorDefsJSON(sceneId) || '[]') as string[]
    return new Set(names.map((n) => n.toLowerCase()))
  } catch {
    return new Set()
  }
}
