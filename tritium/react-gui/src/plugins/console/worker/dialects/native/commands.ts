/**
 * @file plugins/console/worker/dialects/native/commands.ts
 * @description The native dialect's commands and their help. The commands are
 * generated once from the op catalogue and the built-ins; `help` is one of
 * them and lists the others, so the two live together.
 */

import { consoleCommandOps, OP_GROUPS } from '@renderer/worker/server/plugin-api/catalog'
import type { AnyOp, Param, OpGroup } from '@renderer/worker/server/plugin-api/catalog'
import { commandHelp, table } from '../../help/helpMarkdown'
import { usageLine } from '../../parser/bindArgs'
import { lookupCommand } from '../../parser/commandLookup'
import type { ConsoleCommand } from '../../runtime/types'
import { NATIVE_BUILTINS } from './builtins'
import { catalogCommands } from './fromCatalog'
import type { CommandOrigin } from './fromCatalog'

/** The commands made from the catalogue, and the op each runs (for `help`). */
interface Generated {
  ops: readonly AnyOp[]
  commands: readonly ConsoleCommand[]
  origins: ReadonlyMap<string, CommandOrigin>
}

let generated: Generated | null = null

/**
 * The native commands, made from the catalogue's console ops. Rebuilt when the
 * catalogue changes (a plugin registers ops after this module has loaded).
 */
function nativeTables(): Generated {
  const ops = consoleCommandOps()
  if (generated?.ops === ops) return generated
  const made = catalogCommands(ops)
  generated = {
    ops,
    commands: [...made.map((g) => g.command), ...NATIVE_BUILTINS, help].sort((a, b) => a.name.localeCompare(b.name)),
    origins: new Map(made.map((g) => [g.command.name, g.origin])),
  }
  return generated
}

/** Every native command, sorted by name. */
export function nativeCommands(): readonly ConsoleCommand[] {
  return nativeTables().commands
}

/** `help syntax`: how a native command is written. */
export const SYNTAX_TOPIC = 'syntax'

const NATIVE_SYNTAX = `# Writing commands

- **Names**: a command name is a verb and what it acts on (\`list_cameras\`, \`add_paint\`).
  A name that is only a noun (\`props\`, \`view\`, \`slab\`) shows that thing, or sets it when given a value.
- **Arguments** are separated by commas, since a selection has spaces in it:
  \`zoom 1crn, chain A and resid 10:20\`
- **Nodes**: name a renderer as object/renderer (\`1crn/cartoon1\`), or any node by \`#uid\`.
- **Lists**: nodes, property paths and files to load may be several, separated by spaces, and may be
  patterns with \`*\` and \`?\`: \`hide 1crn 2abc\`, \`set */cartoon*.width, 2\`, \`load *.pdb\`.
  The command runs for each; one that fails is reported as a warning and the rest still run.
  Write a space in a name as \`my\\ mol\` (a star as \`\\*\`) or quote it; Tab expands a pattern in place.
- **Leaving one out**: an optional argument may be skipped with a bare \`null\`
  (\`set_view 25, null, null, 0 0 0\`); write \`"null"\` for something named null.
- **Number lists** (a centre, a rotation) are written \`x y z\` or \`[x, y, z]\`.
- **Properties** follow their node after a dot: \`set 1crn/cartoon1.width, 2\``

function commandsOf(group: OpGroup): readonly ConsoleCommand[] {
  return nativeCommands().filter((c) => c.group === group)
}

/** `help`: the subjects only, so the list stays short; each subject's help has the commands. */
function subjectIndex(): string {
  const groups = (Object.keys(OP_GROUPS) as OpGroup[]).filter((g) => commandsOf(g).length > 0)
  const rows = [
    ...groups.map((g) => [`\`help ${g}\``, OP_GROUPS[g], String(commandsOf(g).length)]),
    [`\`help ${SYNTAX_TOPIC}\``, 'How commands are written', ''],
  ]
  return [
    '# CueMol commands',
    table(['Subject', 'About', 'Commands'], rows),
    'Type `help <subject>` for its commands, and `help <command>` (or `<command> ?`) for one command\'s arguments.',
  ].join('\n\n')
}

/** `help <subject>`: its commands, one line each. */
function subjectHelp(group: OpGroup): string {
  const rows = commandsOf(group).map((c) => [`\`${c.name}\``, c.summary])
  return [`# ${OP_GROUPS[group]}`, table(['Command', 'Summary'], rows), 'Type `help <command>` for its usage and arguments.'].join('\n\n')
}

/** What an op parameter takes, as the argument table says it. */
function typeOf(p: Param<unknown>): string {
  if (p.kind === 'enum' && p.values) return `one of ${p.values.map((v) => `\`${v}\``).join(', ')}`
  if (p.kind === 'boolean') return '`true` or `false`'
  if (p.kind === 'paths') return 'files (one or more, patterns allowed)'
  if (p.objClass) return `${p.objClass} object`
  return PARAM_TYPE_NAMES[p.semantic ?? p.kind] ?? p.semantic ?? p.kind
}

const PARAM_TYPE_NAMES: Readonly<Record<string, string>> = {
  rendererType: 'renderer type',
  propName: 'property',
  propPath: 'property path',
  propValue: 'value',
  newName: 'name',
  real: 'number',
  vec3: 'x, y, z',
  quat: 'a, x, y, z',
}

/** A command's help: for one made from an op, the op's own text, which the MCP server sends too. */
function nativeCommandHelp(cmd: ConsoleCommand): string {
  const usage = usageLine(cmd.name, cmd.params).replace(/^Usage: /, '')
  const origin = nativeTables().origins.get(cmd.name)
  if (!origin) {
    return commandHelp({
      name: cmd.name,
      usage,
      body: cmd.summary,
      args: cmd.params.map((p) => ({ name: p.name, default: p.default === undefined ? 'required' : p.default === '' ? 'optional' : p.default })),
    })
  }
  const params = origin.op.params as Readonly<Record<string, Param<unknown>>>
  const defaults = origin.alias?.defaults ?? {}
  let note: string | undefined
  if (origin.alias?.fixed) {
    const fixed = Object.entries(origin.alias.fixed).map(([k, v]) => `${k}=${String(v)}`).join(', ')
    note = `\`${origin.op.name}\` with ${fixed}`
  } else if (origin.alias) {
    note = `The same as \`${origin.op.name}\``
  }
  return commandHelp({
    name: cmd.name,
    usage,
    body: origin.op.description,
    args: cmd.params.map((sp) => {
      const p = params[sp.name]
      return {
        name: sp.name,
        type: typeOf(p),
        default: defaults[sp.name] ?? (sp.default === undefined ? 'required' : 'optional'),
        description: p.description,
      }
    }),
    note,
  })
}

const help: ConsoleCommand = {
  name: 'help',
  group: 'console',
  params: [{ name: 'command', default: '' }],
  mode: 'strict',
  mutates: false,
  summary: 'List the subjects, the commands of one subject, or explain one command.',
  completions: [{ source: 'helpTopics', description: 'command or subject' }],
  run(_ctx, args, cc) {
    const topic = args.command.trim()
    if (topic === '') {
      cc.printMarkdown(subjectIndex())
      return { ok: true }
    }
    if (topic in OP_GROUPS) {
      cc.printMarkdown(subjectHelp(topic as OpGroup))
      return { ok: true }
    }
    if (topic === SYNTAX_TOPIC) {
      cc.printMarkdown(NATIVE_SYNTAX)
      return { ok: true }
    }
    const found = lookupCommand(topic, nativeCommands().map((c) => c.name))
    if (found.kind === 'ambiguous') {
      return { ok: false, error: `Error: ambiguous command: ${found.candidates.join(', ')}` }
    }
    const cmd = found.kind === 'found' ? nativeCommands().find((c) => c.name === found.name) : undefined
    if (!cmd) return { ok: false, error: `Error: unknown command: "${topic}"` }
    cc.printMarkdown(nativeCommandHelp(cmd))
    return { ok: true }
  },
}
