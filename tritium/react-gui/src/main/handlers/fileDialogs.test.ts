/**
 * @file main/handlers/fileDialogs.test.ts
 * @description Pins what the native file-dialog handlers own.
 *
 * The save / open handlers share `saveDialog` / `openDialog` helpers and
 * differ only by a constant title and filter pair, so the helpers are pinned
 * once each: the window and options that reach the Electron dialog, and the
 * result normalization (save returns `filePath: ''` when the native result
 * has no path, open treats an empty selection as canceled). One table holds
 * the title and filter of each handler, so a copy-paste slip between them
 * (the style dialog offering the camera filter) fails. The object save
 * handler recovers the chosen writer from the path, which is pinned below.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import path from 'path'

// Native dialog spies. fileDialogs.ts imports `dialog` from electron at module
// load; the per-call return value is set inside each test.
const showSaveDialog = vi.fn()
const showOpenDialog = vi.fn()
vi.mock('electron', () => ({
  dialog: {
    showSaveDialog: (...args: unknown[]) => showSaveDialog(...args),
    showOpenDialog: (...args: unknown[]) => showOpenDialog(...args),
  },
}))

// withMenuBlocked wraps each dialog call; run the op transparently so the
// dialog spy is reached and the menu side-effect is irrelevant under test.
vi.mock('@main/menu', () => ({
  withMenuBlocked: (_reason: string, op: () => unknown) => op(),
}))

// fileDialogs lives in src/main (tsconfig.node project). A string-variable
// dynamic import keeps tsc's cross-project check (TS6307) off this file while
// Vitest still resolves it at runtime -- same trick as quitState.test.ts.
const fileDialogsEntry = '@main/handlers/fileDialogs'

type FileFilter = { name: string; extensions: string[] }
interface FileDialogsModule {
  handleSaveSceneDialog(win: object, defaultName: string): Promise<{ canceled: boolean; filePath: string }>
  handleStyleSaveDialog(win: object, defaultName: string): Promise<{ canceled: boolean; filePath: string }>
  handleCameraSaveDialog(win: object, defaultName: string): Promise<{ canceled: boolean; filePath: string }>
  handleSceneExportDialog(
    win: object,
    payload: { defaultName: string; filters: FileFilter[] },
  ): Promise<{ canceled: boolean; filePath: string }>
  handleStyleOpenDialog(win: object): Promise<{ canceled: boolean; filePath: string }>
  handleCameraOpenDialog(win: object): Promise<{ canceled: boolean; filePath: string }>
  handleObjectSaveDialog(
    win: object,
    payload: {
      defaultDir: string
      defaultName: string
      filters: FileFilter[]
      defaultFilterIndex?: number
    },
  ): Promise<{ canceled: boolean; filePath: string; filterIndex: number }>
}

let mod: FileDialogsModule
const win = {}

beforeEach(async () => {
  showSaveDialog.mockReset()
  showOpenDialog.mockReset()
  mod = (await import(fileDialogsEntry)) as unknown as FileDialogsModule
})

describe('fileDialogs titles and filters', () => {
  it('each handler shows its own title and file type', async () => {
    showSaveDialog.mockResolvedValue({ canceled: true, filePath: '' })
    showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] })
    const cases: Array<[() => Promise<unknown>, typeof showSaveDialog, string, FileFilter]> = [
      [() => mod.handleSaveSceneDialog(win, 'scene.qsc'), showSaveDialog, 'Save Scene As', { name: 'CueMol Scene', extensions: ['qsc'] }],
      [() => mod.handleStyleSaveDialog(win, 'style.xml'), showSaveDialog, 'Save Style As', { name: 'Style file', extensions: ['xml'] }],
      [() => mod.handleCameraSaveDialog(win, 'cam.xml'), showSaveDialog, 'Save Camera As', { name: 'Camera file', extensions: ['xml'] }],
      [() => mod.handleStyleOpenDialog(win), showOpenDialog, 'Open Style File', { name: 'Style file', extensions: ['xml'] }],
      [() => mod.handleCameraOpenDialog(win), showOpenDialog, 'Open Camera File', { name: 'Camera file', extensions: ['xml'] }],
    ]
    for (const [run, spy, title, filter] of cases) {
      spy.mockClear()
      await run()
      const opts = spy.mock.calls[0][1]
      expect(opts.title).toBe(title)
      expect(opts.filters).toEqual([filter, { name: 'All Files', extensions: ['*'] }])
    }
  })
})

describe('fileDialogs save-family handlers', () => {
  it('shows the save dialog on the given window with the default name and an All Files row appended', async () => {
    // handleSceneExportDialog is the one whose filters come from the caller;
    // the others pass a constant title and filter pair through the same helper.
    showSaveDialog.mockResolvedValue({ canceled: false, filePath: '/tmp/out' })
    const res = await mod.handleSceneExportDialog(win, {
      defaultName: 'img.png',
      filters: [{ name: 'PNG image', extensions: ['png'] }],
    })
    expect(res).toEqual({ canceled: false, filePath: '/tmp/out' })
    expect(showSaveDialog).toHaveBeenCalledTimes(1)
    const [passedWin, opts] = showSaveDialog.mock.calls[0]
    expect(passedWin).toBe(win)
    expect(opts.title).toBe('Export Scene As')
    expect(opts.defaultPath).toBe('img.png')
    expect(opts.filters).toEqual([
      { name: 'PNG image', extensions: ['png'] },
      { name: 'All Files', extensions: ['*'] },
    ])
    // A save dialog sets no open-only `properties`.
    expect(opts.properties).toBeUndefined()
  })

  it('normalizes a missing filePath to an empty string', async () => {
    showSaveDialog.mockResolvedValue({ canceled: true, filePath: undefined })
    const res = await mod.handleSaveSceneDialog(win, 'scene.qsc')
    expect(res).toEqual({ canceled: true, filePath: '' })
  })
})

describe('fileDialogs open-family handlers', () => {
  it('asks for one file on the given window and returns the first selected path', async () => {
    showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/tmp/a', '/tmp/b'] })
    const res = await mod.handleStyleOpenDialog(win)
    expect(res).toEqual({ canceled: false, filePath: '/tmp/a' })
    expect(showOpenDialog).toHaveBeenCalledTimes(1)
    const [passedWin, opts] = showOpenDialog.mock.calls[0]
    expect(passedWin).toBe(win)
    expect(opts.properties).toEqual(['openFile'])
  })

  it('treats an empty selection as canceled', async () => {
    showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [] })
    const res = await mod.handleCameraOpenDialog(win)
    expect(res).toEqual({ canceled: true, filePath: '' })
  })
})

// --- handleObjectSaveDialog ---
//
// Electron's showSaveDialog return value has no filterIndex field, so the
// handler recovers the writer choice from the extension of the chosen path.
// That recovery loop is the only place the object-save flow decides which
// writer runs, hence these assertions.
describe('handleObjectSaveDialog', () => {
  const objectFilters: FileFilter[] = [
    { name: 'XYZ file', extensions: ['xyz'] },
    { name: 'PDB file', extensions: ['pdb', 'ent'] },
  ]
  const payload = {
    defaultDir: '/data',
    defaultName: 'mol1.xyz',
    filters: objectFilters,
    defaultFilterIndex: 0,
  }

  it('passes the writer filters plus an All Files row and a joined defaultPath', async () => {
    showSaveDialog.mockResolvedValue({ canceled: false, filePath: '/data/mol1.xyz' })
    await mod.handleObjectSaveDialog(win, payload)
    const [passedWin, opts] = showSaveDialog.mock.calls[0]
    expect(passedWin).toBe(win)
    expect(opts.title).toBe('Save Object As')
    expect(opts.defaultPath).toBe(path.join('/data', 'mol1.xyz'))
    expect(opts.filters).toEqual([
      ...objectFilters,
      { name: 'All Files', extensions: ['*'] },
    ])
  })

  it('recovers the filter index from the chosen extension', async () => {
    // Secondary extension of a multi-extension row must match too.
    for (const [filePath, expected] of [
      ['/data/mol1.xyz', 0],
      ['/data/mol1.pdb', 1],
      ['/data/mol1.ent', 1],
    ] as const) {
      showSaveDialog.mockResolvedValue({ canceled: false, filePath })
      const res = await mod.handleObjectSaveDialog(win, payload)
      expect(res).toEqual({ canceled: false, filePath, filterIndex: expected })
    }
  })

  it('falls back to defaultFilterIndex for an unmatched extension', async () => {
    showSaveDialog.mockResolvedValue({ canceled: false, filePath: '/data/mol1.dat' })
    const res = await mod.handleObjectSaveDialog(win, { ...payload, defaultFilterIndex: 1 })
    expect(res.filterIndex).toBe(1)
  })

  it('reports cancellation with no filter index', async () => {
    showSaveDialog.mockResolvedValue({ canceled: true, filePath: undefined })
    const res = await mod.handleObjectSaveDialog(win, payload)
    expect(res).toEqual({ canceled: true, filePath: '', filterIndex: -1 })
  })
})
