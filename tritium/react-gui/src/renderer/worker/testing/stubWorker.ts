/**
 * @file worker/testing/stubWorker.ts
 * @description A fake `Worker` global for tests of the renderer-side
 * transport: records what was posted and plays the worker's messages.
 */

import { vi, type Mock } from 'vitest';

/** One message posted to the worker: `[method, seqno, ...args]`. */
export interface SentMessage {
    method: string;
    seqno: number;
    args: unknown[];
}

export interface StubbedWorker {
    onmessage: ((ev: MessageEvent) => unknown) | null;
    onerror: ((ev: ErrorEvent) => unknown) | null;
    onmessageerror: ((ev: MessageEvent) => unknown) | null;
    postMessage: Mock;
    terminate: Mock;
    /** The messages posted so far, in order. */
    sent: () => SentMessage[];
    /** The last message posted. */
    lastSent: () => SentMessage;
    /** Deliver a message from the worker. */
    receive: (data: unknown[]) => void;
    /** Reply to a posted message. */
    respond: (to: SentMessage, ok: boolean, ...result: unknown[]) => void;
}

/**
 * Install a `Worker` global whose constructor returns the stub.
 *
 * Call it before the transport is created, and `vi.unstubAllGlobals()` after
 * the test.
 */
export function stubWorker(): StubbedWorker {
    const worker: StubbedWorker = {
        onmessage: null,
        onerror: null,
        onmessageerror: null,
        postMessage: vi.fn(),
        terminate: vi.fn(),
        sent: () => worker.postMessage.mock.calls.map(([payload]) => {
            const [method, seqno, ...args] = payload as [string, number, ...unknown[]];
            return { method, seqno, args };
        }),
        lastSent: () => {
            const last = worker.sent().at(-1);
            if (!last) throw new Error('stubWorker: nothing was posted to the worker');
            return last;
        },
        receive: (data) => { worker.onmessage?.({ data } as MessageEvent); },
        respond: (to, ok, ...result) => worker.receive([to.method, to.seqno, ok, ...result]),
    };
    vi.stubGlobal('Worker', function Worker() { return worker; });
    return worker;
}
