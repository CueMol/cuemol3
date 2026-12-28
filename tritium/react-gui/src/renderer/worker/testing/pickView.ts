/**
 * @file worker/testing/pickView.ts
 * @description A fake view that answers the two-step hit test
 * (`hitTestRequest` / `hitTestResult`) and shows pick crosshairs, for the
 * services that act on a click in the viewport.
 */

import { vi, type Mock } from 'vitest';
import { fakeView, type FakeView, type FakeViewOptions } from './fakes';

export interface FakePickView extends FakeView {
    /** Queue the answers of the next hit tests, in order; a miss once it is empty. */
    setHits: (hits: (string | null)[]) => void;
    hitTestRequest: Mock<(x: number, y: number) => number>;
    hitTestResult: Mock<(req: number) => string | null>;
    getDrawObj: Mock<(name: string) => unknown>;
    /** What `getDrawObj` returns; `setEnabled` spies the writes to `enabled`. */
    drawObj: { append: Mock; setEnabled: Mock };
}

/** The JSON of a hit on a molecule's atom, as `hitTestResult` returns it. */
export function pickHit(overrides: Record<string, unknown> = {}): string {
    return JSON.stringify({
        objtype: 'MolCoord', obj_id: 1, obj_name: 'mol1',
        rend_id: 10, rend_name: 'ribbon1', rendtype: '*ribbon',
        atom_id: 42, sel: 'aid 42', message: 'ALA 10 CA',
        x: 1.0, y: 2.0, z: 3.0, occ: 1.0, bfac: 25.5,
        ...overrides,
    });
}

/** Create a fake view that can be clicked. */
export function fakePickView(opts: FakeViewOptions = {}): FakePickView {
    let queue: (string | null)[] = [];
    const setEnabled = vi.fn();
    const drawObj = {
        append: vi.fn(),
        setEnabled,
        set enabled(v: boolean) { setEnabled(v); },
    };
    return fakeView({
        ...opts,
        extra: {
            setHits: (hits: (string | null)[]) => { queue = [...hits]; },
            hitTestRequest: vi.fn(() => 1),
            hitTestResult: vi.fn(() => queue.shift() ?? null),
            getDrawObj: vi.fn(() => drawObj),
            invalidate: vi.fn(),
            drawObj,
            ...opts.extra,
        },
    }) as FakePickView;
}
