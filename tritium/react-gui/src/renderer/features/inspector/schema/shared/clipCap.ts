/**
 * @file features/inspector/schema/shared/clipCap.ts
 * @description The clip cap rows of the surface renderers (`isosurf`,
 * `dsurface`, `molsurf`), placed in each one's main section.
 *
 * How the renderer paints the cap that closes the surface where the slab
 * front plane cuts it (docs/architecture/slab-surface-cap.md). Whether caps
 * are drawn at all is the scene's switch (View pane, "Cap surfaces"); these
 * rows only say how. The colour is edited in the solid mode only, the grid
 * spacing in the surface mode only. While left at its default, the cap
 * colour reads back as the surface colour, which is what is painted.
 */

import { eq } from '@renderer/features/inspector/schema/predicates'
import type { PropRowDef } from '@renderer/features/inspector/schema/types'

const MODE_LABELS: Record<string, string> = {
  solid: 'Solid color',
  surface: 'Same as surface',
  off: 'Off',
}

/** The clip cap rows: the paint mode, then the colour or the grid spacing. */
export function clipCapRows(): PropRowDef[] {
  return [
    {
      kind: 'mappedEnum',
      key: 'clip_cap_mode',
      label: 'Clip cap',
      labels: MODE_LABELS,
      options: ['solid', 'surface', 'off'],
    },
    { kind: 'color', key: 'clip_cap_color', label: 'Cap color', visibleWhen: eq('clip_cap_mode', 'solid') },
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
