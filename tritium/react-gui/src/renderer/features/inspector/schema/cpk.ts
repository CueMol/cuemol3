/**
 * @file features/inspector/schema/cpk.ts
 * @description The `cpk` renderer page.
 *
 * UXP's `cpk-propdlg`: an "Atom radii" groupbox over the shared per-element
 * radii, and a loose sphere-subdivision row that sat outside it. The two stay
 * separate accordions so the grouping survives.
 */

import type { SchemaSectionDef } from './types'
import { scalarCoversAll, scalarHasRest, scalarSchemeRows } from '@renderer/features/inspector/schema/shared/scalarScheme'
import { vdwRadiiRows } from '@renderer/features/inspector/schema/shared/vdwRadii'

export const CPK_SECTIONS: SchemaSectionDef[] = [
  {
    key: 'cpk-radii',
    title: 'Atom radii',
    defaultExpanded: true,
    // Spheres are cheap to redraw, so the radius previews while dragging.
    rows: [
      ...scalarSchemeRows({
        prop: 'vdwr_scheme',
        quantity: 'radius',
        defaultLabel: 'Element',
        elementByDefault: true,
      }),
      // The atoms without a value of the scheme keep the radius of their
      // element; under a scheme that covers every atom the rows do nothing.
      {
        kind: 'group',
        foldTitle: 'Other atoms',
        visibleWhen: scalarHasRest('vdwr_scheme'),
        rows: vdwRadiiRows({ realtime: true }),
      },
      {
        kind: 'group',
        visibleWhen: (ctx) => !scalarCoversAll('vdwr_scheme')(ctx) && !scalarHasRest('vdwr_scheme')(ctx),
        rows: vdwRadiiRows({ realtime: true }),
      },
    ],
  },
  {
    key: 'cpk-detail',
    title: 'Detail',
    defaultExpanded: true,
    rows: [
      { kind: 'numEnum', keys: ['detail'], label: 'Detail', min: 2 },
    ],
  },
]
