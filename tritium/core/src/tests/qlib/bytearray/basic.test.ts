/**
 * ByteArray element access through the binding. Typed-array transfer and
 * lifetime are in the neighbouring files; index wrap-around is tested in
 * C++ (src/tests/qlib/test_lbytearray.cpp). The element accessors
 * themselves have no C++ test.
 */
import { cm } from '../../setup';
import type { ByteArray } from '@/wrappers/ByteArray';

const INT_TYPES = [
    { name: 'UINT8', size: 1, values: [0, 255] },
    { name: 'INT8', size: 1, values: [-128, 127] },
    { name: 'UINT16', size: 2, values: [0, 65535] },
    { name: 'INT16', size: 2, values: [-32768, 32767] },
    { name: 'UINT32', size: 4, values: [0, 2147483647] },
    { name: 'INT32', size: 4, values: [-2147483648, 2147483647] },
] as const;

const FLOAT_TYPES = [
    { name: 'FLOAT32', size: 4 },
    { name: 'FLOAT64', size: 8 },
] as const;

describe('ByteArray', () => {
    let ba: ByteArray;

    beforeEach(() => {
        ba = cm.createObj('ByteArray') as ByteArray;
    });

    const typeOf = (name: string): number => (ba as any)[name];

    it('exposes a distinct constant for each element type', () => {
        const types = [...INT_TYPES, ...FLOAT_TYPES].map(({ name }) => typeOf(name));

        types.forEach((t) => expect(Number.isInteger(t)).toBe(true));
        expect(new Set(types).size).toBe(types.length);
    });

    it.each([...INT_TYPES, ...FLOAT_TYPES])(
        'init($name, n) allocates n elements of $size bytes', ({ name, size }) => {
            ba.init(typeOf(name), 10);

            expect(ba.length).toBe(10 * size);
        });

    it('reads and writes single bytes', () => {
        ba.init(ba.UINT8, 10);
        ba.setValue(0, 0);
        ba.setValue(5, 255);

        expect(ba.getValue(0)).toBe(0);
        expect(ba.getValue(5)).toBe(255);
    });

    it.each(INT_TYPES)('reads and writes $name elements over their whole range', ({ name, values }) => {
        ba.init(typeOf(name), 10);
        ba.setAt(0, values[0]);
        ba.setAt(9, values[1]);

        expect(ba.getAt(0)).toBe(values[0]);
        expect(ba.getAt(9)).toBe(values[1]);
    });

    it.each(FLOAT_TYPES)('reads and writes $name elements', ({ name }) => {
        ba.init(typeOf(name), 10);
        ba.setAtF(0, 3.14);
        ba.setAtF(9, -2.718);

        expect(ba.getAtF(0)).toBeCloseTo(3.14, 5);
        expect(ba.getAtF(9)).toBeCloseTo(-2.718, 5);
    });

    // One row per accessor; -1 and the element count are the two ends.
    it.each<[string, string, (b: ByteArray, i: number) => unknown]>([
        ['getValue', 'UINT8', (b, i) => b.getValue(i)],
        ['setValue', 'UINT8', (b, i) => b.setValue(i, 42)],
        ['getAt', 'INT32', (b, i) => b.getAt(i)],
        ['setAt', 'INT32', (b, i) => b.setAt(i, 42)],
        ['getAtF', 'FLOAT32', (b, i) => b.getAtF(i)],
        ['setAtF', 'FLOAT32', (b, i) => b.setAtF(i, 3.14)],
    ])('%s throws for an index outside the array', (_name, type, access) => {
        ba.init(typeOf(type), 10);

        expect(() => access(ba, -1)).toThrow();
        expect(() => access(ba, 10)).toThrow();
        expect(() => access(ba, 9)).not.toThrow();
    });

    it('the integer accessors refuse a float array, and the float accessors an integer array', () => {
        ba.init(ba.FLOAT32, 10);
        expect(() => ba.getAt(0)).toThrow();
        expect(() => ba.setAt(0, 42)).toThrow();

        ba.init(ba.INT32, 10);
        expect(() => ba.getAtF(0)).toThrow();
        expect(() => ba.setAtF(0, 3.14)).toThrow();
    });
});
