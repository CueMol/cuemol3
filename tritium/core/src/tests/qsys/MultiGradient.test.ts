import { cm } from '../setup';
import type { MultiGradient } from '@/wrappers/MultiGradient';

/**
 * The MultiGradient batch JSON API through the addon. The JSON rules
 * (sorting, duplicates, clearing, named colours) are tested in C++
 * (src/tests/qsys/test_multigradient.cpp).
 */
describe('MultiGradient JSON API', () => {
    let sut: MultiGradient;

    beforeEach(() => {
        sut = cm.createObj('MultiGradient') as MultiGradient;
    });

    // The r/g/b fields of the output are read by the gradient editor and
    // are not asserted by any C++ test.
    it('round-trips nodes through setNodesJSON / getNodesJSON', () => {
        sut.setNodesJSON(JSON.stringify([
            { value: 1.5, color: '#0000FF' },
            { value: -0.5, color: '#FF0000' },
        ]));
        expect(sut.size).toBe(2);

        const nodes = JSON.parse(sut.getNodesJSON()) as Array<{
            value: number; color: string; r: number; g: number; b: number;
        }>;
        // sorted ascending by value
        expect(nodes.map((n) => n.value)).toEqual([-0.5, 1.5]);
        expect(nodes[0].r).toBe(255);
        expect(nodes[0].g).toBe(0);
        expect(nodes[1].b).toBe(255);
    });

    it('invalid JSON surfaces as a JS exception', () => {
        expect(() => sut.setNodesJSON('not json')).toThrow();
        expect(sut.size).toBe(0);
    });
});
