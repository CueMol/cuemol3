/**
 * Contract test for collapseSeparators (shared/menuNodes.ts).
 *
 * Menu templates wrap optional groups in separators; when a group is dropped
 * (e.g. an absent paste item), two adjacent separators remain and would
 * render as a double rule. Both render paths (React MenuPanel and the native
 * toElectronTemplate) run the nodes through collapseSeparators, so this pins
 * the normalization they share.
 */
import { describe, it, expect } from 'vitest'
import { collapseSeparators, isSeparatorNode } from '@shared/menuNodes'
import type { MenuNode } from '@shared/menuNodes'

const sep: MenuNode<string> = { type: 'separator' }
const item = (label: string): MenuNode<string> => ({ label, action: label })

const labels = (nodes: MenuNode<string>[]) =>
  nodes.map((n) => (isSeparatorNode(n) ? '---' : n.label))

describe('collapseSeparators', () => {
  it('collapses a run of separators to one and drops leading and trailing ones', () => {
    // A dropped optional group (an absent paste item) leaves its two rules
    // side by side: proof, sep, (empty paste), sep, property -> single rule.
    const out = collapseSeparators([sep, item('proof'), sep, sep, sep, item('property'), sep])
    expect(labels(out)).toEqual(['proof', '---', 'property'])
  })

  it('leaves a well-formed list unchanged, and nothing of a separators-only one', () => {
    expect(labels(collapseSeparators([item('a'), sep, item('b')]))).toEqual(['a', '---', 'b'])
    expect(collapseSeparators([sep, sep])).toEqual([])
  })
})
