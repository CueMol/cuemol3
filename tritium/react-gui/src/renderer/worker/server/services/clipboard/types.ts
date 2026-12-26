/**
 * @file worker/server/services/clipboard/types.ts
 * @description Argument and result shapes for copy and paste.
 */

import type { Result } from '@renderer/worker/shared/result';

export type ClipboardKind = 'object' | 'renderer' | 'style' | 'camera' | 'anim';

/**
 * XML payload shape for kind 'renderer'. 'single' is one renderer
 * serialized with toXML; 'rendArray' is a renderer array serialized with
 * rendGrpToXML / arrayToXML (UXP clipboard type "qscrendary" -- element 0
 * of the restored array is the source group name). The clipboard kind
 * stays 'renderer' for both so ctxmenu Paste gating matches UXP
 * (qscrend | qscrendary enable the same item).
 */
export type ClipboardForm = 'single' | 'rendArray';

export interface CopyNodeArgs {
    sceneId: number;
    nodeId: number;
    /** 'anim': an animation element, `nodeId` being its uid. */
    nodeType: 'object' | 'renderer' | 'rendGroup' | 'style' | 'camera' | 'anim';
    /**
     * Style scope id (0 for global, scene.uid for scene-local). Required
     * when `nodeType === 'style'`; the renderer reads it from the tree
     * node's `styleInfo.scopeId` and forwards it. Ignored for other types.
     */
    scopeId?: number;
    /**
     * Camera name. Required when `nodeType === 'camera'` because cameras
     * are keyed by name at the Scene API level (the tree-row id for
     * cameras is a synthesised negative integer with no C++ meaning).
     * Ignored for other types.
     */
    cameraName?: string;
}

export type CopyNodeResult = Result<{
    /** What was serialized (renderer for both renderer and rendGroup). */
    kind: ClipboardKind;
    /** Payload shape; 'single' for everything but a group copy. */
    form?: ClipboardForm;
    /** Serialized XML bytes, for the caller to put on the clipboard. */
    bytes: Uint8Array;
}>;

/**
 * The pasted node's name comes from the XML itself (the restored object's
 * `name`), never from the caller: the legacy Windows clipboard format has
 * nowhere to carry a name, and the same code has to serve both formats.
 */
export interface PasteNodeArgs {
    sceneId: number;
    /** What the payload holds, from the clipboard read. */
    kind: ClipboardKind;
    /** Serialized XML bytes to restore. */
    bytes: Uint8Array;
    /** Payload shape; defaults to 'single'. */
    form?: ClipboardForm;
    /** When pasting a renderer onto an object row, the object's uid. */
    targetObjId?: number;
    /**
     * When pasting a renderer onto a rendgroup row, the group's uid. The
     * worker resolves the group's parent mol via `group.getClientObj()`
     * and sets `rend.group = group.name` so the new renderer appears
     * under the group. Mutually exclusive with `targetObjId`.
     */
    targetGroupId?: number;
    /**
     * For an animation element: the strip index to insert before (absent or
     * past the end appends).
     */
    insertIndex?: number;
    /** For an animation element: the view that seeds the start camera when the scene has none. */
    viewId?: number;
}

export type PasteNodeResult = Result<{
    /** New uid of the pasted node, or null. */
    newId: number | null;
    /** Final name (after uniquification), or empty. */
    newName: string;
}>;

export interface CopyNodesArgs {
    sceneId: number;
    /** Tree-row ids of the selected nodes, in display order. */
    nodeIds: number[];
    /** Node type per id, positionally aligned with `nodeIds`. */
    nodeTypes: string[];
}

export type CopyNodesResult = Result<{
    kind: ClipboardKind;
    /** Always 'rendArray' when ok -- a multi copy is a renderer array. */
    form?: ClipboardForm;
    /** Serialized XML bytes, for the caller to put on the clipboard. */
    bytes: Uint8Array;
    /**
     * Why a copy was refused, so the caller can show UXP's alert text:
     * 'mixed' -- the selection spans more than one kind;
     * 'objectUnsupported' -- multiple objects, which UXP declines too.
     */
    reason?: 'mixed' | 'objectUnsupported' | 'nodeTypesMismatch';
}>;
