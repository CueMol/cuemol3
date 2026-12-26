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

import { NATIVE_META } from '../../../shared/dialectMeta'
import { commaSyntax } from '../../parser/commaSyntax'
import type { ConsoleDialect } from '../../runtime/types'
import { NATIVE_SCRIPT_EXT } from './builtins'
import { nativeCommands } from './commands'
import { candidates, expand } from './sources'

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
    pythonRefusal: 'Error: a line starting with "/" is Python, which this console does not run',
  }),
  commands: nativeCommands,
  expand,
  refuseScript: (filePath) => {
    if (/\.(py|pym)$/i.test(filePath)) return `Error: ${filePath} is a Python script, which this console does not run`
    return null
  },
  candidates,
}

export { NATIVE_SCRIPT_EXT }
