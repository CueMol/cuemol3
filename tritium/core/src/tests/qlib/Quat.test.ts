/**
 * Quat through the binding: only the marshalling. The quaternion maths is
 * tested in C++ (src/tests/qlib/test_lquat.cpp, test_lscrquat.cpp).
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
});
