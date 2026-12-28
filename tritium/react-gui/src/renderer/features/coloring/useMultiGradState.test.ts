/**
 * @file features/coloring/useMultiGradState.test.ts
 * @description Which property changes make the multi-gradient editor refetch.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@cuemol/core/src/wrappers/wrapper-loader', () => ({ wrapper_map: {} }))
vi.mock('@cuemol/core/src/BaseWrapper', () => ({ BaseWrapper: class {} }))

import { shouldRefetchMultiGrad } from './useMultiGradState'

describe('shouldRefetchMultiGrad', () => {
    it("refetches on a B-factor coloring's nested gradient event and a new coloring", () => {
        const ev = (propname: string) => ({ obj: { propname } })
        expect(shouldRefetchMultiGrad(ev('coloring.multi_grad'))).toBe(true)
        expect(shouldRefetchMultiGrad(ev('coloring'))).toBe(true)
        expect(shouldRefetchMultiGrad(ev('multi_grad'))).toBe(true)
        expect(shouldRefetchMultiGrad(ev('width'))).toBe(false)
    })
})
