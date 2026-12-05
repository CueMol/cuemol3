/**
 * The quiet (automatic) check: it only moves forward, to a release newer
 * than the one held, and never while the app is on its way out to install.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { UpdateController, type Installer, type UpdateStatus } from './controller'
import { parseVersion } from './version'

const BODY = Buffer.from('installer bytes')
const DIGEST = `sha256:${createHash('sha256').update(BODY).digest('hex')}`

let server: http.Server
let workDir: string
/** What the feed answers next: a release tag, or null for "no network". */
let feed: string | null
let statuses: UpdateStatus[]
let installer: Installer & { discard: ReturnType<typeof vi.fn> }
let mayReplace: boolean

beforeEach(async () => {
  server = http.createServer((_req, res) => res.end(BODY))
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  workDir = mkdtempSync(path.join(tmpdir(), 'upd-ctl-'))
  statuses = []
  mayReplace = true
  installer = {
    firstStep: 'stage',
    canInstall: () => ({ ok: true }),
    prepare: async () => {},
    discard: vi.fn(async () => {}),
    launchSwap: () => {},
  }
})
afterEach(async () => {
  await new Promise((r) => server.close(r))
  rmSync(workDir, { recursive: true, force: true })
})

function makeController(): UpdateController {
  const port = (server.address() as AddressInfo).port
  const fetchFn = (async () => {
    if (feed === null) throw new Error('offline')
    const name = `CueMol3-${feed}-macOS-arm64-Installer.dmg`
    const assets = [{ name, browser_download_url: `http://127.0.0.1:${port}/${name}`, size: BODY.length, digest: DIGEST }]
    return new Response(JSON.stringify({ tag_name: `v${feed}`, html_url: 'https://example.invalid/r', assets }))
  }) as typeof fetch
  return new UpdateController({
    current: parseVersion('3.0.0.1')!,
    platform: 'darwin-arm64',
    feedUrl: 'http://feed.invalid/',
    fetchFn,
    workDir,
    installer,
    onStatus: (s) => statuses.push(s),
    mayReplace: () => mayReplace,
  })
}

/** A controller holding a downloaded 3.0.1.2. */
async function downloaded(): Promise<UpdateController> {
  feed = '3.0.1.2'
  const c = makeController()
  await c.check(true)
  await c.download()
  expect(c.status().state.phase).toBe('downloaded')
  return c
}

describe('quiet update check', () => {
  it('keeps a downloaded release unless a newer one is out, then discards it and offers the newer', async () => {
    const c = await downloaded()
    const dir = path.join(workDir, 'download')
    statuses = []

    // The same release, an older one, and no network: nothing changes and
    // nothing is pushed (no `checking` either).
    for (const f of ['3.0.1.2', '3.0.0.9', null]) {
      feed = f
      await c.check(false)
    }
    expect(statuses).toEqual([])
    expect(c.status().state.phase).toBe('downloaded')
    expect(existsSync(dir)).toBe(true)

    feed = '3.0.2.5'
    await c.check(false)
    expect(c.status().state).toMatchObject({ phase: 'available', release: { version: '3.0.2.5' } })
    expect(existsSync(dir)).toBe(false)
    expect(installer.discard).toHaveBeenCalledTimes(1)
    expect(statuses.map((s) => s.state.phase)).toEqual(['available'])
  })

  it('leaves a staged update alone while the host is restarting to install it', async () => {
    const c = await downloaded()
    await c.install()
    expect(c.status().state.phase).toBe('readyToRestart')

    mayReplace = false
    feed = '3.0.2.5'
    await c.check(false)
    expect(c.status().state).toMatchObject({ phase: 'readyToRestart', release: { version: '3.0.1.2' } })
    expect(installer.discard).not.toHaveBeenCalled()
    expect(c.swapOnQuit()).toBe(true)
  })
})
