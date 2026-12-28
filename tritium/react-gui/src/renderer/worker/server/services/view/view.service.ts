/**
 * @file worker/server/services/view/view.service.ts
 * @description Views: the registry entry.
 *
 * A view is a camera onto a scene plus how the user drives it: the
 * projection, the transform, the input parameters, and the label defaults
 * that new labels inherit.
 */

import type { ServiceTable } from '@renderer/worker/shared/calls';
import { simulateDeviceLoss } from './deviceLoss';
import { getLabelDefaults, setLabelDefaults } from './labelDefaults';
import { getViewInputParams, setGpuPickEnabled, setViewInputParams } from './viewInputParams';
import { getViewCenterMark, getViewProjection, setViewCenterMark, setViewProjection } from './viewProjection';
import { getViewXform, nudgeViewXform, rotateView, setViewXform, translateView } from './viewXform';

export const services = {
    getLabelDefaults,
    setLabelDefaults,
    getViewInputParams,
    setViewInputParams,
    setGpuPickEnabled,
    getViewProjection,
    setViewProjection,
    getViewCenterMark,
    setViewCenterMark,
    getViewXform,
    setViewXform,
    nudgeViewXform,
    rotateView,
    translateView,
    simulateDeviceLoss,
} satisfies ServiceTable;

export type * from './deviceLoss';
export type * from './labelDefaults';
export type * from './viewInputParams';
export type * from './viewProjection';
export type * from './viewXform';
