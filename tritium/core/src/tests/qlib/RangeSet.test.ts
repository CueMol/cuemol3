/**
 * RangeSet through the binding: only the marshalling. The set arithmetic is
 * tested in C++ (src/tests/qlib/test_rangeset.cpp).
 */
import { cm } from '../setup';
import { RangeSet } from '@/wrappers/RangeSet';

/**
 * Helper: Create a RangeSet from integer ranges
 * @param ranges - Array of [start, end) tuples (half-open intervals)
 * @returns New RangeSet containing specified ranges
 */
const createRange = (...ranges: Array<[number, number]>): RangeSet => {
    let result = cm.createObj('RangeSet') as RangeSet;
    for (const [start, end] of ranges) {
        result = result.appendInt(start, end);
    }
    return result;
};

describe('RangeSet', () => {
    it('round-trips through its string form', () => {
        const original = '1:10,20:30,40:50,100:200';
        const rs = cm.createObj('RangeSet') as RangeSet;
        rs.fromString(original);

        expect(rs.toString()).toBe(original);
    });

    it('takes a RangeSet argument and returns a new RangeSet', () => {
        const rs1 = createRange([1, 10]);
        const rs2 = createRange([5, 15]);

        const result = rs1.append(rs2);

        expect(result).toBeInstanceOf(RangeSet);
        expect(result.toString()).toBe('1:14');
        // the receiver and the argument are left as they were
        expect(rs1.toString()).toBe('1:9');
        expect(rs2.toString()).toBe('5:14');
    });
});
