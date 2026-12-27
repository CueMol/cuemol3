/**
 * @file worker/server/services/view/deviceLoss.ts
 * @description A diagnostic: lose the 3D view's GPU device and have it
 * restored, as a driver reset or a restart of the GPU process does.
 *
 * It exists so that the recovery can be exercised (the picture check does):
 * a real loss cannot be had on demand. Nothing in the UI calls it.
 */
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';

export type SimulateDeviceLossResult =
    | { ok: true; lost: boolean }
    | { ok: false; error: string };

/** `lost` is false when the host has no device to lose, or cannot simulate it. */
export async function simulateDeviceLoss(ctx: WorkerContext): Promise<SimulateDeviceLossResult> {
    try {
        return { ok: true, lost: await ctx.svc.simulateDeviceLoss() };
    } catch (e) {
        return { ok: false, error: String(e) };
    }
}
