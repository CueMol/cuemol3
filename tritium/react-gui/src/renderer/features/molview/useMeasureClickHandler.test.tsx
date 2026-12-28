/**
 * @file features/molview/useMeasureClickHandler.test.tsx
 * @description Wire contract of useMeasureClickHandler: the services it
 * sends and their payloads -- `measurePick` with the active tool as mode and
 * the target, and `measureReset` with { viewId }.
 *
 * The shared pick scaffold (subscription, LBTN gate, Escape, the `cleared`
 * gate) is held by usePickClickHandler.test.tsx. The three dependency hooks
 * are mocked so cm / activeViewID / activeTool can be injected;
 * useCueMolEventListener runs for real, so `cm.addEventListener` receives the
 * live `fire` handler that we capture and drive with a synthetic mouseClicked
 * event.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';

void React;
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// InDevEvent OUTPUT bit (not the DOM makeModif layer in inputEvents.ts).
const LBTN = 1 << 3; // 8

// --- Injectable dependency state ---
let injectedCm: unknown = null;
let injectedViewId: number | null = null;
let injectedTool = 'distance';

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

import { useMeasureClickHandler } from '@renderer/features/molview/useMeasureClickHandler';

// --- Fake cm capturing addEventListener subscriptions + service calls ---
interface Subscription {
    category: string;
    srcMask: number;
    evtMask: number;
    scopeId: number;
    fire: (args: unknown) => void;
}

function makeCm(measurePickResult: unknown = { handled: true, statusMessage: 'ok' }) {
    const subs: Subscription[] = [];
    let nextId = 1;
    const cm = {
        subs,
        invokeService: vi.fn(async (_name: string, _args: unknown) => {
            if (_name === 'measurePick') return measurePickResult;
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
        useMeasureClickHandler({ setStatusMessage: () => {}, target: '' });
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
    injectedTool = 'distance';
});

afterEach(() => {
    injectedCm = null;
});

describe('useMeasureClickHandler -- wire contract', () => {
    it('a pick sends measurePick with the tool as mode and the target; leaving the tool sends measureReset { viewId }', async () => {
        const cm = makeCm();
        injectedCm = cm;
        mount();
        await fireFor(cm, 'mouseClicked', { obj: { x: 12, y: 34, mod: LBTN } });
        const calls = cm.invokeService.mock.calls.filter((c) => c[0] === 'measurePick');
        expect(calls).toHaveLength(1);
        expect(calls[0][1]).toEqual({ viewId: 7, x: 12, y: 34, mode: 'distance', target: '' });
        // Unmount runs the effect cleanups (enabled was true) -> measureReset.
        unmount();
        const resets = cm.invokeService.mock.calls.filter((c) => c[0] === 'measureReset');
        expect(resets).toHaveLength(1);
        expect(resets[0][1]).toEqual({ viewId: 7 });
    });
});
