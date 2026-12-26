// Runs in Web Worker thread. Wrappers are sync (no await on C++ wrappers).
import { fail, type Result } from '@renderer/worker/shared/result';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { makeSel } from '@renderer/worker/server/services/helpers/makeSel';

export interface ValidateSelectionArgs {
    selStr: string;
    sceneId: number;
}

export type ValidateSelectionResult = Result;

export function validateSelection(ctx: WorkerContext, args: ValidateSelectionArgs): ValidateSelectionResult {
    const sel = makeSel(ctx, args.selStr, args.sceneId);
    return sel !== null ? { ok: true } : fail('invalid selection', 'invalid-args');
}
