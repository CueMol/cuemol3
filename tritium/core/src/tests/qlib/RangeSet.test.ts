/**
 * RangeSet through the binding. The set arithmetic is tested in C++
 * (src/tests/qlib/test_rangeset.cpp); what stays here is the marshalling
 * and the rules no C++ test asserts.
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

    // Rules that no C++ test asserts; one row per rule.
    it.each<[string, () => string, string]>([
        ['appending a range that spans two elements fuses them',
            () => createRange([1, 10], [20, 30]).append(createRange([8, 22])).toString(), '1:29'],
        ['removing an empty range changes nothing',
            () => createRange([1, 10]).removeInt(5, 5).toString(), '1:9'],
        ['removing a range that only touches two elements changes nothing',
            () => createRange([1, 10], [20, 30]).removeInt(10, 20).toString(), '1:9,20:29'],
        ['negative numbers are read from the string form',
            () => {
                const rs = cm.createObj('RangeSet') as RangeSet;
                rs.fromString('-10:-5,0:5');
                return `${rs.toString()} ${rs.containsInt(-8, -6)}`;
            }, '-10:-5,0:5 true'],
        ['a zero-width query is contained inside an element and not in a gap',
            () => {
                const rs = createRange([1, 10], [20, 30]);
                return `${rs.containsInt(5, 5)} ${rs.containsInt(15, 15)}`;
            }, 'true false'],
    ])('%s', (_rule, run, expected) => {
        expect(run()).toBe(expected);
    });

    it('negating the empty set gives the full range, and negating that gives the empty set', () => {
        const full = (cm.createObj('RangeSet') as RangeSet).negate();

        expect(full.isEmpty()).toBe(false);
        expect(full.negate().isEmpty()).toBe(true);
    });
});
