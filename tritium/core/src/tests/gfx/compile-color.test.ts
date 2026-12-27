/**
 * StyleManager.compileColor() through the binding. The colour grammar and
 * the compiled values are tested in C++ (src/tests/qsys/test_colcompiler.cpp
 * ColCompiler.SyntaxTable, src/tests/modules/molstr/test_named_color.cpp);
 * what stays here is the wrapper class of the result, a failed compile, and
 * the rules no C++ test asserts.
 */

import { Color } from '@/wrappers/Color';
import type { AbstractColor } from '@/wrappers/AbstractColor';
import type { StyleManager } from '@/wrappers/StyleManager';
import { MolColorRef } from '@/wrappers/MolColorRef';
import { NamedColor } from '@/wrappers/NamedColor';
import { cm } from '../setup';

const rgba = (c: AbstractColor): number[] => [c.r(), c.g(), c.b(), c.a()];

describe('compileColor (StyleManager)', () => {
    let stylem: StyleManager;
    let sceneUid: number;

    beforeAll(() => {
        stylem = cm.getService('StyleManager') as StyleManager;
        sceneUid = cm.createScene()!.uid;
    });

    const compile = (text: string): AbstractColor => stylem.compileColor(text, sceneUid);

    it.each([
        ['#112233', Color, 'Color'],
        ['red', NamedColor, 'NamedColor'],
        ['$molcol', MolColorRef, 'MolColorRef'],
    ] as const)('wraps the result of "%s" in the class of its runtime type', (text, klass, name) => {
        const col = compile(text);

        expect(col).toBeInstanceOf(klass);
        expect(col.getClassName()).toBe(name);
    });

    it('returns null for a string that does not compile', () => {
        expect(compile('rgb(1.0, 0.0')).toBeNull();
    });

    // The rest are rules that no C++ test asserts.

    it('accepts the upper-case HSB keyword', () => {
        expect(rgba(compile('HSB(0, 1, 1)'))).toEqual([255, 0, 0, 255]);
    });

    it.each([
        ['#ff0000{alpha: 0.5; material: glossy}', [255, 0, 0, 128], 'glossy'],
        ['rgb(0.0, 1.0, 0.0){alpha: 0.75; material: shiny}', [0, 255, 0, 191], 'shiny'],
        ['hsb(0.0, 1.0, 1.0){alpha: 0.5; material: matte}', [255, 0, 0, 128], 'matte'],
    ])('applies the modifiers of "%s" to a colour that is not a named one', (text, expected, material) => {
        const col = compile(text) as Color;

        rgba(col).forEach((val, i) => expect(val).toBeCloseTo(expected[i], 0));
        expect(col.material).toBe(material);
    });

    it('ignores a modifier key it does not know', () => {
        const col = compile('rgb(1.0, 0.0, 0.0){alpha: 0.5; brightness: 1.2}');

        rgba(col).forEach((val, i) => expect(val).toBeCloseTo([255, 0, 0, 128][i], 0));
    });

    it('mod_h / mod_s / mod_b shift the resolved colour of a named colour', () => {
        const hue = compile('red{mod_h: 120.0}') as NamedColor;
        expect(hue.mod_h).toBeCloseTo(120.0, 6);
        // red turned by 120 degrees gains green
        expect(hue.g()).toBeGreaterThan(compile('red').g());

        const desaturated = compile('red{mod_s: -0.5}') as NamedColor;
        expect(desaturated.mod_s).toBeCloseTo(-0.5, 6);
        expect(desaturated.r()).toBe(255);
        expect(desaturated.g()).toBeGreaterThan(0);
        expect(desaturated.b()).toBeGreaterThan(0);

        const gray = compile('gray').r();
        const brighter = compile('gray{mod_b: 0.2}') as NamedColor;
        const darker = compile('gray{mod_b: -0.2}') as NamedColor;
        expect(brighter.mod_b).toBeCloseTo(0.2, 6);
        expect(brighter.r()).toBeGreaterThan(gray);
        expect(darker.r()).toBeLessThan(gray);
    });

    it('"$molcol" is a grey placeholder that takes every modifier', () => {
        expect(rgba(compile('$molcol'))).toEqual([0x7f, 0x7f, 0x7f, 0x7f]);

        const mcol = compile(
            '$molcol{alpha: 0.5; material: shiny; mod_h: 30.0; mod_s: 0.1; mod_b: -0.2}'
        ) as MolColorRef;
        expect(mcol).toBeInstanceOf(MolColorRef);
        expect(mcol.alpha).toBeCloseTo(0.5, 6);
        expect(mcol.material).toBe('shiny');
        expect(mcol.mod_h).toBeCloseTo(30.0, 6);
        expect(mcol.mod_s).toBeCloseTo(0.1, 6);
        expect(mcol.mod_b).toBeCloseTo(-0.2, 6);
    });
});
