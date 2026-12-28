/**
 * @file worker/server/services/style/style.service.ts
 * @description Styles: the registry entry.
 *
 * Style sets are scene-scoped named property bundles. These read and edit
 * them, and move them between a scene and a file.
 */

import type { ServiceTable } from '@renderer/worker/shared/calls';
import { loadStyleSetFromFile, saveStyleSetToCurrentSrc, saveStyleSetToFile } from './styleFile';
import { createStyleSet, destroyStyleSet, toggleStyleSetReadOnly } from './styleOps';
import { listStyleSets } from './styleSetList';
import { getStyleSetContents, removeStyleSetColor, removeStyleSetSelection, removeStyleSetStyle, setStyleSetColor, setStyleSetSelection } from './styleSetEdit';

export const services = {
    loadStyleSetFromFile,
    saveStyleSetToFile,
    saveStyleSetToCurrentSrc,
    listStyleSets,
    createStyleSet,
    destroyStyleSet,
    toggleStyleSetReadOnly,
    getStyleSetContents,
    setStyleSetColor,
    removeStyleSetColor,
    setStyleSetSelection,
    removeStyleSetSelection,
    removeStyleSetStyle,
} satisfies ServiceTable;

export type * from './styleFile';
export type * from './styleOps';
export type * from './styleSetEdit';
export type * from './styleSetList';
