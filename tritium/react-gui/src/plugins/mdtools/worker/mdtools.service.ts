/**
 * @file plugins/mdtools/worker/mdtools.service.ts
 * @description The MD Tools plugin's worker services: the registry entry.
 *
 * Found by the plugin glob in `worker/server/services/serviceModules.ts` and registered
 * under `plugin.mdtools.<name>`, which is why these names are absent from
 * `ServiceMap`. The renderer half calls them through the typed client in
 * `../calls.ts`.
 *
 * The C++ side (src/modules/mdtools) is always loaded, so these services keep
 * working whether or not the plugin is enabled -- only the UI that reaches
 * them disappears. The same holds for the ops registered here: the console,
 * MCP clients and the AI agent reach trajectories either way.
 */

import { registerPluginOps } from '@renderer/worker/server/plugin-api/catalog';
import { TRAJ_OPS } from './trajOps';

import { attachTrajectory, listAttachTargets } from './attachTrajectory';
import { getTrajectoryRendererInfo } from './getTrajectoryRendererInfo';
import { loadTrajectory } from './loadTrajectory';
import {
    appendTrajectoryBlock,
    getTrajectoryState,
    moveTrajectoryBlock,
    removeTrajectoryBlock,
    setTrajectoryFrame,
} from './trajectory';

/** Add the trajectory ops to the catalogue. */
export function register(): void {
    registerPluginOps('mdtools', TRAJ_OPS);
}

export const services = {
    loadTrajectory,
    getTrajectoryRendererInfo,
    getTrajectoryState,
    setTrajectoryFrame,
    appendTrajectoryBlock,
    removeTrajectoryBlock,
    moveTrajectoryBlock,
    listAttachTargets,
    attachTrajectory,
};

export type * from './attachTrajectory';
export type * from './getTrajectoryRendererInfo';
export type * from './loadTrajectory';
export type * from './trajectory';
