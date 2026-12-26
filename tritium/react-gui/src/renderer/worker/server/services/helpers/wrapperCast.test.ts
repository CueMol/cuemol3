/**
 * @file worker/server/services/helpers/wrapperCast.test.ts
 * @description What a cast helper does with a wrapper of another class.
 */
import { describe, expect, it, vi } from 'vitest'
import { asMolCoord, asMolRenderer } from './wrapperCast'

const wrapper = (className: string) => ({ getClassName: () => className })

describe('wrapperCast', () => {
  it('passes a subclass and a value that reports no class', () => {
    const traj = wrapper('Trajectory')
    expect(asMolCoord(traj)).toBe(traj)
    const plain = { name: 'm' }
    expect(asMolCoord(plain)).toBe(plain)
  })

  it('refuses a wrapper of another class', () => {
    expect(() => asMolCoord(wrapper('DensityMap'))).toThrow('a DensityMap was read as a MolCoord')
  })

  it('only reports one read as a molecular renderer', () => {
    // A surface renderer has `sel` and `coloring` without being a MolRenderer.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const surf = wrapper('MolSurfRenderer')
    expect(asMolRenderer(surf)).toBe(surf)
    expect(warn).toHaveBeenCalledWith('wrapperCast: a MolSurfRenderer was read as a MolRenderer')
    warn.mockRestore()
  })
})
