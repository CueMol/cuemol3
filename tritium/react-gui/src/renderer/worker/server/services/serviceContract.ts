/**
 * @file worker/server/services/serviceContract.ts
 * @description Compile-time check that the services installed are the ones `ServiceMap` declares.
 *
 * Each `*.service.ts` checks its own functions with `satisfies ServiceTable`.
 * What no single module can see is a declared service that none of them has, so
 * the modules are added up here. Types only: nothing imports this file, and a
 * module missing from the list shows up as its services missing.
 */

import type { ServiceKey } from '@renderer/worker/shared/calls';
import type { services as actions } from './actions/actions.service';
import type { services as anim } from './anim/anim.service';
import type { services as apbs } from './apbs/apbs.service';
import type { services as app } from './app/app.service';
import type { services as camera } from './camera/camera.service';
import type { services as clipboard } from './clipboard/clipboard.service';
import type { services as colorPicker } from './colorPicker.service';
import type { services as coloring } from './coloring/coloring.service';
import type { services as file } from './file/file.service';
import type { services as map } from './map/map.service';
import type { services as molops } from './molops/molops.service';
import type { services as morph } from './morph/morph.service';
import type { services as navi } from './navi/navi.service';
import type { services as props } from './props/props.service';
import type { services as rend } from './rend/rend.service';
import type { services as renderSettings } from './renderSettings/renderSettings.service';
import type { services as renderJob } from './renderjob/renderJob.service';
import type { services as scene } from './scene/scene.service';
import type { services as sceneTree } from './sceneTree/sceneTree.service';
import type { services as select } from './select/select.service';
import type { services as style } from './style/style.service';
import type { services as undo } from './undo/undo.service';
import type { services as view } from './view/view.service';
import type { services as window } from './window/window.service';

type Installed =
    | keyof typeof actions
    | keyof typeof anim
    | keyof typeof apbs
    | keyof typeof app
    | keyof typeof camera
    | keyof typeof clipboard
    | keyof typeof colorPicker
    | keyof typeof coloring
    | keyof typeof file
    | keyof typeof map
    | keyof typeof molops
    | keyof typeof morph
    | keyof typeof navi
    | keyof typeof props
    | keyof typeof rend
    | keyof typeof renderSettings
    | keyof typeof renderJob
    | keyof typeof scene
    | keyof typeof sceneTree
    | keyof typeof select
    | keyof typeof style
    | keyof typeof undo
    | keyof typeof view
    | keyof typeof window;

/** Names the services that are declared but not installed; `satisfies` already rejects the reverse. */
type AllInstalled<Missing extends never> = Missing;
export type ServiceContract = AllInstalled<Exclude<ServiceKey, Installed>>;
