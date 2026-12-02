/**
 * @file worker/server/catalog/outputFile.ts
 * @description Where an op that writes a file may write it.
 */

import * as os from 'os'
import * as nodePath from 'path'
import type { OpContext } from './op'

/** A bare file name: no directory part, nothing that climbs out of one. */
const SAFE_BASENAME_RE = /^[A-Za-z0-9._-]+$/

/**
 * The user's desktop, where a model's files go.
 *
 * From `os.homedir()`, not `process.env.HOME`: the worker's environment need
 * not carry HOME, and falling back to the working directory once put a
 * model's file somewhere nobody would look.
 */
export function desktopDir(): string {
  return nodePath.join(os.homedir(), 'Desktop')
}

/**
 * The path an op writes `raw` to, with `ext` added when it has no extension.
 *
 * A caller with `fileAccess: 'any'` (the console, an MCP client) writes where
 * it said; a relative path is taken from the desktop, because an MCP client's
 * working directory is not the worker's (the console resolves its own against
 * its cwd before the op sees it). Any other caller (the agent) gives a bare
 * name and the file goes to the desktop -- or, with `requested`, a path the
 * user wrote in the request (`isRequested`).
 *
 * @returns the path, or why the name is refused.
 */
export function outputPath(oc: OpContext, raw: string, ext: string): { path: string } | { error: string } {
  const name = raw.trim()
  if (name === '') return { error: 'Give a file name.' }
  const withExt = nodePath.extname(name) === '' ? `${name}${ext}` : name
  // Absolute either way, so what an op reports is a path the reader can use.
  if (oc.fileAccess === 'any') return { path: callerPath(withExt) }
  if (oc.fileAccess === 'requested' && isRequested(callerPath(withExt), oc.requestedPaths ?? [])) {
    return { path: callerPath(withExt) }
  }
  if (!SAFE_BASENAME_RE.test(withExt)) {
    const or = oc.fileAccess === 'requested' ? ', or a path the user wrote in the request' : ''
    return { error: `Give a plain file name with no directory, for example picture${ext}; it is saved to the desktop${or}.` }
  }
  return { path: nodePath.join(desktopDir(), withExt) }
}

/**
 * A path a caller gave, made absolute: `~` is the home directory, and a
 * relative path is taken from the desktop, as `outputPath` takes one. The
 * console resolves its own against its cwd before an op sees it; an MCP
 * client's or a model's working directory is not the worker's, which is what
 * a relative path would otherwise be read against.
 */
export function callerPath(raw: string): string {
  const p = raw.trim()
  const home = p === '~' || p.startsWith('~/') ? nodePath.join(os.homedir(), p.slice(1)) : p
  return nodePath.resolve(desktopDir(), home)
}

/**
 * Whether `target` (absolute, its extension added) is a path the user wrote:
 * the same path, or the same without the extension when the user wrote none
 * (`~/work/fig1` asked for, `~/work/fig1.png` written).
 */
function isRequested(target: string, requested: readonly string[]): boolean {
  const bare = target.slice(0, target.length - nodePath.extname(target).length)
  return requested.some((p) => {
    const asked = callerPath(p)
    return asked === target || (nodePath.extname(asked) === '' && asked === bare)
  })
}

/**
 * Quoted text, or a run that starts like a path (`~/`, `/`, `./`, `../`, a
 * drive letter) where a word starts (not the `/` inside `a/b` or a URL) and
 * goes on to a space or a non-ASCII character.
 * Unquoted, a path ends at the first non-ASCII character so that one written
 * straight into Japanese text (`~/work/fig.png` followed by Japanese) does not take the
 * words after it; a path with non-ASCII in it is written in quotes.
 */
const PATH_RE = /["'`\u201c\u300c]([^"'`\u201d\u300d\n]+)["'`\u201d\u300d]|(?<![\x21-\x7e])((?:~|\.{1,2})?\/[\x21-\x7e]+|[A-Za-z]:\\[\x21-\x7e]+)/g

/** Trailing punctuation that ends a sentence rather than a path. */
const TRAILING_RE = /[.,;:!?)\]]+$/

/** The paths written in `text` (a request), as written: `~/work/fig1.png`, quoted ones included. */
export function pathsInText(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(PATH_RE)) {
    const quoted = m[1]
    const raw = quoted !== undefined ? quoted.trim() : m[2].replace(TRAILING_RE, '')
    if (quoted !== undefined && !/[\\/]/.test(raw)) continue
    if (raw !== '') out.push(raw)
  }
  return out
}
