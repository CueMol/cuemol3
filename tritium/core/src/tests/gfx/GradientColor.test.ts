/**
 * GradientColor through the binding. The linear mix of the two colours is
 * tested in C++ (src/tests/gfx/test_color_robustness.cpp); what stays here
 * is the object-valued properties and the rules no C++ test asserts.
 */
import { cm } from '../setup';
import { Color } from '@/wrappers/Color';
import type { GradientColor } from '@/wrappers/GradientColor';
import { RGBA_CODE, createColor } from './test-helpers';

describe('GradientColor', () => {
    let sut: GradientColor;

    beforeEach(() => {
        sut = cm.createObj('GradientColor') as GradientColor;
    });

    it('reads and writes its two colours as object-valued properties', () => {
        const red = createColor(255, 0, 0);
        const blue = createColor(0, 0, 255);
        sut.col1 = red;
        sut.col2 = blue;

        expect(sut.col1).toBeInstanceOf(Color);
        expect((sut.col1 as Color).code).toBe(red.code);
        expect((sut.col2 as Color).code).toBe(blue.code);

        // replacing one leaves the other
        const green = createColor(0, 128, 0);
        sut.col1 = green;
        expect((sut.col1 as Color).code).toBe(green.code);
        expect((sut.col2 as Color).code).toBe(blue.code);
    });

    // The rest are rules that no C++ test asserts.

    it('throws when a channel is read before the colours are set', () => {
        expect(() => sut.code).toThrow();
    });

    it('truncates a mixed channel toward zero and returns an equal channel unchanged', () => {
        sut.col1 = createColor(255, 0, 128, 255);
        sut.col2 = createColor(0, 255, 128, 0);
        sut.rho = 0.3;

        // r: 76.5, g: 178.5, b: 128 on both sides, a: 76.5
        expect(sut.code).toBe(RGBA_CODE(76, 178, 128, 76));
    });

    it('takes its material from col1', () => {
        const c1 = createColor(255, 0, 0);
        c1.material = 'metal';
        const c2 = createColor(0, 0, 255);
        c2.material = 'glass';
        sut.col1 = c1;
        sut.col2 = c2;
        sut.rho = 0.5;

        expect(sut.material).toBe('metal');
    });
});
