/**
 * What the addon itself does at the JS / C++ boundary, apart from any one
 * class: how errors come back, what happens to names and values the engine
 * does not accept, and how each kind of value crosses.
 *
 * Typed arrays are in qlib/bytearray/, callbacks that run normally in
 * qsys/NapiCallBackObj.test.ts.
 */
import { cm } from './setup';
import { Scene } from '@/wrappers/Scene';
import type { Matrix } from '@/wrappers/Matrix';
import type { Vector } from '@/wrappers/Vector';
import type { Camera } from '@/wrappers/Camera';
import type { ByteArray } from '@/wrappers/ByteArray';
import type { MolCoord } from '@/wrappers/MolCoord';
import type { CmdMgr } from '@/wrappers/CmdMgr';
import type { StreamManager } from '@/wrappers/StreamManager';
import type { SceneManager } from '@/wrappers/SceneManager';
import type { ScrEventManager } from '@/wrappers/ScrEventManager';
import type { MsgLog } from '@/wrappers/MsgLog';

describe('errors', () => {
    it('a C++ exception in a method becomes a JS Error naming the method and the reason', () => {
        const m = cm.createObj('Matrix') as Matrix;

        expect(() => m.getAt(100, 1)).toThrow(/native method "getAt"[\s\S]*index i=100 out of range/);
    });

    it('a C++ exception in a property setter becomes a JS Error naming the property', () => {
        const v = cm.createObj('Vector') as Vector;

        expect(() => v.setProp('x', 'abc')).toThrow(/setProp for x: Cannot cast string abc to real/);
    });

    it('a wrong number of arguments is an error', () => {
        const m = cm.createObj('Matrix') as Matrix;

        expect(() => m.invokeMethod('getAt', 1)).toThrow(/Argument size mismatch 2 != 1/);
        expect(() => m.invokeMethod('getAt', 1, 1, 1)).toThrow(/Argument size mismatch 2 != 3/);
    });
});

describe('unknown and read-only names', () => {
    it('calling a method the class does not have throws, naming the method', () => {
        const v = cm.createObj('Vector') as Vector;

        expect(() => v.invokeMethod('noSuchMethod', 1)).toThrow('InvokeMethod: method "noSuchMethod" not found.');
    });

    it('reading or writing a property the class does not have throws', () => {
        const v = cm.createObj('Vector') as Vector;

        expect(v.hasProp('noSuchProp')).toBe(false);
        expect(() => v.getProp('noSuchProp')).toThrow('Exception occured in getProp for noSuchProp: no such property');
        expect(() => v.setProp('noSuchProp', 1)).toThrow('Exception occured in setProp for noSuchProp: no such property');
    });

    it('writing a read-only property throws and leaves it unchanged', () => {
        const ba = cm.createObj('ByteArray') as ByteArray;
        ba.init(ba.UINT8, 4);

        expect(() => ba.setProp('length', 99)).toThrow('Exception occured in setProp for length: the property is read-only');
        expect(ba.length).toBe(4);
    });

    it('resetting a property throws only when the class does not have it', () => {
        const cam = cm.createObj('Camera') as Camera;

        expect(() => cam.resetProp('noSuchProp')).toThrow('Exception occured in resetProp for noSuchProp: no such property');
        expect(cam.hasPropDefault('noSuchProp')).toBe(false);
        // one without a default value stays as it is
        cam.name = 'mine';
        expect(() => cam.resetProp('name')).not.toThrow();
    });

    it('createObj and getService throw for a name that is not registered', () => {
        expect(cm.hasClass('Vector')).toBe(true);
        expect(cm.hasClass('NoSuchClass')).toBe(false);

        expect(() => cm.createObj('NoSuchClass')).toThrow(/createObj for NoSuchClass: class "NoSuchClass"/);
        expect(() => cm.getService('NoSuchService')).toThrow(/getService for NoSuchService: class "NoSuchService"/);
        // a class that exists but is not a service
        expect(() => cm.getService('Vector')).toThrow(/"Vector" is not a singleton class/);
    });
});

describe('values the engine does not accept', () => {
    it('an enum property rejects a string that is not one of its IDs, and a number', () => {
        const cam = cm.createObj('Camera') as Camera;

        expect(() => cam.setProp('stereoMode', 'bogus')).toThrow(/cannot convert stereoMode\/bogus to enum/);
        expect(() => cam.setProp('stereoMode', 1)).toThrow(/cannot convert stereoMode\/1 to enum/);
        expect(cam.getProp('stereoMode')).toBe('none');
    });

    it('null and undefined are rejected where an object is expected', () => {
        const v = cm.createObj('Vector') as Vector;
        const cam = cm.createObj('Camera') as Camera;

        expect(() => v.invokeMethod('add', null)).toThrow(/Cannot cast type "null" to object ptr/);
        expect(() => v.invokeMethod('add', undefined)).toThrow(/Cannot cast type "null" to object ptr/);
        expect(() => cam.setProp('center', null)).toThrow(/Cannot cast type "null" to object ptr/);
    });

    it('an object of the wrong class is rejected', () => {
        const v = cm.createObj('Vector') as Vector;
        const m = cm.createObj('Matrix') as Matrix;

        expect(() => v.invokeMethod('add', m.wrapped)).toThrow(/Cannot cast object/);
    });

    // invokeMethod takes native objects. The generated wrappers unwrap their
    // arguments; a caller of invokeMethod has to do it itself.
    it('a TS wrapper passed to invokeMethod in place of its native object is rejected', () => {
        const v = cm.createObj('Vector') as Vector;

        expect(() => v.invokeMethod('add', v)).toThrow('call method add: cannot convert arg 1');
    });

    it.each([
        ['a symbol', Symbol('x')],
        ['a bigint', BigInt(1)],
    ])('%s is not a value the binding can pass', (_kind, value) => {
        const m = cm.createObj('Matrix') as Matrix;

        expect(() => m.invokeMethod('getAt', value, 1)).toThrow('call method getAt: cannot convert arg 1');
    });
});

describe('value kinds', () => {
    it('a method that returns no object gives null', () => {
        const mgr = cm.getService('SceneManager') as SceneManager;

        expect(mgr.getScene(987654321)).toBeNull();
    });

    // Every JS number crosses as a real; the engine drops the fraction.
    it('a number with a fraction passed for an integer is truncated toward zero', () => {
        const m = cm.createObj('Matrix') as Matrix;
        m.setAt(1, 1, 11);
        m.setAt(2, 1, 21);
        const cam = cm.createObj('Camera') as Camera;

        expect(m.getAt(1.99, 1)).toBe(11);
        cam.ui_order = -2.7;
        expect(cam.ui_order).toBe(-2);
    });

    it('a dict crosses as a plain object in both directions', () => {
        const cmdMgr = cm.getService('CmdMgr') as CmdMgr;

        const result = cmdMgr.runCmdArgs('new_scene', {
            scene_name: 'made by dict',
            create_view: false,
            activate: false,
        });

        expect(Object.keys(result).sort()).toEqual(['result_scene', 'result_view']);
        // an object in a dict comes back as a native object, a null object as null
        expect(result.result_view).toBeNull();
        const scene = cm.createWrapper(result.result_scene);
        expect(scene).toBeInstanceOf(Scene);
        expect((scene as Scene).name).toBe('made by dict');
    });

    it('an array crosses in both directions, with objects and strings as elements', () => {
        const strMgr = cm.getService('StreamManager') as StreamManager;
        const scene = cm.createScene() as Scene;
        const mol = cm.createObj('MolCoord') as MolCoord;
        scene.addObject(mol);
        const rend1 = mol.createRenderer('simple');
        rend1.name = 'first';
        const rend2 = mol.createRenderer('trace');
        rend2.name = 'second';

        const xml = strMgr.rendGrpToXML([rend1.wrapped, rend2.wrapped], 'grp');
        const back = strMgr.rendArrayFromXML(xml, scene.uid);

        expect(Array.isArray(back)).toBe(true);
        expect(back).toHaveLength(3);
        // element 0 is the group name, the rest are native renderer objects
        expect(back[0]).toBe('grp');
        const names = back.slice(1).map((native) => (cm.createWrapper(native) as any).name);
        expect(names).toEqual(['first', 'second']);
    });

    it('an element of an array or a dict that cannot be converted fails the call', () => {
        const strMgr = cm.getService('StreamManager') as StreamManager;
        const cmdMgr = cm.getService('CmdMgr') as CmdMgr;
        const rend = (cm.createObj('MolCoord') as MolCoord);

        // wrappers where the native objects belong
        expect(() => strMgr.rendGrpToXML([rend] as never, 'grp')).toThrow('call method rendGrpToXML: cannot convert arg 1');
        expect(() => cmdMgr.runCmdArgs('new_scene', { scene_name: rend })).toThrow('call method runCmdArgs: cannot convert arg 2');
    });
});

describe('callbacks', () => {
    it('an exception thrown by a callback stays inside the addon', () => {
        const sem = cm.getService('ScrEventManager') as ScrEventManager;
        const msglog = cm.getService('MsgLog') as MsgLog;
        // Disable accumulation mode so that writeln fires events to listeners
        msglog.removeAccumMsg();
        let calls = 0;
        const listenerId = sem.addListener(() => {
            calls++;
            throw new Error('thrown by the listener');
        });
        const slotId = sem.append('log', sem.SEM_LOG, sem.SEM_ADDED, -1);

        try {
            expect(() => msglog.writeln('first')).not.toThrow();
            expect(calls).toBe(1);
            // the listener stays registered, and no exception is left pending
            expect(() => msglog.writeln('second')).not.toThrow();
            expect(calls).toBe(2);
        } finally {
            sem.remove(slotId);
            sem.removeListener(listenerId);
        }
    });
});
