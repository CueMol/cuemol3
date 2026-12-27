/**
 * Quat through the binding. The quaternion maths is tested in C++
 * (src/tests/qlib/test_lquat.cpp); what stays here is the marshalling and
 * the rules no C++ test asserts.
 */
import { Quat } from '@/wrappers/Quat';
import { Matrix } from '@/wrappers/Matrix';
import { cm } from '../setup';

/** Create a Quat with specified x, y, z, a values */
const quat = (x: number, y: number, z: number, a: number): Quat => {
    const q = cm.createObj('Quat') as Quat;
    q.x = x;
    q.y = y;
    q.z = z;
    q.a = a;
    return q;
};

const xyza = (q: Quat): number[] => [q.x, q.y, q.z, q.a];

describe('Quat', () => {
    it('reads back its components exactly as written', () => {
        expect(xyza(quat(10.2, 100.1, 1111.3, 1234.5))).toEqual([10.2, 100.1, 1111.3, 1234.5]);
    });

    it('returns an object of another class from a method', () => {
        const matrix = quat(0, 0, 0, 1).toMatrix();

        expect(matrix).toBeInstanceOf(Matrix);
        expect(matrix.isIdent()).toBe(true);
    });

    // The rest are rules that no C++ test asserts.

    it('mul() is the Hamilton product, and its operand order matters', () => {
        const q1 = quat(1, 2, 3, 4);
        const q2 = quat(1, 1, 1, 1);

        expect(xyza(q1.mul(q2))).toEqual([4, 8, 6, -2]);
        expect(xyza(q2.mul(q1))).toEqual([6, 4, 8, -2]);
    });

    it('always writes four components in its string form', () => {
        expect(quat(0, 0, 0, 0).toString()).toBe('(0,0,0,0)');
        expect(quat(1, 2, 3, 4).toString()).toBe('(1,2,3,4)');
    });

    it('equals() compares all four components', () => {
        expect(quat(1, 2, 3, 4).equals(quat(1, 2, 3, 4))).toBe(true);
        expect(quat(1, 2, 3, 4).equals(quat(1, 2, 3, 5))).toBe(false);
    });

    it('normalizeSelf() normalizes in place and returns nothing', () => {
        const q = quat(1, 2, 3, 4);

        expect(q.normalizeSelf()).toBeUndefined();

        const len = Math.sqrt(30);
        xyza(q).forEach((val, i) => expect(val).toBeCloseTo((i + 1) / len));
    });
});
