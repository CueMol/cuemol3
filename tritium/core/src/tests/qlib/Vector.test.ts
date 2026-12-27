/**
 * Vector through the binding. The vector maths is tested in C++
 * (src/tests/qlib/test_vector4d.cpp, test_small_logic.cpp); what stays here
 * is the marshalling and the rules no C++ test asserts.
 */
import { cm } from '../setup';
import { Vector } from '@/wrappers/Vector';

const createVector = (x: number, y: number, z: number, w: number = 0): Vector => {
    const v = cm.createObj('Vector') as Vector;
    v.set4(x, y, z, w);
    return v;
};

const xyzw = (v: Vector): number[] => [v.x, v.y, v.z, v.w];

describe('Vector', () => {
    let sut: Vector;

    beforeEach(() => {
        sut = cm.createObj('Vector') as Vector;
    });

    it('reads back real properties exactly as written', () => {
        sut.x = 10.2;
        sut.y = -100.1;
        sut.z = 1111.3;
        sut.w = 1e-10;

        expect(xyzw(sut)).toEqual([10.2, -100.1, 1111.3, 1e-10]);
    });

    it('reports which properties exist via hasProp()', () => {
        expect(sut.hasProp('x')).toBe(true);
        expect(sut.hasProp('strvalue')).toBe(true);
        expect(sut.hasProp('nonexistent')).toBe(false);
    });

    // Also the only assertion of the four-component string form (w != 0).
    it('describes its properties as JSON via getPropsJSON()', () => {
        sut.set4(-5.5, -10.0, -15.25, -20.5);

        const props = JSON.parse(sut.getPropsJSON()) as Array<Record<string, unknown>>;
        const byName = (name: string) => props.find((p) => p.name === name);

        expect(byName('strvalue')).toMatchObject({
            type: 'string', readonly: false, hasdefault: false,
            value: '(-5.5,-10,-15.25,-20.5)',
        });
        expect(byName('x')).toMatchObject({
            type: 'real', readonly: false, hasdefault: false, value: -5.5,
        });
        expect(['y', 'z', 'w'].map((n) => byName(n)?.value)).toEqual([-10, -15.25, -20.5]);
    });

    it('exposes the native object ID and string form of the wrapped object', () => {
        expect(sut.toString()).toBe('(0,0,0)');
        expect((sut.wrapped as any).toObjID()).toMatch(/^0x[0-9a-f]+$/i);
    });

    it('takes a Vector argument and returns a new Vector', () => {
        const v1 = createVector(1, 2, 3, 4);
        const v2 = createVector(10, 20, 30, 40);

        const result = v1.add(v2);

        expect(result).toBeInstanceOf(Vector);
        expect(xyzw(result)).toEqual([11, 22, 33, 44]);
        expect(xyzw(v1)).toEqual([1, 2, 3, 4]);
    });

    // The rest are rules that no C++ test asserts.

    it('set3() keeps the existing w', () => {
        sut.set4(1, 2, 3, 4);
        sut.set3(10, 20, 30);

        expect(xyzw(sut)).toEqual([10, 20, 30, 4]);
    });

    it('equals() compares all four components', () => {
        expect(createVector(1, 2, 3, 4).equals(createVector(1, 2, 3, 4))).toBe(true);
        expect(createVector(1, 2, 3, 4).equals(createVector(1, 2, 3, 5))).toBe(false);
    });

    it('isZero() looks at all four components, with a tolerance', () => {
        expect(createVector(0, 0, 0, 0).isZero()).toBe(true);
        expect(createVector(0, 0, 0, 1).isZero()).toBe(false);
        expect(createVector(1e-10, 2e-10, 3e-10, 4e-10).isZero()).toBe(true);
        expect(createVector(1e-6, 2e-6, 3e-6, 4e-6).isZero()).toBe(false);
    });

    it('scale() and divide() apply to all four components', () => {
        const v = createVector(1, 2, 3, 4);

        expect(xyzw(v.scale(2))).toEqual([2, 4, 6, 8]);
        expect(xyzw(v.divide(2))).toEqual([0.5, 1, 1.5, 2]);
    });

    it('w takes part in sqlen(), dot() and normalize()', () => {
        const v = createVector(1, 2, 3, 4);

        expect(v.sqlen()).toBe(30);
        expect(v.dot(createVector(1, 1, 1, 1))).toBe(10);
        expect(v.normalize().w).toBeCloseTo(4 / Math.sqrt(30));
    });

    it('cross() of two general vectors has the right sign in every component', () => {
        const result = createVector(1, 2, 3, 0).cross(createVector(1, 1, 1, 1));

        expect(xyzw(result)).toEqual([-1, 2, -1, 0]);
    });
});
