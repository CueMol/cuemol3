// Runs in Web Worker thread. Wrappers are sync (no await on C++ wrappers).
//
// Phase: panel.workspace.ctxmenu.renderer -- "Change sel" submenu.
//
// Mirrors UXP `ws.setRendSel` in `workspace_panel_molsel.js`. The renderer
// keeps its own `sel` (used to restrict display) which is independent of
// the parent mol's UI selection. This service rebinds that `rend.sel`
// either to the mol's current selection ('current') or to a fresh
// compiled SelCommand for one of the canned predicates.

import { fail, failFrom, type Result } from '@renderer/worker/shared/result';
import type { Renderer } from '@cuemol/core/src/wrappers/Renderer';
import type { MolCoord } from '@cuemol/core/src/wrappers/MolCoord';
import type { MolSelection } from '@cuemol/core/src/wrappers/MolSelection';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import type { ChangeRendSelKind } from '@shared/types/sceneCtxMenu';
import { makeSel } from '@renderer/worker/server/services/helpers/makeSel';
import { undoTxnResult } from '../withUndoTxn';
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver';
import { recordOp } from '@renderer/worker/server/actions/serviceOps';
import { asMolRenderer, asMolSelectionOrNull } from '@renderer/worker/server/services/helpers/wrapperCast';

export interface SetRendererSelectionArgs {
    sceneId: number;
    rendId: number;
    selKind: ChangeRendSelKind;
}

export type SetRendererSelectionResult = Result<{
    /** The expression bound to `rend.sel` (for the selection history). */
    selStr?: string;
}>;

// Selection strings for the non-'current' kinds. 'ligand' is the inverse
// of the standard biopolymer / solvent predicates, matching UXP XUL.
const SEL_STRINGS: Record<Exclude<ChangeRendSelKind, 'current'>, string> = {
    all: '*',
    protein: 'protein',
    nucleic: 'nucleic',
    water: 'water',
    ligand: '!protein & !nucleic & !water',
    sugar: 'sugar',
};

function hasSelProp(obj: unknown): boolean {
    return obj != null && 'sel' in (obj as Record<string, unknown>);
}

export function setRendererSelection(
    ctx: WorkerContext,
    args: SetRendererSelectionArgs,
): SetRendererSelectionResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const rend = scene.getRenderer(args.rendId) as Renderer | null;
    if (!rend) return fail('renderer not found', 'not-found');
    if (!hasSelProp(rend)) return fail('this renderer has no selection', 'unsupported');

    let mol: MolCoord | null = null;
    try {
        mol = rend.getClientObj() as MolCoord | null;
    } catch (e) {
        return failFrom(e);
    }
    if (!mol || !hasSelProp(mol)) return fail('the renderer does not draw a molecule', 'unsupported');

    let sel: MolSelection | null;
    let selStr: string;
    if (args.selKind === 'current') {
        try {
            sel = mol.sel ?? null;
            selStr = sel ? String(sel.toString()) : '';
        } catch {
            sel = null;
            selStr = '';
        }
    } else {
        selStr = SEL_STRINGS[args.selKind];
        sel = asMolSelectionOrNull(makeSel(ctx, selStr, scene.uid));
    }
    if (!sel) return fail('invalid or empty selection', 'invalid-args');

    return undoTxnResult(scene, 'Set renderer sel', () => {
        // An empty text (no current selection) has no expression to replay.
        if (selStr !== '') {
            recordOp(ctx, scene.uid, 'set_renderer_selection', { rendId: args.rendId, selection: selStr }, ['rendId']);
        }
        asMolRenderer(rend).sel = sel as MolSelection;
        return { ok: true, selStr };
    });
}
