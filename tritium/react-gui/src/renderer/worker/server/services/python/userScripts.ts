/**
 * @file worker/server/services/python/userScripts.ts
 * @description The Python ops of the catalogue, and the scripts of the user
 * that add to them (`~/.cuemol/scripts/*.py`, docs/architecture/python-api.md).
 *
 * A command of a script of the user takes the place of a bundled one of its
 * name. The scripts run at startup and again when asked
 * (`reload_python_scripts`), which replaces the ops; that is never during an
 * agent turn, since a console command does not run during one.
 */

import type { CueMol } from '@cuemol/core/src/cuemol'
import { replacePluginOps } from '@renderer/worker/server/catalog'
import { defineOp } from '@renderer/worker/server/catalog/op'
import type { AnyOp } from '@renderer/worker/server/catalog/op'
import { enumOf } from '@renderer/worker/server/catalog/params'
import { fail } from '@renderer/worker/shared/result'
import { copyScript, listCommands, loadUserScripts as runUserScripts } from './pythonBridge'
import type { PyScriptLoad } from './pythonBridge'
import { RUN_OPS, commandOp } from './pythonOps'

const log = console

type Engine = Pick<CueMol, 'getService'>

/** The folder the scripts were last run from; null before that. */
let scriptsDir: string | null = null

/** For the person at the console only: these work on files of the user. */
const EXPOSE = { tool: false, console: true } as const

const NO_DIR = 'This CueMol has no folder for scripts.'

function lines(load: PyScriptLoad, commands: number): string[] {
  return [
    ...load.problems.map((text) => `Warning: ${text}`),
    `${load.files.length} script(s) of ${scriptsDir ?? '?'}, ${commands} Python command(s)`,
  ]
}

const reloadOp = defineOp({
  name: 'reload_python_scripts',
  description:
    'Run the Python scripts of your scripts folder again. Use it after changing a file of ~/.cuemol/scripts/: ' +
    'the commands (functions marked @cm.command) are made anew. A script that fails is told of, and the others still run.',
  params: {},
  mutates: false,
  expose: EXPOSE,
  group: 'python',
  format: (data) => data as string[],
  run(ctx) {
    if (scriptsDir === null) return fail(NO_DIR)
    const load = loadUserScripts(ctx.svc, scriptsDir)
    return { ok: true, data: lines(load, load.commands) }
  },
})

/** @param bundled - the bundled scripts, by name */
function copyOp(bundled: readonly string[]): AnyOp {
  return defineOp({
    name: 'copy_python_script',
    description:
      'Copy a bundled Python script into your scripts folder. The copy in ~/.cuemol/scripts/ is yours to change, ' +
      'and is used in place of the bundled one. Edit the file, then run reload_python_scripts.',
    params: { name: enumOf(bundled, 'The script.') },
    mutates: false,
    expose: EXPOSE,
    group: 'python',
    format: (data) => data as string[],
    run(ctx, args) {
      if (scriptsDir === null) return fail(NO_DIR)
      const copied = copyScript(ctx.svc, args.name, scriptsDir)
      if (!copied.ok) return fail(copied.error)
      loadUserScripts(ctx.svc, scriptsDir)
      return { ok: true, data: [`Copied to ${copied.path}`] }
    },
  })
}

/** Put the Python ops there are now in the catalogue. */
export function registerPythonOps(cm: Engine): { commands: number; problems: string[] } {
  const { commands, problems, bundled } = listCommands(cm)
  const notes = problems.map((text) => `not a command: ${text}`)
  const fixed = [...RUN_OPS, reloadOp, ...(bundled.length > 0 ? [copyOp(bundled)] : [])]
  const clashes = replacePluginOps('python', [...fixed, ...commands.map(commandOp)])
  notes.push(...clashes.map((name) => `${name}: another command has this name; left out`))
  for (const text of notes) log.warn(`Python> ${text}`)
  log.info(`Python> ${commands.length} command(s)`)
  return { commands: commands.length, problems: notes }
}

/**
 * Run the scripts of `dir` in place of those run before, and make the ops
 * anew. For a build with Python (`hasPython`).
 *
 * @returns the files that ran, and what went wrong: a script that failed, a function that cannot be a command
 */
export function loadUserScripts(cm: Engine, dir: string): PyScriptLoad & { commands: number } {
  scriptsDir = dir
  const load = runUserScripts(cm, dir)
  for (const text of load.problems) log.warn(`Python> ${text}`)
  const ops = registerPythonOps(cm)
  return { files: load.files, problems: [...load.problems, ...ops.problems], commands: ops.commands }
}
