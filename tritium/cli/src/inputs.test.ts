/**
 * @file inputs.test.ts
 * @description The runs a command line's files become, and how they are sent.
 */

import { describe, expect, it } from 'vitest'
import { UsageError } from './args'
import { appDialects } from './dialects'
import { buildSubmissions } from './inputs'

const fsys = { isFile: () => true, readText: () => 'color red' }

// What a protocol-3 app says about its dialects (`/console/info`).
const app = appDialects({
  version: '',
  build: '',
  protocol: 3,
  dialects: [
    { id: 'native', label: 'CueMol', prompt: 'CueMol>', scripts: [{ ext: '.qax', submit: 'path' }], cliColor: 'cyan' },
    { id: 'pymol', label: 'PyMOL', prompt: 'PyM>', scripts: [{ ext: '.pml', submit: 'text' }], cliColor: 'magenta' },
  ],
})

describe('buildSubmissions', () => {
  it('opens a scene alone, then loads the data and runs -c together in it', () => {
    const subs = buildSubmissions(['a.pdb', 'x.qsc', 'b (1).pdb'], 'show cartoon', 'native', '/w', fsys, app)
    expect(subs).toEqual([
      { text: 'load "/w/x.qsc"', dialect: 'native' },
      // One line each: the bracket in a path cannot swallow the next command.
      { text: 'load "/w/a.pdb"\nload "/w/b (1).pdb"\nshow cartoon', dialect: 'native' },
    ])
    // Which of two scenes the rest would go into is unclear.
    expect(buildSubmissions(['x.qsc', 'y.qsc', 'a.pdb'], null, 'native', '/w', fsys, app)).toBeInstanceOf(UsageError)
    // A script runs alone, in its own dialect.
    expect(buildSubmissions(['s.pml'], null, 'native', '/w', fsys, app)).toEqual([{ text: 'color red', dialect: 'pymol' }])
    expect(buildSubmissions(['s.pml', 'a.pdb'], null, 'native', '/w', fsys, app)).toBeInstanceOf(UsageError)
  })

  // Headless there is no later invocation to find the scene in, so one scene
  // may precede the script; against the app the rule above stands.
  it('headless, opens one scene and then runs the script in it', () => {
    expect(buildSubmissions(['s.pml', 'x.qsc'], null, 'native', '/w', fsys, app, true)).toEqual([
      { text: 'load "/w/x.qsc"', dialect: 'native' },
      { text: 'color red', dialect: 'pymol' },
    ])
    expect(buildSubmissions(['s.pml', 'x.qsc'], null, 'native', '/w', fsys, app)).toBeInstanceOf(UsageError)
    expect(buildSubmissions(['s.pml', 'x.qsc', 'a.pdb'], null, 'native', '/w', fsys, app, true)).toBeInstanceOf(UsageError)
  })

  it("sends a dialect's script as its text or by its path, as the app's dialect list says", () => {
    // `path`: the app reads the file (a qax runs one undo step per action).
    expect(buildSubmissions(['s.qax'], null, 'pymol', '/w', fsys, app)).toEqual([{ scriptPath: '/w/s.qax', dialect: 'native' }])
    // An app from before scriptPath (no dialect list) is sent native `run`.
    expect(buildSubmissions(['s.qax'], null, 'native', '/w', fsys, appDialects(null))).toEqual([
      { text: 'run "/w/s.qax"', dialect: 'native' },
    ])
    // An extension no dialect claims is data to load.
    expect(buildSubmissions(['s.cxc'], null, 'native', '/w', fsys, app)).toEqual([{ text: 'load "/w/s.cxc"', dialect: 'native' }])
  })
})
