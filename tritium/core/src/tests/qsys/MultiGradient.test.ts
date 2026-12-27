import { cm } from '../setup';
import type { MultiGradient } from '@/wrappers/MultiGradient';

/**
 * The MultiGradient batch JSON API through the addon. The JSON rules
 * (fields, sorting, duplicates, clearing, named colours) are tested in C++
 * (src/tests/qsys/test_multigradient.cpp).
 */
describe('MultiGradient JSON API', () => {
    let sut: MultiGradient;

    beforeEach(() => {
        sut = cm.createObj('MultiGradient') as MultiGradient;
    });

    it('round-trips nodes through setNodesJSON / getNodesJSON', () => {
        sut.setNodesJSON(JSON.stringify([
            { value: 1.5, color: '#0000FF' },
            { value: -0.5, color: '#FF0000' },
        ]));
        expect(sut.size).toBe(2);

        const nodes = JSON.parse(sut.getNodesJSON()) as Array<{
            value: number;
        }>;
        expect(nodes.map((n) => n.value)).toEqual([-0.5, 1.5]);
    });

    it('invalid JSON surfaces as a JS exception', () => {
        expect(() => sut.setNodesJSON('not json')).toThrow();
        expect(sut.size).toBe(0);
    });
});
