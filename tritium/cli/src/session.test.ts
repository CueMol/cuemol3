/**
 * What a batch sends the app: the bodies on the wire, and the edit lock
 * around a command line that is several runs.
 */

import * as fs from 'node:fs'
import * as http from 'node:http'
import type { AddressInfo } from 'node:net'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { appDialects } from './dialects'
import { httpTransport } from './httpTransport'
import { runOnce, runStartupScripts } from './session'
import type { Session } from './session'
import type { ConsoleTransport } from './transport'

const seen: [string | undefined, Record<string, unknown>][] = []
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tcli-session-'))
const server = http.createServer((req, res) => {
  let text = ''
  req.on('data', (c) => { text += c })
  req.on('end', () => {
    const body = JSON.parse(text) as Record<string, unknown>
    seen.push([req.url, body])
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ entries: [], aborted: body.text === 'bad', interrupted: false, cwd: '/next' }))
  })
})

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const file = path.join(dir, 'info.json')
  const { port } = server.address() as AddressInfo
  fs.writeFileSync(file, JSON.stringify({ port, token: 't', pid: process.pid, endpoints: ['console'] }))
  vi.stubEnv('CUEMOL_LOCAL_API_INFO', file)
})
afterAll(() => {
  vi.unstubAllEnvs()
  server.close()
  fs.rmSync(dir, { recursive: true })
})
beforeEach(() => { seen.length = 0 })

const session = (): Session => ({ dialect: 'native', cwd: '/w', echo: false, dialects: appDialects(null) })

describe('runOnce', () => {
  it('sends -c as one run, with no explicit lock', async () => {
    expect(await runOnce(httpTransport, session(), [{ text: 'help', dialect: 'pymol' }])).toBe(0)
    expect(seen).toEqual([['/console/run', { dialect: 'pymol', text: 'help', cwd: '/w' }]])
  })

  it('holds the edit lock from before the first of several runs to after the last, even when one fails', async () => {
    const subs = ['a', 'bad', 'c'].map((text) => ({ text, dialect: 'native' }))
    expect(await runOnce(httpTransport, session(), subs)).toBe(1)
    const lock = seen[0][1].owner
    expect(typeof lock).toBe('string')
    expect(seen).toEqual([
      ['/console/lock', { action: 'acquire', owner: lock }],
      ['/console/run', { dialect: 'native', text: 'a', cwd: '/w', lock }],
      ['/console/run', { dialect: 'native', text: 'bad', cwd: '/next', lock }],
      ['/console/lock', { action: 'release', owner: lock }],
    ])
  })
})

describe('runStartupScripts', () => {
  it('runs each script in its own folder, goes on after one fails, and keeps stdout clean', async () => {
    const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    const ran: unknown[] = []
    const transport = {
      startupScripts: () => Promise.resolve([
        { path: '/home/u/.cuemol/startup.txt', run: true as const, dialect: 'native' },
        { path: '/home/u/.cuemol/startup.cxc', run: false as const, reason: 'startup.cxc skipped' },
        { path: '/home/u/.cuemol/startup.pml', run: true as const, dialect: 'pymol' },
      ]),
      run: (req: unknown) => {
        ran.push(req)
        return Promise.resolve({ entries: [{ kind: 'output' as const, text: 'done' }], aborted: ran.length === 1, interrupted: false, cwd: '/x' })
      },
    } as unknown as ConsoleTransport
    await runStartupScripts(transport, new AbortController().signal)
    const errText = err.mock.calls.map((c) => String(c[0])).join('')
    const outCalls = out.mock.calls.length
    out.mockRestore()
    err.mockRestore()
    expect(ran).toEqual([
      { dialect: 'native', scriptPath: '/home/u/.cuemol/startup.txt', cwd: '/home/u/.cuemol' },
      { dialect: 'pymol', scriptPath: '/home/u/.cuemol/startup.pml', cwd: '/home/u/.cuemol' },
    ])
    expect(outCalls).toBe(0)
    expect(errText).toContain('[startup] done')
    expect(errText).toContain('[startup] startup.cxc skipped')
  })
})
