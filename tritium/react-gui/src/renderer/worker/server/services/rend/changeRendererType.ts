// Runs in Web Worker thread. Wrappers are sync (no await on C++ wrappers).
//
// panel.workspace.ctxmenu.renderer -- "Change type" submenu.
// Mirrors UXP `ws.chgRendType` (non-selection branch) in
// `workspace_panel.js`.
//
// The UXP *selection branch (converting a selection renderer into a
// real renderer via the new-renderer setup dialog) is deliberately
// out of scope here -- the submenu is hidden for synthetic renderers
// at gate time, so the worker only handles concrete-type conversions.

import { fail, type Result } from '@renderer/worker/shared/result';
import type { Renderer } from '@cuemol/core/src/wrappers/Renderer';
import type { Object as CueMolObject } from '@cuemol/core/src/wrappers/Object';
import type { LScrObject } from '@cuemol/core/src/wrappers/LScrObject';
import type { ByteArray } from '@cuemol/core/src/wrappers/ByteArray';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { getDefaultStyleName } from '@renderer/worker/server/services/helpers/getDefaultStyleName';
import { resolveMapKind } from '@renderer/worker/server/services/helpers/mapRendererStyles';
import { withUndoTxn } from '../withUndoTxn';
import { recordChangeRendererType } from '@renderer/worker/server/actions/serviceOps';
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver';
import { asRenderer } from '@renderer/worker/server/services/helpers/wrapperCast';

export interface ChangeRendererTypeArgs {
    sceneId: number;
    rendId: number;
    /** New renderer type, e.g. 'cartoon'. */
    newType: string;
}

export type ChangeRendererTypeResult = Result<{
    /** Uid of the new renderer on success. */
    newRendId?: number;
    /** Final name carried over from the old renderer. */
    newName?: string;
}>;

function getTypeName(rend: Renderer): string {
    try {
        return (rend as unknown as { type_name: string }).type_name ?? '';
    } catch {
        return '';
    }
}

function getUiOrder(rend: Renderer): number | null {
    try {
        const v = (rend as unknown as { ui_order: number }).ui_order;
        return typeof v === 'number' ? v : null;
    } catch {
        return null;
    }
}

/** UXP gate: hide for `*`-prefixed (except *selection which has its
 *  own conversion path we don't migrate here) plus atomintr / disorder. */
function isSyntheticType(name: string): boolean {
    return name.startsWith('*') || name === 'atomintr' || name === 'disorder';
}

export function changeRendererType(
    ctx: WorkerContext,
    args: ChangeRendererTypeArgs,
): ChangeRendererTypeResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const rend = scene.getRenderer(args.rendId) as Renderer | null;
    if (!rend) return fail('renderer not found', 'not-found');
    const obj = rend.getClientObj() as CueMolObject | null;
    if (!obj) return fail('object not found', 'not-found');

    const oldType = getTypeName(rend);
    if (!oldType) return fail('the renderer type could not be read', 'native');
    // Renderer.ui_order is (nopersist), so the toXML2/fromXML round-trip
    // below drops it. Capture it before the old renderer is destroyed.
    const savedUiOrder = getUiOrder(rend);
    if (isSyntheticType(oldType)) return fail('the type of this renderer cannot be changed', 'unsupported');
    if (!args.newType || isSyntheticType(args.newType)) return fail(`"${args.newType}" is not a renderer type`, 'invalid-args');
    if (args.newType === oldType) return fail('the renderer already has that type', 'invalid-args');

    // Serialize the existing renderer under the new type tag so its
    // common renderer state (sel, group, etc.) is carried over.
    const xml = ctx.strMgr.toXML2(rend as unknown as LScrObject, args.newType) as
        | ByteArray | null;
    if (!xml) return fail('the node could not be serialized', 'native');
    const restored = ctx.strMgr.fromXML(xml, args.sceneId) as LScrObject | null;
    if (!restored) return fail('the renderer could not be created', 'native');
    const newRend = asRenderer(restored);

    // Restore the display order dropped by the XML round-trip. A freshly
    // created renderer initialises ui_order to its (new, larger) uid, so
    // without this the renderer would sort to the end of the object's
    // list and visibly jump position on a type change.
    if (savedUiOrder !== null) {
        try {
            (newRend as unknown as { ui_order: number }).ui_order = savedUiOrder;
        } catch (e) {
            console.warn('copying ui_order to new renderer failed:', e);
        }
    }

    // Apply default-style preset for the new type (matches UXP
    // `setDefaultStyles`). This runs before attach so the initial
    // attach lands with the right look.
    try {
        newRend.applyStyles(getDefaultStyleName(args.newType, resolveMapKind(obj) ?? 'xtal'));
    } catch (e) {
        console.warn('applyStyles for new renderer type failed:', e);
    }

    let newRendId = -1;
    let newName = '';
    withUndoTxn(scene, 'Change rend type', () => {
        recordChangeRendererType(ctx, scene.uid, args.rendId, args.newType);
        obj.destroyRenderer(args.rendId);
        obj.attachRenderer(newRend);
        newRendId = (newRend as unknown as { uid: number }).uid ?? -1;
        try {
            newName = newRend.name ?? '';
        } catch {
            newName = '';
        }
    });

    if (newRendId < 0) return fail('the renderer could not be created', 'native');
    return { ok: true, newRendId, newName };
}
