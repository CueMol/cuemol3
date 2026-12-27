/**
 * Matrix through the binding: only the marshalling. The matrix maths and
 * the element access are tested in C++ (src/tests/qlib/test_matrix4d.cpp,
 * test_lscrmatrix4d.cpp).
 */
import { cm } from '../setup';
import { Vector } from '@/wrappers/Vector';
import { Matrix } from '@/wrappers/Matrix';

const vec = (x: number, y: number, z: number, w: number = 0): Vector => {
    const v = cm.createObj('Vector') as Vector;
    v.set4(x, y, z, w);
    return v;
};

/** Create a matrix from 4 rows of 4 numbers. */
const matrix = (rows: number[][]): Matrix => {
    const m = cm.createObj('Matrix') as Matrix;
    rows.forEach((row, i) => row.forEach((val, j) => m.setAt(i + 1, j + 1, val)));
    return m;
};

/** Read a matrix as 4 rows of 4 numbers. */
const rowsOf = (m: Matrix): number[][] =>
    [1, 2, 3, 4].map((i) => [1, 2, 3, 4].map((j) => m.getAt(i, j)));

const diag = (a: number, b: number, c: number, d: number): number[][] => [
    [a, 0, 0, 0],
    [0, b, 0, 0],
    [0, 0, c, 0],
    [0, 0, 0, d],
];

const COUNTING = [
    [1, 2, 3, 4],
    [5, 6, 7, 8],
    [9, 10, 11, 12],
    [13, 14, 15, 16],
];

describe('Matrix', () => {
    let mat: Matrix;

    beforeEach(() => {
        mat = cm.createObj('Matrix') as Matrix;
    });

    it('reads and writes elements by 1-based integer indices', () => {
        mat.setAt(1, 3, 42.5);
        mat.setAt(3, 1, -99.9);

        expect(mat.getAt(1, 3)).toBe(42.5);
        expect(mat.getAt(3, 1)).toBe(-99.9);
        expect(mat.getAt(1, 1)).toBe(1);
    });

    it('turns an index out of range into a JS error', () => {
        expect(() => mat.getAt(0, 1)).toThrow(/out of range/);
        expect(() => mat.setAt(1, 5, 0)).toThrow(/out of range/);
    });

    it('takes a Matrix argument and returns a new Matrix', () => {
        const a = matrix(diag(2, 3, 4, 5));
        const b = matrix(COUNTING);

        const r = a.mul(b);

        expect(r).toBeInstanceOf(Matrix);
        expect(rowsOf(r)).toEqual([
            [2, 4, 6, 8],
            [15, 18, 21, 24],
            [36, 40, 44, 48],
            [65, 70, 75, 80],
        ]);
        expect(rowsOf(a)).toEqual(diag(2, 3, 4, 5));
    });

    it('returns an object of another class from a method', () => {
        const v = matrix(diag(2, 3, 4, 5)).mulvec(vec(1, 2, 3, 4));

        expect(v).toBeInstanceOf(Vector);
        expect([v.x, v.y, v.z, v.w]).toEqual([2, 6, 12, 20]);
    });
});
