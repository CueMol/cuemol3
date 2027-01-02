/**
 * @file plugins/console/worker/dialects/native/index.ts
 * @description The native dialect: CueMol's own command language.
 *
 * Its scene commands are not written here. They are generated from the core
 * op catalogue (`fromCatalog.ts`), the same declarations the AI agent hands a
 * model as tools, so a command and a tool of the same name do the same thing
 * with the same arguments. What is written here is only what belongs to the
 * console itself (`builtins.ts`) and `help`.
 *
 * Arguments are separated by commas, as in the PyMOL dialect, because a
 * CueMol selection has spaces in it: `zoom 1crn, chain A and resid 10:20`.
 */

import { findOp, invokeOp } from '@renderer/worker/server/plugin-api/catalog'
import { NATIVE_META } from '../../../shared/dialectMeta'
import { commaSyntax } from '../../parser/commaSyntax'
import { opContextOf } from '../../runtime/opContext'
import type { ConsoleDialect } from '../../runtime/types'
import { NATIVE_SCRIPT_EXT } from './builtins'
import { nativeCommands } from './commands'
import { candidates, expand } from './sources'

const PYTHON_FILE_RE = /\.(py|pym)$/i
const PYTHON_FILE_OP = 'run_python_file'

export const NATIVE_DIALECT: ConsoleDialect = {
  meta: NATIVE_META,
  // The comma grammar, with arguments matched as in a Python call; path
  // parameters list files themselves, so Tab does not fall back to them.
  // Commands run by their full names only (Tab completes the rest).
  syntax: commaSyntax({
    rule: 'python',
    fileFallback: false,
    exactNames: true,
    quoteEscapes: true,
    pythonRefusal: 'Error: a line starting with "/" is not a command of this console',
  }),
  commands: nativeCommands,
  expand,
  refuseScript: (filePath) => {
    // The op is there when the application has Python (services/python).
    if (!PYTHON_FILE_RE.test(filePath) || findOp(PYTHON_FILE_OP)) return null
    return `Error: ${filePath} is a Python script, which this console does not run`
  },
  // A Python file runs as run_python_file does, and is recorded as that op.
  runOwnScript: async (filePath, ctx, cc) => {
    const op = PYTHON_FILE_RE.test(filePath) ? findOp(PYTHON_FILE_OP) : undefined
    if (!op) return null
    const outcome = await invokeOp(op, ctx, { path: filePath }, opContextOf(cc, 'py'))
    if (!outcome.ok) return { ok: false, error: `Error: ${outcome.error}` }
    if (outcome.data !== undefined) for (const line of op.format?.(outcome.data) ?? []) cc.print(line)
    return { ok: true }
  },
  candidates,
}

export { NATIVE_SCRIPT_EXT }
