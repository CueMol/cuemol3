/**
 * Camera through the binding: one test per kind of property the addon has
 * to marshal. The camera's own rules (clamp ranges, defaults, visibility
 * settings) are tested in C++ (src/tests/qsys/test_camera.cpp).
 */
import { Camera } from '@/wrappers/Camera';
import { Vector } from '@/wrappers/Vector';
import { Quat } from '@/wrappers/Quat';
import { cm } from '../setup';

describe('Camera', () => {
    let sut: Camera;

    beforeEach(() => {
        sut = cm.createObj('Camera') as Camera;
    });

    // An enum property crosses the binding as its string ID, never as a
    // number. The IDs are the ones written to scene files, and no C++ test
    // names them.
    it.each([
        ['stereoMode', ['none', 'para', 'cross', 'hardware']],
        ['centerMark', ['none', 'crosshair', 'axis']],
    ] as const)('reads and writes the enum property %s as strings', (prop, ids) => {
        for (const id of ids) {
            sut.setProp(prop, id);
            expect(sut.getProp(prop)).toBe(id);
        }
    });

    it('reads and writes object-valued properties', () => {
        const center = cm.createObj('Vector') as Vector;
        center.set3(10, 20, 30);
        sut.center = center;
        const rot = cm.createObj('Quat') as Quat;
        rot.x = 0.5;
        rot.y = 0.5;
        rot.z = 0.5;
        rot.a = 0.5;
        sut.rotation = rot;

        const gotCenter = sut.center;
        expect(gotCenter).toBeInstanceOf(Vector);
        expect([gotCenter.x, gotCenter.y, gotCenter.z]).toEqual([10, 20, 30]);
        const gotRot = sut.rotation;
        expect(gotRot).toBeInstanceOf(Quat);
        expect([gotRot.x, gotRot.y, gotRot.z, gotRot.a]).toEqual([0.5, 0.5, 0.5, 0.5]);

        // The property holds a copy: changing the argument afterwards does
        // not move the camera.
        center.x = 99;
        expect(sut.center.x).toBe(10);
    });

    it('resets a property to its default with resetProp', () => {
        expect(sut.hasPropDefault('zoom')).toBe(true);
        const initial = sut.zoom;
        sut.zoom = initial + 25.5;
        expect(sut.zoom).toBe(initial + 25.5);

        sut.resetProp('zoom');

        expect(sut.zoom).toBe(initial);
    });

    it('reads and writes a boolean property', () => {
        sut.perspec = true;
        expect(sut.perspec).toBe(true);
        sut.perspec = false;
        expect(sut.perspec).toBe(false);
    });

    it('returns the value the engine stored, not the value that was written', () => {
        sut.slab = 20000;

        expect(sut.slab).toBe(10000);
    });
});
