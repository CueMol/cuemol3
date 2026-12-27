/**
 * Matrix through the binding. The matrix maths (product order, inverse,
 * rotation, eigenvalues, index range) is tested in C++
 * (src/tests/qlib/test_matrix4d.cpp, test_lscrmatrix4d.cpp); what stays here
 * is the marshalling and the rules no C++ test asserts.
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

    // The rest are rules that no C++ test asserts.

    it('setRow / setCol / row / col use 1-based indices and touch only that line', () => {
        mat = matrix(COUNTING);

        const r2 = mat.row(2);
        const c3 = mat.col(3);
        expect([r2.x, r2.y, r2.z, r2.w]).toEqual([5, 6, 7, 8]);
        expect([c3.x, c3.y, c3.z, c3.w]).toEqual([3, 7, 11, 15]);

        mat.setRow(4, vec(-1, -2, -3, -4));
        expect(rowsOf(mat)).toEqual([...COUNTING.slice(0, 3), [-1, -2, -3, -4]]);

        mat = matrix(COUNTING);
        mat.setCol(1, vec(-1, -2, -3, -4));
        expect(rowsOf(mat)).toEqual([
            [-1, 2, 3, 4],
            [-2, 6, 7, 8],
            [-3, 10, 11, 12],
            [-4, 14, 15, 16],
        ]);
    });

    it('setTranslate puts the vector in the fourth column', () => {
        mat.setTranslate(vec(1, 2, 3));

        expect(rowsOf(mat)).toEqual([
            [1, 0, 0, 1],
            [0, 1, 0, 2],
            [0, 0, 1, 3],
            [0, 0, 0, 1],
        ]);
    });

    it('writes its string form row by row with seven decimals', () => {
        expect(matrix(diag(10.2, 100.1, 1111.3, 1234.5)).toString()).toBe(
            '(10.2000000,0.0000000,0.0000000,0.0000000,' +
            '0.0000000,100.1000000,0.0000000,0.0000000,' +
            '0.0000000,0.0000000,1111.3000000,0.0000000,' +
            '0.0000000,0.0000000,0.0000000,1234.5000000)'
        );
    });

    it('addAt adds to the element', () => {
        mat.addAt(1, 1, 10);
        mat.addAt(2, 3, 42.5);
        mat.addAt(2, 3, 42.5);

        expect(mat.getAt(1, 1)).toBe(11);
        expect(mat.getAt(2, 3)).toBe(85);
    });

    it('setZero / setIdent / isZero follow the contents', () => {
        expect(mat.isZero()).toBe(false);

        mat.setZero();
        expect(mat.isZero()).toBe(true);
        expect(mat.isIdent()).toBe(false);
        expect(rowsOf(mat)).toEqual(diag(0, 0, 0, 0));

        mat.setIdent();
        expect(mat.isIdent()).toBe(true);
        expect(rowsOf(mat)).toEqual(diag(1, 1, 1, 1));
    });

    it.each<[string, (m: Matrix) => Matrix, number[][]]>([
        ['scale', (m) => m.scale(2), COUNTING.map((r) => r.map((x) => x * 2))],
        ['divide', (m) => m.divide(2), COUNTING.map((r) => r.map((x) => x / 2))],
        ['add', (m) => m.add(matrix(diag(1, 2, 3, 4))),
            COUNTING.map((r, i) => r.map((x, j) => (i === j ? x + i + 1 : x)))],
        ['sub', (m) => m.sub(matrix(diag(1, 2, 3, 4))),
            COUNTING.map((r, i) => r.map((x, j) => (i === j ? x - i - 1 : x)))],
    ])('%s works element by element', (_name, op, expected) => {
        expect(rowsOf(op(matrix(COUNTING)))).toEqual(expected);
    });

    it('equals() is false when one element differs', () => {
        const other = matrix(COUNTING);
        expect(matrix(COUNTING).equals(other)).toBe(true);

        other.setAt(4, 1, 0);
        expect(matrix(COUNTING).equals(other)).toBe(false);
    });
});
