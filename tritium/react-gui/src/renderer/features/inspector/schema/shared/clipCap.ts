/**
 * @file features/inspector/schema/shared/clipCap.ts
 * @description The clip cap rows of the renderers that cap their cut at the
 * slab front plane: the surface renderers (`isosurf`, `dsurface`, `molsurf`)
 * and the sphere / stick renderers (`cpk`, `ballstick`, `tracestick`), placed
 * in each one's main section.
 *
 * How the renderer paints the cap that closes the surface where the slab
 * front plane cuts it (docs/architecture/slab-surface-cap.md). Whether caps
 * are drawn at all is the scene's switch (View pane, "Slab caps"); these
 * rows only say how. The colour is edited in the solid mode only, the grid
 * spacing in the surface mode only. While left at its default, a surface's
 * cap colour reads back as the surface colour, which is what is painted.
 * The sphere / stick renderers paint the atom colours in the `surface` mode
 * and have no grid.
 */

import { eq } from '@renderer/features/inspector/schema/predicates'
import type { PropRowDef } from '@renderer/features/inspector/schema/types'

/** How the `surface` mode is named for each kind of renderer. */
export type ClipCapKind = 'surface' | 'atom'

const SURFACE_LABELS: Record<ClipCapKind, string> = {
  surface: 'Same as surface',
  atom: 'Atom colors',
}

/**
 * The clip cap rows: the paint mode, then the colour, and for a surface the
 * grid spacing. The sphere / stick renderers list `surface` (atom colours,
 * their default) first.
 */
export function clipCapRows(kind: ClipCapKind = 'surface'): PropRowDef[] {
  const modeRow: PropRowDef = {
    kind: 'mappedEnum',
    key: 'clip_cap_mode',
    label: 'Clip cap',
    labels: { solid: 'Solid color', surface: SURFACE_LABELS[kind], off: 'Off' },
    options: kind === 'atom' ? ['surface', 'solid', 'off'] : ['solid', 'surface', 'off'],
  }
  const colorRow: PropRowDef = {
    kind: 'color',
    key: 'clip_cap_color',
    label: 'Cap color',
    visibleWhen: eq('clip_cap_mode', 'solid'),
  }
  if (kind === 'atom') return [modeRow, colorRow]
  return [
    modeRow,
    colorRow,
    {
      kind: 'numInput',
      key: 'clip_cap_grid',
      label: 'Cap grid',
      // The setter refuses less than 0.1 A.
      min: 0.1,
      max: 10,
      step: 0.1,
      unit: 'Å',
      visibleWhen: eq('clip_cap_mode', 'surface'),
    },
  ]
}
