/**
 * @file plugins/pymol-console/worker/callForm.ts
 * @description PyMOL's Python call form of a dotted command, read as a
 * command line.
 *
 * `util.cbag('ligand')` and `movie.rock(10)` are Python in PyMOL -- the line
 * is not a command, so PyMOL hands it to Python, which calls the function the
 * command of the same name would call. Scripts write both forms. The console
 * has no Python, but for the dotted commands it has, the call form means
 * exactly the command with the same arguments, so it is rewritten to that
 * (`util.cbag ligand`) rather than refused as Python. `cmd.<name>(...)` is the
 * Python API of the command `<name>` itself, so it reads as that command
 * (and is skipped or refused as that command would be).
 */

/** Split `a, 'b,c', [1, 2]` at the commas that are not inside quotes or brackets. */
function splitArgs(text: string): string[] {
  const out: string[] = []
  let depth = 0
  let quote: string | null = null
  let start = 0
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (quote !== null) {
      if (ch === quote) quote = null
    } else if (ch === '"' || ch === "'") quote = ch
    else if (ch === '(' || ch === '[') depth += 1
    else if (ch === ')' || ch === ']') depth -= 1
    else if (ch === ',' && depth === 0) {
      out.push(text.slice(start, i))
      start = i + 1
    }
  }
  out.push(text.slice(start))
  return out.map((a) => a.trim()).filter((a) => a !== '')
}

/** A Python string literal's contents; anything else unchanged. */
function unquote(v: string): string {
  const m = /^(['"])(.*)\1$/s.exec(v.trim())
  return m ? m[2] : v.trim()
}

/**
 * The command line a dotted call stands for, or null when `text` is not one
 * (or names a command the console does not have, which then stays an error).
 *
 * @param text - the line as typed.
 * @param commands - the console's command names.
 */
export function fromCallForm(text: string, commands: readonly string[]): string | null {
  const m = /^([A-Za-z_]\w*\.[A-Za-z_]\w*)\s*\((.*)\)\s*$/s.exec(text.trim())
  if (!m) return null
  // `cmd.color('red', 'lig')` is the API call of the command itself.
  if (m[1].startsWith('cmd.')) m[1] = m[1].slice(4)
  else if (!commands.includes(m[1])) return null
  const args = splitArgs(m[2]).map((a) => {
    const kw = /^([A-Za-z_]\w*)\s*=(?!=)\s*(.*)$/s.exec(a)
    return kw ? `${kw[1]}=${unquote(kw[2])}` : unquote(a)
  })
  return args.length === 0 ? m[1] : `${m[1]} ${args.join(', ')}`
}
