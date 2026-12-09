/**
 * Renderers whose group membership points nowhere stay in the scene's JSON.
 *
 * Membership is the renderer's `group` string naming a group's `name`, and
 * nothing validates it (a pasted node, a hand-edited .qsc). The grouped list
 * used to skip every renderer with a non-empty `group` at the top level, so a
 * renderer naming no existing group -- or the members of a group put inside
 * another group -- vanished from the scene tree while it kept drawing.
 */
import { cm } from '../setup';
import type { Scene } from '@/wrappers/Scene';
import type { MolCoord } from '@/wrappers/MolCoord';
import type { StreamManager } from '@/wrappers/StreamManager';

describe('Object grouped renderer list', () => {
    it('lists an orphan renderer and a nested group at the top level', () => {
        const strMgr = cm.getService('StreamManager') as StreamManager;
        const reader = strMgr.createHandler('pdb', 0) as any;
        reader.setPath(process.cwd() + '/../../tests/test_data/1CRN.pdb');
        const mol = cm.createObj('MolCoord') as MolCoord;
        reader.attach(mol);
        reader.read();
        reader.detach();
        const scene = cm.createScene() as Scene;
        scene.addObject(mol);

        const anyMol = mol as any;
        const g1 = anyMol.createRenderer('*group');
        g1.name = 'g1';
        const g2 = anyMol.createRenderer('*group');
        g2.name = 'g2';
        g2.group = 'g1';
        const member = anyMol.createRenderer('simple');
        member.name = 'member';
        member.group = 'g2';
        const orphan = anyMol.createRenderer('simple');
        orphan.name = 'orphan';
        orphan.group = 'nosuch';

        const rends = JSON.parse(scene.getSceneDataJSON())[1].rends;
        const top = rends.map((r: any) => r.name);
        expect(top).toEqual(expect.arrayContaining(['g1', 'g2', 'orphan']));
        expect(rends.find((r: any) => r.name === 'g1').childNodes).toEqual([]);
        expect(rends.find((r: any) => r.name === 'g2').childNodes.map((r: any) => r.name)).toEqual(['member']);
    });
});
