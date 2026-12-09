/**
 * Names in the scene's JSON and in the scene's XML.
 *
 * Scene.getSceneDataJSON is what every pane that lists a scene reads (the
 * scene tree, the sequence panel, the op catalog). It used to put names
 * between quotes as they were, so one name with a quote in it made the whole
 * document unreadable and every such pane went empty while the molecules
 * were still drawn.
 *
 * The XML writer used to write a control character as it was, which XML 1.0
 * cannot hold: the save succeeded and the result could never be read back.
 */
import { cm } from '../setup';
import type { Scene } from '@/wrappers/Scene';
import type { MolCoord } from '@/wrappers/MolCoord';
import type { StreamManager } from '@/wrappers/StreamManager';

function load1crn(): MolCoord {
    const strMgr = cm.getService('StreamManager') as StreamManager;
    const reader = strMgr.createHandler('pdb', 0) as any;
    reader.setPath(process.cwd() + '/../../tests/test_data/1CRN.pdb');
    const mol = cm.createObj('MolCoord') as MolCoord;
    reader.attach(mol);
    reader.read();
    reader.detach();
    return mol;
}

describe('names with characters that need escaping', () => {
    it('getSceneDataJSON gives back scene, object, group and renderer names as set', () => {
        // A quote, a backslash that is no JSON escape, the whitespace
        // controls, another control char, and a multi-byte character.
        const odd = 'lig "A" \\alpha\n\r\t\x01 5\u00c5';

        const scene = cm.createScene() as Scene;
        scene.setName('scene ' + odd);
        const mol = load1crn();
        scene.addObject(mol);
        mol.name = 'obj ' + odd;
        const grpName = 'grp ' + odd;
        (mol as any).createPresetRenderer('Simple1RendPreset', grpName, 'r');
        const anyMol = mol as any;
        for (let i = 0; i < anyMol.getRendCount(); i++) {
            const r = anyMol.getRendererByIndex(i);
            if (r.name !== grpName) r.name = `rend${i} ` + odd;
        }

        const doc = JSON.parse(scene.getSceneDataJSON());
        expect(doc[0].name).toBe('scene ' + odd);
        expect(doc[1].name).toBe('obj ' + odd);
        const grp = doc[1].rends.find((r: any) => r.name === grpName);
        expect(grp).toBeTruthy();
        expect(grp.childNodes.length).toBeGreaterThan(0);
        for (const child of grp.childNodes) {
            expect(child.name).toMatch(/^rend\d+ /);
            expect(child.name.endsWith(odd)).toBe(true);
        }
    });

    it('an object whose name holds a control character can be read back from its XML', () => {
        const strMgr = cm.getService('StreamManager') as StreamManager;
        const scene = cm.createScene() as Scene;
        const mol = load1crn();
        scene.addObject(mol);
        mol.name = 'a\x01b\nc';

        const xml = strMgr.toXML(mol as any);
        const scene2 = cm.createScene() as Scene;
        const restored = strMgr.fromXML(xml as any, scene2.uid) as any;
        expect(restored).toBeTruthy();
        // The control char XML cannot hold is dropped; the line break stays.
        expect(restored.name).toBe('ab\nc');
    });
});
