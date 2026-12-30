#!/usr/bin/env node
/**
 * @file tritium_cli.ts
 * @description A command line for a running CueMol: the console panel's two
 * dialects (native and PyMOL), from a terminal.
 *
 * A thin client. Every line is sent to the app's local API server
 * (`/console/run`, `/console/complete`) and runs there exactly as if typed
 * into the panel, against the active tab. The port and token are read from
 * the info file the app writes while the server is up, so nothing has to be
 * pasted. The working directory is this process's: relative paths in a
 * command are resolved against it, and `cd` moves it for the session.
 *
 * Bundled by scripts/build.mjs into one file, `dist/tritium_cli.mjs`,
 * shipped with the app as `<resources>/cli/tritium_cli` (`.cmd` on Windows),
 * a wrapper that runs it in the app's own executable as Node
 * (ELECTRON_RUN_AS_NODE). Run that way, it starts the app when no running app
 * answers, and the app opens command line access for that run of it. From the
 * repo, `task run_tritium_cli` builds and runs it against the dev app.
 *
 *   tritium_cli                        interactive (Tab completes, Ctrl-C stops a run)
 *   tritium_cli -c "fetch 1crn; create_renderer 1crn, ribbon"
 *   tritium_cli 1crn.pdb map.ccp4      open files (inputs.ts), then exit; -i stays interactive
 *   tritium_cli script.qax             run a script (.qax, .pml, .txt)
 *   cat cmds.txt | tritium_cli         run what is piped in
 *   tritium_cli skill [install]        the agent skill (skill.ts)
 *   tritium_cli mcp                    MCP over stdio, relayed to /mcp (mcpBridge.ts)
 *   tritium_cli status | --version     about the app, without starting it
 *   tritium_cli --headless script.pml  run in this process, with no app (headless.ts)
 *
 * This module reads the command line (args.ts) and hands over: to the batch
 * (session.ts), the prompt (interactive.ts) or a subcommand. All of them reach
 * the app through a `ConsoleTransport` (transport.ts).
 */

import * as fs from 'node:fs'
import * as path from 'node:path'
import * as readline from 'node:readline'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { ConsoleInfoResponse, LocalApiEndpoint } from '@cuemol/console-kit'
import { parseArgv, SUBCOMMAND_USAGE, USAGE, UsageError } from './args'
import type { RunCommand } from './args'
import { alive, ensureApp, MCP_NOT_RUNNING, readInfo, readInfoFile } from './connection'
import { appDialects, findDialect, NATIVE_DIALECT } from './dialects'
import { DEFAULT_VIEW_SIZE, startHeadless } from './headless'
import { httpTransport } from './httpTransport'
import { buildSubmissions } from './inputs'
import { interactive } from './interactive'
import { createMcpBridge } from './mcpBridge'
import { runOnce, runStartupScripts } from './session'
import type { Session } from './session'
import { defaultSkillDir, installSkill } from './skill'
import SKILL_TEXT from './skill/SKILL.md'
import { statusReport } from './status'
import { fail, startSpinner } from './terminal'
import type { ConsoleTransport } from './transport'
import { packageVersion, versionLines } from './version'

function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    process.stdin.on('data', (c) => chunks.push(c))
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    process.stdin.on('error', reject)
  })
}

const isFile = (p: string): boolean => {
  try {
    return fs.statSync(p).isFile()
  } catch {
    return false
  }
}

/** The app's /console/info when it is running with the console open, without starting it. */
async function appInfoIfRunning(): Promise<ConsoleInfoResponse | null> {
  const info = readInfo()
  if (info instanceof Error || !alive(info.pid)) return null
  return httpTransport.info()
}

/** Start the app if asked to and needed; false (with the reason printed) when it is not there. */
async function connect(launch: boolean, endpoint: LocalApiEndpoint = 'console'): Promise<boolean> {
  let stopSpinner = () => {}
  try {
    if (launch) {
      await ensureApp({
        endpoint,
        onStart: () => {
          if (process.stderr.isTTY) stopSpinner = startSpinner('Starting CueMol3', 0)
          else process.stderr.write('Starting CueMol3...\n')
        },
      })
    } else {
      const info = readInfo(undefined, endpoint)
      if (info instanceof Error) throw info
    }
    return true
  } catch (e) {
    stopSpinner()
    fail((e as Error).message)
    return false
  } finally {
    stopSpinner()
  }
}

/** The console's own command line: files, -c, piped text, or the prompt. */
async function runMain(opts: RunCommand): Promise<number> {
  const stdinText = opts.files.includes('-') ? await readStdin() : null
  // Which dialects exist, and which files are their scripts, is the app's to
  // say: connect (or start the engine here) before reading the command line's files.
  let transport: ConsoleTransport = httpTransport
  if (opts.headless) {
    const started = startHeadless({ size: opts.size ?? DEFAULT_VIEW_SIZE, verbose: opts.verbose })
    if (started instanceof Error) {
      fail(`tritium_cli: ${started.message}`)
      return 1
    }
    transport = started
  } else if (!(await connect(opts.launch))) return 1
  const appInfo = await transport.info()
  const dialects = appDialects(appInfo)
  if (opts.dialect !== null && !findDialect(dialects, opts.dialect)) {
    process.stderr.write(`tritium_cli: no such dialect: ${opts.dialect} (CueMol speaks ${dialects.list.map((d) => d.id).join(', ')})\n`)
    return 2
  }
  const session: Session = {
    dialect: opts.dialect ?? NATIVE_DIALECT,
    cwd: process.cwd(),
    echo: opts.echo,
    dialects,
    blocking: opts.headless,
  }
  // Before the command line's own input, as the app runs them before the files it was handed.
  if (opts.rc) await runStartupScripts(transport, new AbortController().signal)
  const subs = buildSubmissions(opts.files, opts.command, session.dialect, session.cwd, {
    isFile,
    readText: (p) => {
      if (p === '-') return stdinText
      try {
        return fs.readFileSync(p, 'utf8')
      } catch {
        return null
      }
    },
  }, dialects, opts.headless)
  if (subs instanceof UsageError) {
    process.stderr.write(`tritium_cli: ${subs.message}\n${USAGE}\n`)
    return 2
  }
  if (subs instanceof Error) {
    fail(`tritium_cli: ${subs.message}`)
    return 1
  }

  if (subs.length > 0) {
    const code = await runOnce(transport, session, subs, !opts.headless)
    if (code !== 0 || !opts.interactive || !process.stdin.isTTY || session.quit) return code
    return interactive(transport, session, appInfo)
  }
  if (!process.stdin.isTTY) {
    return runOnce(transport, session, [{ text: await readStdin(), dialect: session.dialect }], !opts.headless)
  }
  return interactive(transport, session, appInfo)
}

/** `tritium_cli mcp`: the stdio transport over the app's /mcp. */
async function mcpMain(launch: boolean): Promise<number> {
  if (!(await connect(launch, 'mcp'))) return 1
  const bridge = createMcpBridge({
    prefix: `tcli-${process.pid}-${randomBytes(4).toString('hex')}-`,
    write: (line) => process.stdout.write(`${line}\n`),
    post: async (body, headers) => {
      const info = readInfo(undefined, 'mcp')
      if (info instanceof Error) throw info
      let res: Response
      try {
        res = await fetch(`http://127.0.0.1:${info.port}/mcp`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
            Authorization: `Bearer ${info.token}`,
            ...headers,
          },
          body: JSON.stringify(body),
        })
      } catch {
        throw new Error(MCP_NOT_RUNNING)
      }
      if (res.status === 404) throw new Error(MCP_NOT_RUNNING)
      if (res.status === 401 || res.status === 403) throw new Error(`CueMol refused the connection (${res.status}).`)
      return { status: res.status, text: await res.text() }
    },
  })
  const rl = readline.createInterface({ input: process.stdin, terminal: false })
  const pending = new Set<Promise<void>>()
  rl.on('line', (line) => {
    const p = bridge.handleLine(line).catch((e: unknown) => fail(`tritium_cli mcp: ${(e as Error).message}`))
    pending.add(p)
    void p.finally(() => pending.delete(p))
  })
  await new Promise<void>((resolve) => rl.on('close', () => resolve()))
  await Promise.allSettled([...pending])
  return 0
}

async function main(argv: string[]): Promise<number> {
  const cmd = parseArgv(argv)
  if (cmd instanceof UsageError) {
    process.stderr.write(`tritium_cli: ${cmd.message}\n${USAGE}\n`)
    return 2
  }
  switch (cmd.kind) {
    case 'help':
      process.stdout.write(`${cmd.topic ? SUBCOMMAND_USAGE[cmd.topic] : USAGE}\n`)
      return 0
    case 'version': {
      if (!cmd.headless) {
        for (const l of versionLines(packageVersion(), await appInfoIfRunning())) process.stdout.write(`${l}\n`)
        return 0
      }
      // The engine says its own version, so it is started to ask.
      const started = startHeadless({ size: DEFAULT_VIEW_SIZE, verbose: false })
      if (started instanceof Error) {
        fail(`tritium_cli: ${started.message}`)
        return 1
      }
      const info = await started.info()
      process.stdout.write(`CueMol3 ${info?.version ?? 'unknown'}${info?.build ? ` (build ${info.build})` : ''}, headless\n`)
      return 0
    }
    case 'status': {
      const { lines, code } = statusReport(readInfoFile(), alive, await appInfoIfRunning())
      for (const l of lines) process.stdout.write(`${l}\n`)
      return code
    }
    case 'skill': {
      if (!cmd.install) {
        process.stdout.write(SKILL_TEXT)
        return 0
      }
      const written = installSkill(SKILL_TEXT, cmd.dir ? path.resolve(cmd.dir) : defaultSkillDir(), cmd.force)
      if (written instanceof Error) {
        fail(`tritium_cli: ${written.message}`)
        return 1
      }
      process.stdout.write(`Installed ${written}\n`)
      return 0
    }
    case 'mcp':
      return mcpMain(cmd.launch)
    case 'run':
      return runMain(cmd)
  }
}

/** Whether this module is the script Node was started with (through a symlink, as npm's bin link is). */
function isEntry(): boolean {
  if (!process.argv[1]) return false
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

/** Resolves once everything written to `stream` so far has gone out (a pipe is written asynchronously). */
const flushed = (stream: NodeJS.WriteStream): Promise<void> => new Promise((resolve) => stream.write('', () => resolve()))

if (isEntry()) {
  // Exit only after the output is out: piped, a large answer (MCP tools/list,
  // help) is still queued when main returns, and process.exit would cut it.
  void main(process.argv.slice(2))
    .then(async (code) => {
      await Promise.all([flushed(process.stdout), flushed(process.stderr)])
      return code
    })
    .then((code) => process.exit(code))
}
