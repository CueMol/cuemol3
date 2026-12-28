/**
 * @file features/molview/useBondEditClickHandler.test.tsx
 * @description Wire contract of useBondEditClickHandler: the services it
 * sends and their payloads -- invokeService('bondEditPick', { viewId, x, y })
 * for a pick and invokeService('bondEditReset', { viewId }) for the reset.
 *
 * The shared pick scaffold (subscription, LBTN gate, Escape, the `cleared`
 * gate) is held by usePickClickHandler.test.tsx. Dependency hooks are mocked
 * so cm / activeViewID / activeTool can be injected; useCueMolEventListener
 * runs for real.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';

void React;
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// CURRENT InDevEvent OUTPUT bit pinned as-is.
const LBTN = 1 << 3; // 8

let injectedCm: unknown = null;
let injectedViewId: number | null = null;
let injectedTool = 'bondEdit';

vi.mock('@renderer/hooks/cuemol/useCueMol', () => ({
    useCueMol: () => ({ cueMolReady: injectedCm != null, cm: injectedCm }),
}));
vi.mock('@renderer/state/workspace', () => ({
    // The active view as the workspace reports it (undefined = no molview).
    useActiveScene: () => ({
        activeMolViewId: injectedViewId ?? undefined,
        activeSceneId: undefined,
        hasScene: injectedViewId != null,
    }),
}));
vi.mock('@renderer/contexts/ActiveToolContext', () => ({
    useActiveToolContext: () => injectedTool,
}));

import { useBondEditClickHandler } from '@renderer/features/molview/useBondEditClickHandler';

interface Subscription {
    category: string;
    srcMask: number;
    evtMask: number;
    scopeId: number;
    fire: (args: unknown) => void;
}

function makeCm(pickResult: unknown = { statusMessage: 'picked' }) {
    const subs: Subscription[] = [];
    let nextId = 1;
    const cm = {
        subs,
        invokeService: vi.fn(async (_name: string, _args: unknown) => {
            if (_name === 'bondEditPick') return pickResult;
            return { cleared: false };
        }),
        addEventListener: vi.fn(
            async (category: string, srcMask: number, evtMask: number, scopeId: number, fire: (a: unknown) => void) => {
                subs.push({ category, srcMask, evtMask, scopeId, fire });
                return nextId++;
            },
        ),
        removeEventListener: vi.fn(async () => {}),
    };
    return cm;
}

function fireFor(cm: ReturnType<typeof makeCm>, category: string, payload: unknown) {
    const sub = cm.subs.find((s) => s.category === category);
    if (!sub) throw new Error(`no subscription for category ${category}`);
    return act(async () => {
        sub.fire(payload);
        await Promise.resolve();
        await Promise.resolve();
    });
}

let root!: Root;
let container!: HTMLDivElement;

function mount() {
    container = document.createElement('div');
    document.body.appendChild(container);
    function TestComponent() {
        useBondEditClickHandler({ setStatusMessage: () => {} });
        return null;
    }
    act(() => {
        root = createRoot(container);
        root.render(React.createElement(TestComponent));
    });
}

function unmount() {
    act(() => {
        root.unmount();
    });
    document.body.removeChild(container);
}

beforeEach(() => {
    injectedViewId = 7;
    injectedTool = 'bondEdit';
});

afterEach(() => {
    injectedCm = null;
});

describe('useBondEditClickHandler -- wire contract', () => {
    it('a pick sends bondEditPick { viewId, x, y }; leaving the tool sends bondEditReset { viewId }', async () => {
        const cm = makeCm();
        injectedCm = cm;
        mount();
        await fireFor(cm, 'mouseClicked', { obj: { x: 15, y: 25, mod: LBTN } });
        const calls = cm.invokeService.mock.calls.filter((c) => c[0] === 'bondEditPick');
        expect(calls).toHaveLength(1);
        expect(calls[0][1]).toEqual({ viewId: 7, x: 15, y: 25 });
        unmount();
        const resets = cm.invokeService.mock.calls.filter((c) => c[0] === 'bondEditReset');
        expect(resets).toHaveLength(1);
        expect(resets[0][1]).toEqual({ viewId: 7 });
    });
});
