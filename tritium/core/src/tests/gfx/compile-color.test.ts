/**
 * StyleManager.compileColor() through the binding. The colour grammar and
 * the compiled values are tested in C++ (src/tests/qsys/test_colcompiler.cpp
 * ColCompiler.SyntaxTable, src/tests/gfx/test_color_modifiers.cpp,
 * src/tests/modules/molstr/test_named_color.cpp); what stays here is the
 * wrapper class of the result and a failed compile.
 */

import { Color } from '@/wrappers/Color';
import type { AbstractColor } from '@/wrappers/AbstractColor';
import type { StyleManager } from '@/wrappers/StyleManager';
import { MolColorRef } from '@/wrappers/MolColorRef';
import { NamedColor } from '@/wrappers/NamedColor';
import { cm } from '../setup';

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
});
