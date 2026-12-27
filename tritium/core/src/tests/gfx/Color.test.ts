/**
 * Color (SolidColor) through the binding. Colour arithmetic is tested in
 * C++ (src/tests/gfx/test_solid_color.cpp); what stays here is the
 * marshalling of the 32-bit colour code.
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
});
