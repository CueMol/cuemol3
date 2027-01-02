/**
 * @file worker/server/services/python/pythonBridge.ts
 * @description Calls into the Python of the application (`cuemol.host` of the
 * cuemol package, which has the other half of these types).
 */

import type { CueMol } from '@cuemol/core/src/cuemol'
import type { PythonBridge } from '@cuemol/core/src/wrappers/PythonBridge'

/** One parameter of a Python command (`commands._params`). */
export interface PyParam {
  kind: 'boolean' | 'integer' | 'real' | 'string' | 'enum' | 'selection' | 'path' | 'object' | 'renderer'
  /** The argument as the op has it (`objId` for `obj`). */
  name: string
  optional: boolean
  /** The default as Python writes it; null without one. */
  default: string | null
  values?: string[]
  objClass?: string
}

export interface PyCommand {
  name: string
  description: string
  params: PyParam[]
}

/** What a run came to (`host._run`). `output` is what it printed. */
export type PyReply =
  | { ok: true; output: string; result?: unknown }
  | { ok: false; output: string; error: string; traceback?: string }

/** Where a run works. */
export interface PyTarget {
  sceneId: number
  viewId: number
}

/** What gives the bridge: the engine's `CueMol`, or a service's `ctx.svc`. */
type Services = Pick<CueMol, 'getService'>

/** Whether this build has Python: the class is registered only once the interpreter runs. */
export function hasPython(cm: Pick<CueMol, 'hasClass'>): boolean {
  return cm.hasClass('PythonBridge')
}

function callHost(cm: Services, func: string, request: unknown): unknown {
  const bridge = cm.getService('PythonBridge') as PythonBridge
  return JSON.parse(bridge.callFunction('cuemol.host', func, JSON.stringify(request)))
}

/** The commands there are, and why a function marked as one is not. */
export interface PyCommandList {
  commands: PyCommand[]
  problems: string[]
  /** The bundled scripts, by the name of their file. */
  bundled: string[]
}

export function listCommands(cm: Services): PyCommandList {
  return callHost(cm, 'list_commands', null) as PyCommandList
}

/** What running the scripts of a folder came to: the files that ran, and why each of the others did not. */
export interface PyScriptLoad {
  files: string[]
  problems: string[]
}

/** Run the `*.py` files of a folder in place of those run before. A file that fails is a problem, and the rest still run. */
export function loadUserScripts(cm: Services, dir: string): PyScriptLoad {
  return callHost(cm, 'load_user_scripts', { dir }) as PyScriptLoad
}

export type PyCopy = { ok: true; path: string } | { ok: false; error: string }

/** Copy a bundled script into a folder, unless a file of its name is there. */
export function copyScript(cm: Services, name: string, dir: string): PyCopy {
  return callHost(cm, 'copy_script', { name, dir }) as PyCopy
}

export function callCommand(cm: Services, target: PyTarget, name: string, args: Record<string, unknown>): PyReply {
  return callHost(cm, 'call_command', { ...target, name, args }) as PyReply
}

export function runCode(cm: Services, target: PyTarget, code: string): PyReply {
  return callHost(cm, 'run_code', { ...target, code }) as PyReply
}

export function runFile(cm: Services, target: PyTarget, path: string): PyReply {
  return callHost(cm, 'run_file', { ...target, path }) as PyReply
}
