/**
 * @file worker/server/engineWithoutHost.test.ts
 * @description The engine starts and serves without a view host or a DOM.
 *
 * Registering every service evaluates all core and plugin worker modules in
 * the node environment, so one that reads a browser global at load time fails
 * here even when no other test imports it.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('@cuemol/core', () => ({ getModule: () => ({}) }));

const evt = vi.hoisted(() => ({ notify: null as null | ((...args: unknown[]) => void) }));
vi.mock('@cuemol/core/src/cuemol', () => ({
    CueMol: class {
        initCueMol() { /* nothing to load */ }
        getSceneManager() { return {}; }
        createWrapper(obj: unknown) { return obj; }
        getService(name: string) {
            if (name !== 'ScrEventManager') return {};
            return {
                append: () => 1,
                addListener: (cb: (...args: unknown[]) => void) => { evt.notify = cb; return 1; },
            };
        }
    },
}));

import { WorkerService } from './WorkerService';
import { registerAllServices } from './services';
import { SERVICE_MODULES } from './services/serviceModules';

describe('engine without a view host', () => {
    it('registers every service, answers a call and pushes an event', async () => {
        expect(typeof (globalThis as { window?: unknown }).window).toBe('undefined');
        const posted: unknown[][] = [];
        const svc = new WorkerService((data) => { posted.push(data); });
        registerAllServices(svc, SERVICE_MODULES);
        svc.initCueMol();

        svc.invoke('cancelStreamLoad', 3, [{ reqId: 'none' }]);
        await vi.waitFor(() => expect(posted).toHaveLength(1));
        expect(posted[0].slice(0, 3)).toEqual(['cancelStreamLoad', 3, true]);

        evt.notify!(1, 'log', 2);
        expect(posted[1]).toEqual(['event-notify', 1, 'log', 2]);

        expect(svc.addView(7, 1)).toBe(true); // a view nobody draws
    });
});
