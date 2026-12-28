/**
 * @file worker/shared/calls/index.ts
 * @description Typed contract for the renderer <-> Web Worker boundary.
 *
 * Two categories of calls flow over the same wire (`postMessage` with
 * `[method, seqno, ...args]`) but have distinct dispatch semantics on the
 * worker side; we mirror that split with two maps:
 *
 *   - ServiceMap  -> business-logic services registered via `register(name, fn)`.
 *                   Wire form: `invokeService(name, args)`. Worker side:
 *                   `fn(ctx, args[0])` (single-arg).
 *   - MethodMap   -> infrastructure / hot-path methods declared in
 *                   `WorkerService._methods`. Wire form:
 *                   `invokeMethod(name, ...positional)`. Worker side:
 *                   `fn.apply(this, args)` (variadic).
 *
 * `ServiceMap` is assembled from one slice per domain (`./scene`, `./anim`,
 * ...) so that adding a service touches only its own domain's file instead of
 * the one file every domain shares. Two keys with the same name in different
 * slices is a compile error here (`extends` cannot merge conflicting members),
 * and `server/services/serviceContract.ts` checks that every key is installed.
 *
 * Adding a service: add a row to the right slice, then implement
 * it on the worker side. Type-checking flows from here outward.
 */

import type { AppCalls } from './app'
import type { SceneCalls } from './scene'
import type { UndoCalls } from './undo'
import type { SceneTreeCalls } from './sceneTree'
import type { PropsCalls } from './props'
import type { FileCalls } from './file'
import type { RenderCalls } from './render'
import type { ViewCalls } from './view'
import type { ColorCalls } from './color'
import type { ColoringCalls } from './coloring'
import type { RendCalls } from './rend'
import type { StyleCalls } from './style'
import type { CameraCalls } from './camera'
import type { SelectCalls } from './select'
import type { NaviCalls } from './navi'
import type { MolopsCalls } from './molops'
import type { ApbsCalls } from './apbs'
import type { MapCalls } from './map'
import type { AnimCalls } from './anim'
import type { MorphCalls } from './morph'
import type { ActionsCalls } from './actions'
import type { WindowCallsSlice } from './window'

export * from './methods'
export type { AppCalls, SceneCalls, UndoCalls, SceneTreeCalls, PropsCalls, FileCalls, RenderCalls, ViewCalls, ColorCalls, ColoringCalls, RendCalls, StyleCalls, CameraCalls, SelectCalls, NaviCalls, MolopsCalls, ApbsCalls, MapCalls, AnimCalls, MorphCalls, ActionsCalls, WindowCallsSlice }

import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

export interface ServiceMap
  extends AppCalls,
    SceneCalls,
    UndoCalls,
    SceneTreeCalls,
    PropsCalls,
    FileCalls,
    RenderCalls,
    ViewCalls,
    ColorCalls,
    ColoringCalls,
    RendCalls,
    StyleCalls,
    CameraCalls,
    SelectCalls,
    NaviCalls,
    MolopsCalls,
    ApbsCalls,
    MapCalls,
    AnimCalls,
    MorphCalls,
    ActionsCalls,
    WindowCallsSlice {}

export type ServiceKey = keyof ServiceMap
export type ServiceArgs<K extends ServiceKey> = ServiceMap[K]['args']
export type ServiceResult<K extends ServiceKey> = ServiceMap[K]['result']

/** Worker-side service implementation signature. */
export type ServiceFn<K extends ServiceKey> = (
  ctx: WorkerContext,
  args: ServiceArgs<K>,
) => ServiceResult<K> | Promise<ServiceResult<K>>

/**
 * What a service module exports as `services`. Each one says
 * `satisfies ServiceTable`, which checks its names, arguments and results
 * against {@link ServiceMap}.
 */
export type ServiceTable = { [K in ServiceKey]?: ServiceFn<K> }
