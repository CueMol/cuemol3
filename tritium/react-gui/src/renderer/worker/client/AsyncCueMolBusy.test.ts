import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock core wrappers to prevent @cuemol/core/src/wrappers/Object.ts from
// overriding the global Object (causing "Object.defineProperty is not a function")
vi.mock("@cuemol/core/src/wrappers/wrapper-loader", () => ({ wrapper_map: {} }));
vi.mock("@cuemol/core/src/BaseWrapper", () => ({
    BaseWrapper: class { constructor() {} },
}));

import { AsyncCueMol } from "@renderer/worker/client/AsyncCueMol";
import { stubWorker, type StubbedWorker } from "@renderer/worker/testing";

describe("AsyncCueMol - busy tracking", () => {
    let cm: AsyncCueMol;
    let worker: StubbedWorker;

    beforeEach(() => {
        worker = stubWorker();
        cm = new AsyncCueMol();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("invokeService with { quiet: true } is not counted as busy and still resolves", async () => {
        const promise = cm.invokeService("naviHover" as any, { viewId: 1, x: 0, y: 0 } as any, { quiet: true });
        expect(cm.isBusy()).toBe(false);
        const sent = worker.lastSent();
        expect(sent.method).toBe("naviHover");
        worker.respond(sent, true, { hit: true, message: "M" });
        await expect(promise).resolves.toEqual({ hit: true, message: "M" });
        expect(cm.isBusy()).toBe(false);
    });

    it("isBusy() returns false after worker responds with failure", async () => {
        const promise = cm.invokeService("testMethod" as any, {} as any).catch(() => {});
        worker.respond(worker.lastSent(), false, "error message");
        await promise;
        expect(cm.isBusy()).toBe(false);
    });

    it("stays busy until the last of multiple concurrent requests completes, telling subscribers only at the two edges", async () => {
        expect(cm.isBusy()).toBe(false);
        const listener = vi.fn();
        cm.subscribeBusy(listener);
        const p1 = cm.invokeService("method1" as any, {} as any);
        const p2 = cm.invokeService("method2" as any, {} as any);
        const [sent1, sent2] = worker.sent();

        expect(cm.isBusy()).toBe(true);

        worker.respond(sent1, true);
        await p1;
        expect(cm.isBusy()).toBe(true); // still one pending

        worker.respond(sent2, true);
        await p2;
        expect(cm.isBusy()).toBe(false);
        // true on the first request only (0 -> 1), false when the last one ends.
        expect(listener.mock.calls).toEqual([[true], [false]]);
    });

    it("unsubscribe stops the callback from being called", () => {
        const listener = vi.fn();
        const unsubscribe = cm.subscribeBusy(listener);
        unsubscribe();

        void cm.invokeService("testMethod" as any, {} as any);
        expect(listener).not.toHaveBeenCalled();
    });
});
