/**
 * Vector through the binding: only the marshalling. The vector maths and the
 * string form are tested in C++ (src/tests/qlib/test_vector4d.cpp,
 * test_small_logic.cpp).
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
});
