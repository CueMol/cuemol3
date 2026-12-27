/**
 * @file worker/server/services/helpers/atomintr.test.ts
 * @description What the two label-appending helpers write to the action log:
 * `measure_geometry` for a label between picked atoms and
 * `measure_selections` for one between selections. A replay of the log reads
 * these records, so their shape is a wire contract of this module.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Scene } from '@cuemol/core/src/wrappers/Scene';
import type { MolCoord } from '@cuemol/core/src/wrappers/MolCoord';

vi.mock('@renderer/worker/server/actions/serviceOps', () => ({ recordOp: vi.fn() }));

import { appendMeasureLabel, appendMeasureLabelBySel } from '@renderer/worker/server/services/helpers/atomintr';
import { recordOp } from '@renderer/worker/server/actions/serviceOps';
import { fakeObject, fakeScene, makeWorkerCtx } from '@renderer/worker/testing';

interface Atom {
    id: number;
    chainName: string;
    residIndex: number;
    name: string;
}

/** A scene with two molecules whose atoms are found by id and by name. */
function makeFixture() {
    const scene = fakeScene({ uid: 100 });
    const rend = {
        name: '',
        applyStyles: vi.fn(),
        appendById: vi.fn(),
        append: vi.fn(() => 0),
        getValue: vi.fn(() => 3.5),
    };
    const makeMol = (uid: number, name: string, atoms: Atom[]) => {
        const mol = fakeObject({
            uid,
            name,
            extra: {
                getAtomByID: (id: number) => atoms.find((a) => a.id === id) ?? null,
                // An atom with an empty name stands for one the name does not lead back to.
                getAtom: (chain: string, resid: string, atomName: string) =>
                    atoms.find((a) => a.chainName === chain && String(a.residIndex) === resid && a.name === atomName && atomName !== '') ?? null,
            },
        });
        mol.createRenderer.mockReturnValue(rend as never);
        scene.addObject(mol);
        return mol as unknown as MolCoord;
    };
    const molA = makeMol(10, 'molA', [
        { id: 1, chainName: 'A', residIndex: 5, name: 'CA' },
        { id: 2, chainName: 'A', residIndex: 6, name: 'N' },
        { id: 3, chainName: 'A', residIndex: 7, name: '' },
    ]);
    makeMol(11, 'molB', [{ id: 4, chainName: 'B', residIndex: 9, name: 'O' }]);
    const { ctx } = makeWorkerCtx({ scenes: [scene] });
    return { ctx, scene: scene as unknown as Scene, molA, rend };
}

const recorded = () => vi.mocked(recordOp).mock.calls.map((c) => c.slice(1));

describe('atomintr action-log records', () => {
    beforeEach(() => vi.clearAllMocks());

    it('appendMeasureLabel records measure_geometry with the atoms by name, and nothing when one cannot be named', () => {
        const { ctx, scene, molA, rend } = makeFixture();
        const ca = { chain: 'A', resid: '5', atomName: 'CA' };

        // Within the label's own molecule; a blank target name is the default label set.
        appendMeasureLabel(scene, molA, 'distance', [{ objId: 10, atomId: 1 }, { objId: 10, atomId: 2 }], '  ', ctx);
        // Spanning molecules: the objects of the atoms after the first are named.
        appendMeasureLabel(scene, molA, 'distance', [{ objId: 10, atomId: 1 }, { objId: 11, atomId: 4 }], 'd1', ctx);
        expect(recorded()).toEqual([
            [100, 'measure_geometry', {
                objId: 10, atoms: [ca, { chain: 'A', resid: '6', atomName: 'N' }], draw: true, label: 'measure', atomObjects: null,
            }, ['objId']],
            [100, 'measure_geometry', {
                objId: 10, atoms: [ca, { chain: 'B', resid: '9', atomName: 'O' }], draw: true, label: 'd1', atomObjects: 'molB',
            }, ['objId']],
        ]);

        // An atom the op could not find again: the label is drawn, the op is not recorded.
        vi.mocked(recordOp).mockClear();
        appendMeasureLabel(scene, molA, 'distance', [{ objId: 10, atomId: 1 }, { objId: 10, atomId: 3 }], 'd1', ctx);
        expect(rend.appendById).toHaveBeenLastCalledWith(1, 10, 3, true);
        expect(recordOp).not.toHaveBeenCalled();
    });

    it('appendMeasureLabelBySel records measure_selections with the selections joined by "; "', () => {
        const { ctx, scene, molA } = makeFixture();

        const res = appendMeasureLabelBySel(scene, molA, 'distance', ['chain A', 'chain B'], 'd1', ctx);

        expect(res).toEqual({ ok: true, value: 3.5 });
        expect(recorded()).toEqual([
            [100, 'measure_selections', { objId: 10, selections: 'chain A; chain B', label: 'd1' }, ['objId']],
        ]);
    });
});
