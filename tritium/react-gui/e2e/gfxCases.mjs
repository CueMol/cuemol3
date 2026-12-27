/**
 * @file e2e/gfxCases.mjs
 * @description The scenes `gfxShots.mjs` draws. Each one is there for a
 * drawing path, not for a feature: one case per path through the GPU
 * primitives, the frame passes and the read-back, so a change to the drawing
 * code that alters a picture shows up in at least one of them.
 *
 * `steps` are console submissions (native dialect; `[dialect, text]` for
 * another), run in a scene of the case's own. `$DATA` is tests/test_data and
 * `$OUT` the output directory. `hover` points the mouse at a place of the view
 * (fractions of its width and height). `files` are files a step writes, which
 * are compared as pictures too. `before(outDir)` runs first, to write an input.
 */

import { writeFileSync } from 'node:fs'

/**
 * Write a CCP4 map (mode 2, a 24^3 grid, 1 A a voxel, with three peaks of
 * different heights). The repository has no density map outside Git LFS.
 */
function writeMap(path) {
  const n = 24
  const peaks = [[8, 8, 8, 1.0, 9], [15, 13, 10, 0.8, 14], [10, 16, 16, 0.6, 6]]
  const buf = Buffer.alloc(1024 + n * n * n * 4)
  const int = (word, v) => buf.writeInt32LE(v, (word - 1) * 4)
  const real = (word, v) => buf.writeFloatLE(v, (word - 1) * 4)
  let sum = 0
  let sq = 0
  let max = 0
  for (let z = 0; z < n; z++) {
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        let v = 0
        for (const [px, py, pz, h, w] of peaks) v += h * Math.exp(-((x - px) ** 2 + (y - py) ** 2 + (z - pz) ** 2) / w)
        buf.writeFloatLE(v, 1024 + ((z * n + y) * n + x) * 4)
        sum += v
        sq += v * v
        max = Math.max(max, v)
      }
    }
  }
  const mean = sum / n ** 3
  ;[n, n, n, 2, 0, 0, 0, n, n, n].forEach((v, i) => int(i + 1, v))
  ;[n, n, n, 90, 90, 90].forEach((v, i) => real(11 + i, v))
  ;[1, 2, 3].forEach((v, i) => int(17 + i, v))
  real(20, 0)
  real(21, max)
  real(22, mean)
  int(23, 1)
  buf.write('MAP ', 52 * 4, 'ascii')
  buf.writeUInt8(0x44, 53 * 4)
  buf.writeUInt8(0x41, 53 * 4 + 1)
  real(55, Math.sqrt(sq / n ** 3 - mean * mean))
  writeFileSync(path, buf)
}

/** A molecule with no renderer of its own, turned off the axis. */
const MOL = 'load $DATA/1CRN.pdb; delete_node 1CRN/defaultpym_1; turn y, 30; turn x, 20'

/** SPIKE: what the WebGPU spike peer can draw (run with CUEMOL_GFX=webgpu, or without it to compare). */
const PLAIN = 'set aoEnabled, false; set aa_method, none; set aaJitterLevel, 0'

export const CASES = [
  { name: 'spike_trig', what: 'SPIKE: lit triangles straight to the canvas', steps: [MOL, PLAIN, 'create_renderer 1CRN, cartoon, r1'] },
  { name: 'spike_impostor', what: 'SPIKE: sphere impostors (fragment depth) among triangles, and lines', steps: [MOL, PLAIN, 'create_renderer 1CRN, cartoon, r1; create_renderer 1CRN, cpk, r2; set 1CRN/r2.sel, resi 1:12; create_renderer 1CRN, simple, r3'] },
  { name: 'spike_fxaa', what: 'SPIKE: the scene into a target, then two fullscreen passes that read textures', steps: [MOL, 'set aoEnabled, false; set aa_method, fxaa; set aaJitterLevel, 0', 'create_renderer 1CRN, cartoon, r1; create_renderer 1CRN, cpk, r2; set 1CRN/r2.sel, resi 1:12'] },
  {
    name: 'lines',
    what: 'line primitives over the coordinate texture; no AO, no AA (the frame without the pass chain)',
    steps: [MOL, 'set aoEnabled, false; set aa_method, none', 'create_renderer 1CRN, simple, r1; create_renderer 1CRN, trace, r2'],
  },
  {
    name: 'impostors',
    what: 'sphere and cylinder impostors (fragment depth), Fast GI, FXAA: the default frame',
    steps: [MOL, 'create_renderer 1CRN, ballstick, r1; create_renderer 1CRN, cpk, r2; set 1CRN/r2.sel, resn TYR'],
  },
  {
    name: 'cartoon_edges',
    what: 'triangle meshes with the edge pass, GTAO, SMAA',
    steps: [
      MOL,
      'set aoMethod, gtao; set aa_method, smaa',
      'create_renderer 1CRN, cartoon, r1; set 1CRN/r1.egtype, edges',
      'create_renderer 1CRN, tube, r2; set 1CRN/r2.sel, resi 1:12; set 1CRN/r2.egtype, silhouette',
    ],
  },
  {
    name: 'surfaces',
    what: 'the display-list mesh (molsurf) and the direct surface, on a white background',
    steps: [
      MOL,
      'set_bgcolor white',
      'create_renderer 1CRN, dsurface, r1; set 1CRN/r1.sel, resi 1:20',
      'create_surface 1CRN, resi 25:46, sf',
    ],
  },
  {
    name: 'map',
    what: 'isosurface and contour lines of a map',
    before: (out) => writeMap(`${out}/blobs.ccp4`),
    steps: ['load $OUT/blobs.ccp4, name=map', 'create_renderer map, isosurf, r1; create_renderer map, contour, r2', 'turn y, 30; turn x, 20'],
  },
  {
    name: 'veils',
    what: 'half transparent renderers composited as veils over an opaque one',
    steps: [
      MOL,
      'create_renderer 1CRN, cartoon, r1',
      'create_renderer 1CRN, cpk, r2; set 1CRN/r2.alpha, 0.4',
      'create_renderer 1CRN, dsurface, r3; set 1CRN/r3.sel, resi 1:15; set 1CRN/r3.alpha, 0.6',
    ],
  },
  {
    name: 'slab_caps',
    what: 'the stencil caps where the slab cuts spheres, a tube and a surface',
    steps: [
      MOL,
      'create_renderer 1CRN, cpk, r1; set 1CRN/r1.sel, resi 1:15',
      'create_renderer 1CRN, tube, r2; set 1CRN/r2.sel, resi 16:30',
      'create_renderer 1CRN, dsurface, r3; set 1CRN/r3.sel, resi 31:46',
      'set clip_cap, true; slab 8',
    ],
  },
  {
    name: 'labels_selection',
    what: 'text labels (pixel primitives) and the selection highlight',
    steps: [
      MOL,
      'create_renderer 1CRN, ballstick, r1',
      'select 1CRN, resi 1:10',
      'set_atom_labels 1CRN, name CA and resi 1:8, "{resn}{resi}"',
    ],
  },
  {
    name: 'hover',
    what: 'the pick buffer read-back and the hover highlight drawn from it',
    steps: [MOL, 'create_renderer 1CRN, cpk, r1'],
    hover: [0.5, 0.5],
  },
  {
    name: 'export',
    what: 'the off-screen view and its read-back into a PNG file',
    steps: [MOL, 'create_renderer 1CRN, cartoon, r1; create_renderer 1CRN, ballstick, r2', 'export_image $OUT/export_file.png, 640, 480'],
    files: ['$OUT/export_file.png'],
  },
]

/**
 * The scene `--timing` turns with the mouse while the frame pipeline reports
 * what each pass costs. It is made of many small renderers (a ball-and-stick
 * and a line renderer for every two residues, on top of the usual ones), so a
 * frame is a few hundred draws: what a change to the drawing interface moves
 * is the cost of a draw, not of building geometry. The molecule is small on
 * purpose; this says nothing about large structures.
 */
const perPair = []
for (let i = 1; i <= 45; i += 2) {
  perPair.push(
    `create_renderer 1CRN, ballstick, b${i}; set 1CRN/b${i}.sel, resi ${i}:${i + 1}; ` +
      `create_renderer 1CRN, simple, s${i}; set 1CRN/s${i}.sel, resi ${i}:${i + 1}`,
  )
}
export const TIMING_STEPS = [
  MOL,
  ...perPair,
  'create_renderer 1CRN, cartoon, r3; set 1CRN/r3.egtype, edges',
  'create_renderer 1CRN, dsurface, r4; set 1CRN/r4.sel, resi 30:46; set 1CRN/r4.alpha, 0.5',
  'set_atom_labels 1CRN, name CA and resi 1:20, "{resn}{resi}"',
  'set renderTiming, true',
]

/**
 * SPIKE: the timing scene with only what the WebGPU spike peer draws (spheres,
 * lines, a cartoon; FXAA, no AO), so both backends do the same work.
 */
const plainPair = []
for (let i = 1; i <= 45; i += 2) {
  plainPair.push(
    `create_renderer 1CRN, cpk, b${i}; set 1CRN/b${i}.sel, resi ${i}:${i + 1}; ` +
      `create_renderer 1CRN, simple, s${i}; set 1CRN/s${i}.sel, resi ${i}:${i + 1}`,
  )
}
export const TIMING_STEPS_PLAIN = [
  MOL,
  'set aoEnabled, false; set aaJitterLevel, 0',
  ...plainPair,
  'create_renderer 1CRN, cartoon, r3',
  'set renderTiming, true',
]
