#!/usr/bin/env node
/**
 * @file e2e/gfxShots.mjs
 * @description Picture check for the 3D view: launches the built app (out/)
 * under Playwright's Electron driver, builds each scene of `gfxCases.mjs`
 * through the console (`tritium_cli`), and saves what the view shows as a PNG.
 * With `--baseline` it then compares every picture with the one of an earlier
 * run.
 *
 * Meant for a change to the drawing code that must not change the picture:
 * record before the change, compare after it, on the same machine. Pictures
 * depend on the GPU and its driver, so a baseline is not portable and none is
 * kept in the repository.
 *
 * Usage (from tritium/react-gui, after `task build_tritium`):
 *   node e2e/gfxShots.mjs --out <dir> [--baseline <dir>] [options]
 *
 * Exit code: 0 = all pictures taken (and equal to the baseline, when given),
 * 1 = a picture differs, 2 = the run failed.
 */

import { parseArgs } from 'node:util'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, createWriteStream, existsSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron } from 'playwright-core'
import { CASES, TIMING_STEPS } from './gfxCases.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const APP_DIR = resolve(HERE, '..')
const REPO = resolve(APP_DIR, '../..')
const CLI = resolve(APP_DIR, '../cli/dist/tritium_cli.mjs')
const require = createRequire(import.meta.url)
const CALLER_CWD = process.env.INSPECT_CWD || process.cwd()

const USAGE = `Usage: node e2e/gfxShots.mjs --out <dir> [options]

Options:
  --out <dir>          where the pictures and report.json go (required)
  --baseline <dir>     an earlier --out to compare with
  --only <name>        run only this case (repeatable)
  --list               print the case names and exit
  --size <WxH>         window content size (default 1000x760)
  --tolerance <n>      channel difference a pixel may have (default 2)
  --max-ratio <r>      share of pixels over the tolerance allowed (default 0.0005)
  --timing             skip the pictures; turn a scene with the mouse and report
                       what a frame costs (written to timing.json)
  --native-scale       draw at the display's own pixel ratio (2 on a Retina display)
                       instead of 1; pictures then depend on the display
  --serve              launch, print how to reach the app, and wait (to try
                       console lines by hand); Ctrl-C to quit
  --timeout <sec>      startup timeout (default 90)
`

const { values: opt } = parseArgs({
  options: {
    out: { type: 'string' },
    baseline: { type: 'string' },
    only: { type: 'string', multiple: true, default: [] },
    list: { type: 'boolean', default: false },
    size: { type: 'string', default: '1000x760' },
    tolerance: { type: 'string', default: '2' },
    'max-ratio': { type: 'string', default: '0.0005' },
    serve: { type: 'boolean', default: false },
    'native-scale': { type: 'boolean', default: false },
    timing: { type: 'boolean', default: false },
    timeout: { type: 'string', default: '90' },
    help: { type: 'boolean', short: 'h', default: false },
  },
})

if (opt.list) {
  for (const c of CASES) console.log(`${c.name}\t${c.what}`)
  process.exit(0)
}
if (opt.help || !opt.out) {
  process.stdout.write(USAGE)
  process.exit(opt.help ? 0 : 2)
}

const outDir = resolve(CALLER_CWD, opt.out)
const baseDir = opt.baseline ? resolve(CALLER_CWD, opt.baseline) : null
mkdirSync(outDir, { recursive: true })
const [winW, winH] = opt.size.split('x').map(Number)
const tolerance = Number(opt.tolerance)
const maxRatio = Number(opt['max-ratio'])
const cases = opt.only.length ? CASES.filter((c) => opt.only.includes(c.name)) : CASES
if (!cases.length) {
  console.error('[gfx] no such case; --list shows the names')
  process.exit(2)
}

const INFO_FILE = join(outDir, 'local-api.json')
const VIEW = '[data-molview-canvas]'
const log = (...a) => console.log('[gfx]', ...a)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitFor(fn, timeoutMs, what) {
  const t0 = Date.now()
  for (;;) {
    const v = await fn().catch(() => undefined)
    if (v) return v
    if (Date.now() - t0 > timeoutMs) throw new Error(`timed out waiting for ${what}`)
    await sleep(200)
  }
}

/** Run console text in the launched app; rejects when a line fails. */
function consoleRun(text, dialect) {
  const args = [CLI, '--no-launch', ...(dialect ? ['--dialect', dialect] : []), '-c', text]
  return new Promise((done, fail) => {
    const p = spawn(process.execPath, args, { env: { ...process.env, CUEMOL_LOCAL_API_INFO: INFO_FILE } })
    let out = ''
    p.stdout.on('data', (d) => { out += d })
    p.stderr.on('data', (d) => { out += d })
    p.on('error', fail)
    p.on('close', (code) => (code === 0 ? done(out) : fail(new Error(`console: ${text}\n${out.trim()}`))))
  })
}

/** `$DATA` and `$OUT` in a case's lines. */
const expand = (line) => line.replaceAll('$DATA', join(REPO, 'tests/test_data')).replaceAll('$OUT', outDir)

/**
 * Screenshot the view until two shots in a row are the same bytes: the
 * temporal anti-aliasing and the ambient occlusion keep refining for some
 * frames after the scene stops changing.
 */
async function stableShot(page, file) {
  const view = page.locator(VIEW).first()
  let last = null
  let prev = null
  for (let i = 0; i < 40; i++) {
    await sleep(250)
    const buf = await view.screenshot({ animations: 'disabled' })
    if (last && buf.equals(last)) {
      writeFileSync(file, buf)
      return true
    }
    prev = last
    last = buf
  }
  // Keep the last two, so what keeps changing can be looked at.
  writeFileSync(file.replace(/\.png$/, '_unsettled.png'), prev)
  writeFileSync(file, last)
  return false
}

/** Compare two PNG files in the app's main process (no decoder needed here). */
function compare(app, a, b) {
  return app.evaluate(({ nativeImage }, [fa, fb, tol]) => {
    const ia = nativeImage.createFromPath(fa)
    const ib = nativeImage.createFromPath(fb)
    const sa = ia.getSize()
    const sb = ib.getSize()
    if (sa.width !== sb.width || sa.height !== sb.height) {
      return { sizeDiffers: true, a: sa, b: sb }
    }
    const pa = ia.toBitmap()
    const pb = ib.toBitmap()
    let over = 0
    let max = 0
    for (let i = 0; i < pa.length; i += 4) {
      const d = Math.max(Math.abs(pa[i] - pb[i]), Math.abs(pa[i + 1] - pb[i + 1]), Math.abs(pa[i + 2] - pb[i + 2]))
      if (d > max) max = d
      if (d > tol) over++
    }
    return { sizeDiffers: false, pixels: pa.length / 4, over, max }
  }, [a, b, tolerance])
}

/** Close without hanging on the unsaved-changes prompt (tritium/CLAUDE.md). */
async function shutdown(app, page) {
  const closing = app.close().catch(() => {})
  const t0 = Date.now()
  while (Date.now() - t0 < 15000) {
    const done = await Promise.race([closing.then(() => true), sleep(300).then(() => false)])
    if (done) return
    try {
      await page.locator('.bp5-dialog button', { hasText: "Don't Save" }).first().click({ timeout: 300 })
    } catch {
      /* no prompt, or the page is gone */
    }
  }
  app.process().kill('SIGKILL')
}

// --- run ---

const appLog = createWriteStream(join(outDir, 'app.log'))
let appOut = ''
let app
let page
let exitCode = 0
try {
  if (!existsSync(CLI)) throw new Error(`${CLI} is missing; run \`task build_tritium\``)
  rmSync(INFO_FILE, { force: true })
  log('launching', APP_DIR)
  app = await _electron.launch({
    executablePath: require('electron'),
    // One device pixel per CSS pixel, so a picture has the same size on any display.
    // sRGB, whatever the display's colour profile: a screenshot is otherwise
    // converted to the display's colour space (P3 on a recent Mac), which
    // shifts every saturated colour away from what the view drew.
    args: ['.', ...(opt['native-scale'] ? [] : ['--force-device-scale-factor=1']), '--force-color-profile=srgb', '--tritium-cli'],
    cwd: APP_DIR,
    env: { ...process.env, CUEMOL_E2E: '1', CUEMOL_FRESH_PREFS: '1', CUEMOL_LOCAL_API_INFO: INFO_FILE },
    timeout: Number(opt.timeout) * 1000,
  })
  let shaderReady = false
  const onOut = (d) => {
    appLog.write(d)
    appOut += String(d)
    if (String(d).includes('shader program created OK')) shaderReady = true
  }
  app.process().stdout.on('data', onOut)
  app.process().stderr.on('data', onOut)

  page = await app.firstWindow()
  await waitFor(
    () => page.evaluate(() => {
      const s = window.__cuemolE2E?.status()
      return s && s.cueMolReady && s.layoutLoaded && s.themeLoaded && s.pluginsLoaded
    }),
    Number(opt.timeout) * 1000,
    'window.__cuemolE2E status (is out/ a dev build? run `task build_tritium`)',
  )
  await waitFor(async () => shaderReady, 30000, 'shader program created OK')
  await waitFor(async () => existsSync(INFO_FILE), 30000, 'the local API server (command line access)')
  const placed = await app.evaluate(({ BrowserWindow, screen }, s) => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('render.html'))
    if (win.isMaximized()) win.unmaximize()
    win.setContentSize(s.w, s.h)
    // Keep the window clear of the real pointer. Ignoring its events (below)
    // is not enough: when the page's layout changes (the hover label
    // appears), Chromium sends itself a mouse move at the place of the real
    // pointer, and the hover under test moves there.
    const cur = screen.getCursorScreenPoint()
    const area = screen.getDisplayNearestPoint(cur).workArea
    const b = win.getBounds()
    const inside = (r) => cur.x >= r.x - 8 && cur.x < r.x + r.width + 8 && cur.y >= r.y - 8 && cur.y < r.y + r.height + 8
    if (inside(b)) {
      const spots = [
        { x: area.x, y: area.y }, { x: area.x + area.width - b.width, y: area.y },
        { x: area.x, y: area.y + area.height - b.height },
        { x: area.x + area.width - b.width, y: area.y + area.height - b.height },
      ]
      const free = spots.find((p) => !inside({ ...b, ...p }))
      if (free) win.setPosition(free.x, free.y)
    }
    // The window is on the user's screen: the real pointer passing over it
    // would hover, click and scroll the view under test. The moves this
    // script makes do not come through the OS and still arrive.
    if (!s.serve) win.setIgnoreMouseEvents(true)
    const at = win.getBounds()
    return { cur, at, clear: !inside(at) }
  }, { w: winW, h: winH, serve: opt.serve })
  log(`window at ${placed.at.x},${placed.at.y}; real pointer at ${placed.cur.x},${placed.cur.y}`)
  if (!placed.clear) log('note: the real pointer is over the window and no corner of the screen is free of it; the hover case may fail')
  await page.evaluate(() => window.__cuemolE2E.setTheme('dark'))
  log('app ready')

  if (opt.serve) {
    log(`serving. Try: CUEMOL_LOCAL_API_INFO=${INFO_FILE} node ${CLI} --no-launch -c "help"`)
    await new Promise((r) => process.on('SIGINT', r))
  } else if (opt.timing) {
    await consoleRun('create_scene timing')
    for (const step of TIMING_STEPS) await consoleRun(expand(step))
    await sleep(3000)
    appOut = ''
    // Drag in a circle: every move is a camera change, so a frame.
    const box = await page.locator(VIEW).first().boundingBox()
    const cx = box.x + box.width / 2
    const cy = box.y + box.height / 2
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    const t0 = Date.now()
    for (let i = 0; Date.now() - t0 < 12000; i++) {
      await page.mouse.move(cx + 60 * Math.cos(i / 15), cy + 60 * Math.sin(i / 15))
      await sleep(4)
    }
    await page.mouse.up()
    await sleep(500)
    const rows = [...appOut.matchAll(/Render timing[^\n]*?scene ([\d.]+), gtao ([\d.]+), denoise ([\d.]+), composite ([\d.]+), post-AA\/jitter ([\d.]+), total ([\d.]+); frame interval median ([\d.]+) max ([\d.]+)/g)]
      .map((m) => m.slice(1).map(Number))
    if (rows.length < 5) throw new Error(`only ${rows.length} timing reports in the app log`)
    const median = (k) => rows.map((r) => r[k]).sort((a, b) => a - b)[Math.floor(rows.length / 2)]
    const names = ['scene', 'gtao', 'denoise', 'composite', 'postAA', 'total', 'interval']
    const timing = Object.fromEntries(names.map((n, k) => [n, median(k)]))
    timing.reports = rows.length
    writeFileSync(join(outDir, 'timing.json'), JSON.stringify(timing, null, 2))
    log('CPU submit per frame, ms (median of the reports, 30 frames each):')
    log(`  scene ${timing.scene}  gtao ${timing.gtao}  denoise ${timing.denoise}  composite ${timing.composite}  post-AA ${timing.postAA}  total ${timing.total}`)
    log(`  frame interval ${timing.interval}  (${rows.length} reports)`)
    if (baseDir && existsSync(join(baseDir, 'timing.json'))) {
      const was = JSON.parse(readFileSync(join(baseDir, 'timing.json'), 'utf8'))
      log(`  baseline total ${was.total} -> ${timing.total}  (${(((timing.total - was.total) / was.total) * 100).toFixed(1)}%)`)
    }
  } else {
    const report = []
    for (const c of cases) {
      const entry = { name: c.name, what: c.what }
      report.push(entry)
      try {
        c.before?.(outDir)
        await consoleRun(`create_scene ${c.name}`)
        for (const step of c.steps) {
          const [dialect, text] = Array.isArray(step) ? step : [undefined, step]
          await consoleRun(expand(text), dialect)
        }
        const file = join(outDir, `${c.name}.png`)
        if (c.loseDevice) {
          // The picture must come back as it was after the GPU device has
          // been lost and restored: every resource is made again.
          await page.mouse.move(0, 0)
          const before = file.replace(/\.png$/, '_before.png')
          await stableShot(page, before)
          const lost = await page.evaluate(() => window.__cuemolE2E.simulateDeviceLoss())
          if (!lost) throw new Error('the device could not be lost (no WEBGL_lose_context?)')
          entry.settled = await stableShot(page, file)
          const r = await compare(app, file, before)
          if (r.sizeDiffers || r.over / r.pixels > maxRatio) {
            throw new Error(`the picture did not come back after the device loss (over=${r.over} max=${r.max}; see ${before})`)
          }
        } else if (c.hover) {
          // Point at a fixed place of the view; what is under it shows in the picture.
          const box = await page.locator(VIEW).first().boundingBox()
          const x = box.x + box.width * c.hover[0]
          const y = box.y + box.height * c.hover[1]
          const label = page.locator('.molview-hover-label')
          const shown = () => label.isVisible().catch(() => false)
          // The hover can be lost between the pick and the picture (the view
          // redraws when its ambient probes are baked a moment after the
          // scene stops changing), so the whole step is tried again.
          let kept = false
          for (let attempt = 0; attempt < 4 && !kept; attempt++) {
            // One move can be dropped while the worker is still busy with the
            // scene, so approach the place again until the hover label shows.
            for (let i = 0; i < 20 && !(await shown()); i++) {
              await page.mouse.move(x - 12, y - 12)
              await sleep(150)
              await page.mouse.move(x, y)
              await sleep(350)
            }
            if (!(await shown())) throw new Error('nothing was picked under the mouse')
            entry.settled = await stableShot(page, file)
            kept = await shown()
          }
          if (!kept) throw new Error('the hover was lost before the picture settled, four times')
        } else {
          await page.mouse.move(0, 0)
          entry.settled = await stableShot(page, file)
        }
        entry.image = file
        for (const f of c.files ?? []) {
          const made = expand(f)
          if (!existsSync(made)) throw new Error(`the case did not write ${made}`)
        }
        entry.files = (c.files ?? []).map(expand)
        log(`${c.name}: ${entry.settled ? 'ok' : 'did not settle'}`)
      } catch (e) {
        entry.error = String(e?.message ?? e)
        log(`${c.name}: FAILED ${entry.error}`)
        exitCode = 2
      }
    }

    if (baseDir) {
      for (const entry of report) {
        if (entry.error) continue
        const pairs = [[entry.image, join(baseDir, `${entry.name}.png`)]]
        for (const f of entry.files) pairs.push([f, join(baseDir, f.slice(outDir.length + 1))])
        entry.compare = []
        for (const [now, was] of pairs) {
          if (!existsSync(was)) {
            entry.compare.push({ file: now, missing: true })
            if (exitCode === 0) exitCode = 1
            log(`${entry.name}: no baseline for ${now}`)
            continue
          }
          const r = await compare(app, now, was)
          const ratio = r.sizeDiffers ? 1 : r.over / r.pixels
          const same = !r.sizeDiffers && ratio <= maxRatio
          entry.compare.push({ file: now, ...r, ratio, same })
          if (!same && exitCode === 0) exitCode = 1
          log(`${entry.name}: ${same ? 'same' : 'DIFFERS'}  ${r.sizeDiffers ? 'size' : `over=${r.over} (${(ratio * 100).toFixed(4)}%) max=${r.max}`}  ${now}`)
        }
      }
    }
    writeFileSync(join(outDir, 'report.json'), JSON.stringify({ size: opt.size, tolerance, maxRatio, baseline: baseDir, cases: report }, null, 2))
    console.log(`\nreport: ${join(outDir, 'report.json')}`)
  }
} catch (e) {
  console.error('[gfx] FAILED:', e?.message ?? e)
  console.error(`[gfx] app log: ${join(outDir, 'app.log')}`)
  exitCode = 2
} finally {
  if (app) await shutdown(app, page)
  appLog.end()
}
process.exit(exitCode)
