/**
 * @file worker/server/services/python/pythonOps.ts
 * @description The ops of a build with Python: one for each Python function
 * marked as a command (`@cm.command`), and two that run Python itself.
 *
 * All of them say they change the scene, since nothing tells whether Python
 * did: one that says it did not would have its changes rolled back, while a
 * transaction that recorded nothing is dropped by C++, redo kept.
 */

import { defineOp } from '@renderer/worker/server/catalog/op'
import type { AnyOp, OpOutcome, OpTable } from '@renderer/worker/server/catalog/op'
import { callerPath } from '@renderer/worker/server/catalog/outputFile'
import * as p from '@renderer/worker/server/catalog/params'
import type { Param } from '@renderer/worker/server/catalog/params'
import { callCommand, runCode, runFile } from './pythonBridge'
import type { PyCommand, PyParam, PyReply } from './pythonBridge'

const log = console

/** Longest list a console shows whole. */
const MAX_LIST = 20

/** The lines of a text, without a last empty one. */
function linesOf(text: string): string[] {
  return text === '' ? [] : text.replace(/\n$/, '').split('\n')
}

/** A returned value on one line, a long list cut. */
function valueText(v: unknown): string {
  if (typeof v === 'number') return String(Number(v.toPrecision(6)))
  if (typeof v === 'string') return v
  if (!Array.isArray(v)) return JSON.stringify(v)
  const shown = v.slice(0, MAX_LIST).map(valueText).join(', ')
  return v.length > MAX_LIST ? `[${shown}, ...] (${v.length} values)` : `[${shown}]`
}

/** Most rows of a table a console shows. */
const MAX_ROWS = 200

/** A returned list of dicts of the same keys as a table (one row each); null for anything else. */
function table(data: unknown): OpTable | null {
  const { output, result } = data as { output?: string; result?: unknown }
  if (output || !Array.isArray(result) || result.length === 0) return null
  const isRow = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
  if (!result.every(isRow)) return null
  const head = Object.keys(result[0])
  if (head.length === 0 || !result.every((r) => Object.keys(r).join('\0') === head.join('\0'))) return null
  const cell = (v: unknown): string => (v === null ? '' : valueText(v))
  return {
    ...(result.length > MAX_ROWS && { title: `The first ${MAX_ROWS} of ${result.length} rows` }),
    head,
    rows: result.slice(0, MAX_ROWS).map((r) => head.map((k) => cell(r[k]))),
  }
}

/** What a run printed and returned, as console lines. */
function format(data: unknown): string[] {
  const { output, result } = data as { output?: string; result?: unknown }
  return [...linesOf(output ?? ''), ...(result === undefined ? [] : [valueText(result)])]
}

/** @param showTrace - put the traceback (and what was printed before) in the error, for the person whose code it is */
function outcomeOf(reply: PyReply, showTrace: boolean): OpOutcome {
  if (!reply.ok) {
    if (showTrace) return { ok: false, error: [...linesOf(reply.output), reply.traceback ?? reply.error].join('\n') }
    if (reply.traceback) log.warn(`Python> ${reply.traceback}`)
    return { ok: false, error: reply.error }
  }
  const data = {
    ...(reply.output !== '' && { output: reply.output }),
    ...(reply.result !== null && reply.result !== undefined && { result: reply.result }),
  }
  return Object.keys(data).length > 0 ? { ok: true, data } : { ok: true }
}

function baseParam(d: PyParam): Param<unknown> {
  const tail = d.default === null || d.default === 'None' ? '' : ` Default: ${d.default}.`
  switch (d.kind) {
    case 'boolean': return p.boolean(`True or false.${tail}`)
    case 'integer': return p.integer(`A whole number.${tail}`)
    case 'real': return p.real(`A number.${tail}`)
    case 'string': return p.string(`Text.${tail}`)
    case 'enum': return p.enumOf(d.values ?? [], `One of the values.${tail}`)
    case 'selection': return p.selection(`A selection expression.${tail}`)
    case 'path': return p.path(`The path of a file.${tail}`)
    case 'object': return p.objectId(`Uid of the ${d.objClass} object.`, d.objClass)
    case 'renderer': return p.rendererId('Uid of the renderer.')
  }
}

/** The op of one Python command. */
export function commandOp(cmd: PyCommand): AnyOp {
  const params: Record<string, Param<unknown>> = {}
  for (const d of cmd.params) params[d.name] = d.optional ? p.optional(baseParam(d)) : baseParam(d)
  const files = cmd.params.filter((d) => d.kind === 'path').map((d) => d.name)
  return {
    name: cmd.name,
    description: cmd.description,
    params,
    mutates: true,
    expose: { tool: 'python', console: true },
    group: 'python',
    table,
    format,
    run(ctx, args: Record<string, unknown>, oc) {
      const given = { ...args }
      for (const f of files) if (typeof given[f] === 'string') given[f] = callerPath(given[f])
      return outcomeOf(callCommand(ctx.svc, { sceneId: oc.sceneId, viewId: oc.viewId }, cmd.name, given), false)
    },
  }
}

// Running any code is for the person at the console, never a tool of a model.
const EXPOSE = { tool: false, console: true } as const

const runPythonOp = defineOp({
  name: 'run_python',
  description:
    'Run one line of Python, and print its value. The rest of the line is the code, commas and quotes included. ' +
    'The cuemol package is there as `cm` and NumPy as `np`, and the names you set stay for the next line.\n\n' +
    '    run_python mol = cm.current_scene().get_molecule("1crn")\n' +
    '    run_python mol.select("name CA").bfac.mean()\n\n' +
    'A `;` outside brackets and quotes ends the line, as for every command; longer code goes in a file (run_python_file).',
  params: { code: p.string('The code.') },
  literal: true,
  mutates: true,
  expose: EXPOSE,
  group: 'python',
  aliases: [{ name: 'py' }],
  format,
  run: (ctx, args, oc) => outcomeOf(runCode(ctx.svc, { sceneId: oc.sceneId, viewId: oc.viewId }, args.code), true),
})

const runPythonFileOp = defineOp({
  name: 'run_python_file',
  description:
    'Run a Python script. It works on this scene (`cm.current_scene()`), and all it does is one undo step. ' +
    'The same as `run file.py` and `@file.py`, which also work inside a script.',
  params: { path: p.path('The script.') },
  mutates: true,
  expose: EXPOSE,
  group: 'python',
  format,
  run: (ctx, args, oc) =>
    outcomeOf(runFile(ctx.svc, { sceneId: oc.sceneId, viewId: oc.viewId }, callerPath(args.path)), true),
})

/** The ops that run Python code. */
export const RUN_OPS: readonly AnyOp[] = [runPythonOp, runPythonFileOp]
