/**
 * @file features/inspector/schema/shared/linkMode.ts
 * @description The `linkmode` row of the main-chain renderers.
 *
 * MainChainRenderer decides where a segment breaks by this mode: `cn` is the
 * inter-residue link made by the topology (the C-N distance), `ca` looks at
 * the backbone bonds through the CA atoms (CA-only models: residue numbers).
 * `ca` applies to the protein main chain only, so the nucl page has no row.
 */

import type { PropRowDef } from '@renderer/features/inspector/schema/types'

export const linkModeRow: PropRowDef = {
  kind: 'mappedEnum',
  key: 'linkmode',
  label: 'Link mode',
  labels: { cn: 'C-N link', ca: 'CA link' },
  options: ['cn', 'ca'],
}
