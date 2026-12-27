/**
 * Color (SolidColor) through the binding. Colour arithmetic is tested in
 * C++ (src/tests/gfx/test_solid_color.cpp); what stays here is the
 * marshalling of the 32-bit colour code and the rules no C++ test asserts.
 */
import type { Color } from '@/wrappers/Color';
import { RGBA_CODE, createColor } from './test-helpers';

const rgba = (c: Color): number[] => [c.r(), c.g(), c.b(), c.a()];

describe('Color (SolidColor)', () => {
    let sut: Color;

    beforeEach(() => {
        sut = createColor();
    });

    // A code with alpha >= 0x80 does not fit a positive 32-bit integer.
    it.each([
        [255, 128, 64, 0x80],
        [100, 200, 50, 0xFF],
    ])('round-trips the colour code of (%i, %i, %i, alpha %i)', (r, g, b, a) => {
        const code = RGBA_CODE(r, g, b, a);
        sut.code = code;

        expect(sut.code).toBe(code);
        expect(rgba(sut)).toEqual([r, g, b, a]);
    });

    // The rest are rules that no C++ test asserts.

    it('each channel setter changes only its channel and keeps the low 8 bits', () => {
        sut.setCode(RGBA_CODE(10, 20, 30, 40));

        sut.setR(99);
        expect(rgba(sut)).toEqual([99, 20, 30, 40]);
        sut.setG(88);
        expect(rgba(sut)).toEqual([99, 88, 30, 40]);
        sut.setB(77);
        expect(rgba(sut)).toEqual([99, 88, 77, 40]);
        sut.setA(66);
        expect(rgba(sut)).toEqual([99, 88, 77, 66]);

        sut.setR(256);
        sut.setG(0x1FF);
        expect(rgba(sut)).toEqual([0, 255, 77, 66]);
    });

    it('setHSBA converts a hue between red and green, and passes alpha through', () => {
        sut.setHSBA(1.0 / 6.0, 1.0, 1.0, 0.75);

        expect([sut.r(), sut.g(), sut.b()]).toEqual([255, 255, 0]);
        expect(sut.a()).toBeCloseTo(191, 0);
    });

    it('the alpha property takes a fraction between 0 and 1', () => {
        sut.alpha = 0.5;

        expect(sut.alpha).toBeCloseTo(0.5, 2);
        expect(sut.a()).toBe(128);
    });
});
