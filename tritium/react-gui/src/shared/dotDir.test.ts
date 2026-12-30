/**
 * @file shared/dotDir.test.ts
 * @description What CueMol reads from the dot directory at startup, and in
 * which order: the scripts run in a fixed order whatever the folder lists,
 * and the style files go by file name (a later one wins over an earlier one).
 */

import { afterEach, describe, expect, it } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { listDotStyleFiles, listDotTopparFiles, listStartupScripts } from './dotDir'

// Temp dirs a test makes, removed after it.
const tmpDirs: string[] = []
function makeTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tmpDirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('dotDir', () => {
  it('lists the startup scripts there are in running order, and the style files by name', () => {
    const dir = makeTmpDir('cuemol-home-')
    for (const n of ['startup.cxc', 'startup.txt', 'startup.pml', 'other.txt']) fs.writeFileSync(path.join(dir, n), '')
    expect(listStartupScripts(dir).map((p) => path.basename(p))).toEqual(['startup.txt', 'startup.pml', 'startup.cxc'])

    expect(listDotStyleFiles(dir)).toEqual([])
    fs.mkdirSync(path.join(dir, 'styles'))
    for (const n of ['b.xml', 'a.XML', 'notes.txt']) fs.writeFileSync(path.join(dir, 'styles', n), '')
    expect(listDotStyleFiles(dir).map((p) => path.basename(p))).toEqual(['a.XML', 'b.xml'])

    // toppar/ is its own folder, listed the same way (the later file wins when read in this order)
    expect(listDotTopparFiles(dir)).toEqual([])
    fs.mkdirSync(path.join(dir, 'toppar'))
    for (const n of ['20_b.xml', '10_a.xml', 'notes.txt']) fs.writeFileSync(path.join(dir, 'toppar', n), '')
    expect(listDotTopparFiles(dir).map((p) => path.basename(p))).toEqual(['10_a.xml', '20_b.xml'])
  })
})
