/**
 * GradientColor through the binding. The mix of the two colours is tested in
 * C++ (src/tests/gfx/test_color_robustness.cpp); what stays here is the
 * object-valued properties.
 */
import { cm } from '../setup';
import { Color } from '@/wrappers/Color';
import type { GradientColor } from '@/wrappers/GradientColor';
import { createColor } from './test-helpers';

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
});
