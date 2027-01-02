/**
 * @file worker/client/AsyncCueMol.ts
 * @description Renderer-thread facade over `WorkerTransport` + `EventSlots`. Exposes one async method per worker entry point used by
 * the renderer.
 *
 * All public methods are `async` (each call is one IPC round-trip). To
 * avoid chained `await` overhead, prefer writing a worker service that
 * does the work in one round-trip rather than calling many methods here
 * in sequence.
 */
import { ACTIONS_CHANGED_CHANNEL } from '@renderer/worker/shared/actionTypes';
import { ANIM_PROGRESS_CHANNEL } from '@renderer/worker/shared/animTypes';
import { APBS_PROGRESS_CHANNEL } from '@renderer/worker/shared/apbsTypes';
import type { PluginChannelName } from '@renderer/worker/shared/pluginCalls';
import { EDIT_REFUSED_CHANNEL, STREAM_PROGRESS_CHANNEL, type PushKey, type PushMap } from '@renderer/worker/shared/pushChannels';
import { RENDER_PROGRESS_CHANNEL } from '@renderer/worker/shared/renderTypes';
import { WINDOW_REQUEST_CHANNEL } from '@renderer/worker/shared/windowTypes';
import type { ElectronFileFilter } from '@shared/types/fileDialog';
import type { FileOpenOptions } from '@renderer/worker/shared/fileOpenTypes';
import type { HistoryStepResult } from '@renderer/worker/server/services/undo/historyStep';
import type { NewSceneInitialProps } from '@renderer/worker/shared/newSceneTypes';
import { type InvokeOptions,
    WorkerTransport,
    type LongTasksListener,
    type LongTasksSnapshot,
    type PluginChannelListener,
} from './WorkerTransport';
import { EventSlots } from './EventSlots';
import * as lifecycleApi from '@renderer/worker/client/apis/lifecycleApi';
import * as viewApi from '@renderer/worker/client/apis/viewApi';
import * as inputApi from '@renderer/worker/client/apis/inputApi';
import * as fileApi from '@renderer/worker/client/apis/fileApi';
import * as editApi from '@renderer/worker/client/apis/editApi';
import type { GetCompatibleRendererNamesResult } from '@renderer/worker/server/services/file/getCompatibleRendererNames';
import type { GetMtzColumnInfoResult } from '@renderer/worker/server/services/map/map.service';
import type { GetReaderDefaultOptionsResult } from '@renderer/worker/server/services/file/getReaderDefaultOptions';
import type { LoadObjectResult } from '@renderer/worker/server/services/file/loadObject';
import type { LoadSceneResult } from '@renderer/worker/server/services/file/loadScene';
import type {
    ServiceArgs,
    ServiceKey,
    ServiceResult,
} from '@renderer/worker/shared/calls';

const log = console;

type PushListener<K extends PushKey> = (payload: PushMap[K]) => void;

/**
 * Renderer-thread facade. One instance per renderer process; constructed
 * via `new AsyncCueMol()` in `createAndInitCueMol.ts`.
 */
export class AsyncCueMol {
    private _transport: WorkerTransport;
    private _slots: EventSlots;

    /** Construct the transport and the slot table. */
    constructor() {
        this._slots = new EventSlots();
        this._transport = new WorkerTransport({
            onEventNotify: (args) => this._slots.notify(...args),
        });
    }

    // --- Transport facade ---

    /** Whether at least one tracked call is currently in flight. */
    isBusy(): boolean { return this._transport.isBusy(); }

    /** Subscribe to busy-state edges. Returns an unsubscribe function. */
    subscribeBusy(cb: (busy: boolean) => void): () => void { return this._transport.subscribeBusy(cb); }

    /** The oldest pending call that reported a long task, and how many did. */
    getLongTasks(): LongTasksSnapshot { return this._transport.getLongTasks(); }

    /** Subscribe to long-task changes (see `WorkerTransport.subscribeLongTasks`). */
    subscribeLongTasks(cb: LongTasksListener): () => void { return this._transport.subscribeLongTasks(cb); }

    /** Subscribe to `stream-progress` push messages. */
    subscribeStreamProgress(cb: PushListener<typeof STREAM_PROGRESS_CHANNEL>): () => void {
        return this._transport.subscribe(STREAM_PROGRESS_CHANNEL, cb);
    }

    /** Subscribe to `render-progress` push messages from `renderJob`. */
    subscribeRenderProgress(cb: PushListener<typeof RENDER_PROGRESS_CHANNEL>): () => void {
        return this._transport.subscribe(RENDER_PROGRESS_CHANNEL, cb);
    }

    /** Subscribe to `anim-progress` push messages during playback. */
    subscribeAnimProgress(cb: PushListener<typeof ANIM_PROGRESS_CHANNEL>): () => void {
        return this._transport.subscribe(ANIM_PROGRESS_CHANNEL, cb);
    }

    /** Subscribe to `actions-changed`: a scene's undo steps changed (payload: its uid). */
    subscribeActionsChanged(cb: PushListener<typeof ACTIONS_CHANGED_CHANNEL>): () => void {
        return this._transport.subscribe(ACTIONS_CHANGED_CHANNEL, cb);
    }

    /** Subscribe to `edit-refused`: a GUI edit was not made because an action holds the scene (payload: its uid). */
    subscribeEditRefused(cb: PushListener<typeof EDIT_REFUSED_CHANNEL>): () => void {
        return this._transport.subscribe(EDIT_REFUSED_CHANNEL, cb);
    }

    /** Subscribe to `window-request`: an op asking the window for a scene tab action. */
    subscribeWindowRequests(cb: PushListener<typeof WINDOW_REQUEST_CHANNEL>): () => void {
        return this._transport.subscribe(WINDOW_REQUEST_CHANNEL, cb);
    }

    /** Subscribe to `apbs-progress` push messages from `calcApbsPot`. */
    subscribeApbsProgress(cb: PushListener<typeof APBS_PROGRESS_CHANNEL>): () => void {
        return this._transport.subscribe(APBS_PROGRESS_CHANNEL, cb);
    }

    /**
     * Subscribe to a plugin push channel (`plugin-channel.<id>.<name>`).
     *
     * Prefer the plugin's own `definePluginChannel` client, which types the
     * payload against that plugin's contract.
     */
    subscribePluginChannel(channel: PluginChannelName, cb: PluginChannelListener): () => void {
        return this._transport.subscribe(channel, cb);
    }

    /** Call a worker service (`ServiceMap` entry). */
    invokeService<K extends ServiceKey>(
        name: K,
        args: ServiceArgs<K>,
        opts?: InvokeOptions,
    ): Promise<ServiceResult<K>> {
        return this._transport.invokeService(name, args, opts);
    }

    /**
     * Call a plugin-contributed worker service.
     *
     * Prefer the plugin's own `definePluginServices` client, which types the
     * args and result against that plugin's call contract.
     */
    invokePluginService(
        pluginId: string,
        name: string,
        args: unknown,
        opts?: InvokeOptions,
    ): Promise<unknown> {
        return this._transport.invokePluginService(pluginId, name, args, opts);
    }

    // --- Event subscription ---

    /**
     * Register a worker-side event listener and remember the slot id.
     *
     * @param aCatStr - Category string (`'log'` for log events, `''` for
     *   source-uid match).
     * @param aSrcType - Source-type bitmask (OR-combine `SEM_*` constants).
     * @param aEvtType - Event-type filter (`SEM_ANY` for any).
     * @param aSrcID - Source uid scope (`scene.uid`, or `SEM_ANY` for
     *   global).
     * @param aObs - Observer: function `(args) => void` or object with
     *   `notify(args)`.
     * @returns The slot id; pass to {@link removeEventListener} for
     *   cleanup.
     * @remarks Forgetting cleanup leaks listeners across scene switches
     *   and causes ghost handlers to fire on stale state. See "CueMol
     *   event framework" in `tritium/CLAUDE.md`.
     */
    async addEventListener(
        aCatStr: string, aSrcType: number, aEvtType: number, aSrcID: number, aObs: any,
    ): Promise<number> {
        const [slot_id]: [number, any] = await this._transport.invokeWorker(
            'addEventListener', aCatStr, aSrcType, aEvtType, aSrcID,
        ) as [number, any];
        log.info("event listener registered: <" + aCatStr + ">, id=" + slot_id);
        this._slots.register(slot_id, aObs);
        return slot_id;
    }

    /**
     * Remove a previously-registered event listener.
     *
     * @param nID - Slot id returned by {@link addEventListener}.
     */
    async removeEventListener(nID: number): Promise<void> {
        await this._transport.invokeWorker('removeEventListener', nID);
        this._slots.unregister(nID);
        log.info("EventManager, unload slot: " + nID);
    }

    // --- Lifecycle ---

    /** Boot the worker-side CueMol runtime by loading `sysconfig.xml`. */
    initCueMol(sysConfigPath?: string): Promise<void> { return lifecycleApi.initCueMol(this._transport, sysConfigPath); }

    /** Apply a user style sheet to the running scene manager. */
    loadUserStyle(userStylePath?: string): Promise<boolean> { return lifecycleApi.loadUserStyle(this._transport, userStylePath); }
    loadDotStyles(paths: string[]): Promise<number> { return lifecycleApi.loadDotStyles(this._transport, paths); }
    loadDotToppar(paths: string[]): Promise<number> { return lifecycleApi.loadDotToppar(this._transport, paths); }
    loadDotScripts(dir: string): Promise<number> { return lifecycleApi.loadDotScripts(this._transport, dir); }

    /** Persist the "user" style set to disk (called on window close). */
    saveUserStyle(userStylePath: string): Promise<boolean> { return lifecycleApi.saveUserStyle(this._transport, userStylePath); }

    /** Switch the renderer's view-input style (mouse-button bindings). */
    setViewInputConfigStyle(styleName: string): Promise<boolean> { return lifecycleApi.setViewInputConfigStyle(this._transport, styleName); }

    /** Shut down the worker and terminate the underlying handle. */
    terminateWorker(): Promise<void> { return lifecycleApi.terminateWorker(this._transport); }

    /** Fetch app `{ version, build }` metadata from the worker. */
    getAppInfo(): Promise<{ version: string; build: string }> { return lifecycleApi.getAppInfo(this._transport); }

    // --- View lifecycle ---

    /**
     * Transfer canvas control to the worker and bind it to a view.
     *
     * @remarks One-shot per canvas element: `transferControlToOffscreen()`
     *   may be called only once. Use {@link addView} for additional view
     *   tabs on the already-bound canvas.
     */
    bindCanvas(canvas: any, view_id: number, dpr: number, width: number, height: number): Promise<any[]> {
        return viewApi.bindCanvas(this._transport, canvas, view_id, dpr, width, height);
    }

    /** Attach a new view to the already-bound OffscreenCanvas. */
    addView(view_id: number, dpr: number): Promise<boolean> { return viewApi.addView(this._transport, view_id, dpr); }

    /** Make `view_id` the currently rendered view. */
    activateView(view_id: number): Promise<void> { return viewApi.activateView(this._transport, view_id); }

    /** Stop the view loop and remove the view from `bound_views`. */
    removeView(view_id: number): Promise<void> { return viewApi.removeView(this._transport, view_id); }

    /** Notify the worker that a view's canvas was resized. */
    resized(view_id: number, w: number, h: number, dpr: number): void { viewApi.resized(this._transport, view_id, w, h, dpr); }

    // --- Input events (fire-and-forget) ---

    /** Forward a mouse event to the worker. */
    onMouseEvent(view_id: number, method: string, event: any): void { inputApi.onMouseEvent(this._transport, view_id, method, event); }

    /** Forward a wheel event to the worker. */
    onWheelEvent(view_id: number, event: any): void { inputApi.onWheelEvent(this._transport, view_id, event); }

    /** Forward a trackpad gesture to the worker. */
    onGestureEvent(view_id: number, axisID: number, delta: number, event?: any): void {
        inputApi.onGestureEvent(this._transport, view_id, axisID, delta, event);
    }

    // --- File operations ---

    /** Ask which renderer types are compatible with `filePath`. */
    getCompatibleRendererNames(filePath: string, readerName?: string, contentFirst = false): Promise<GetCompatibleRendererNamesResult> {
        return fileApi.getCompatibleRendererNames(this._transport, filePath, readerName, contentFirst);
    }

    /** Read MTZ column labels + resolution range for the file-open dialog. */
    getMtzColumnInfo(filePath: string): Promise<GetMtzColumnInfoResult> {
        return fileApi.getMtzColumnInfo(this._transport, filePath);
    }

    /** Read an ObjReader's option-property defaults (C++ source of truth). */
    getReaderDefaultOptions(nickname: string): Promise<GetReaderDefaultOptionsResult> {
        return fileApi.getReaderDefaultOptions(this._transport, nickname);
    }

    /**
     * Fetch open-dialog filters for the given file-category id.
     *
     * @param opts - `includeTrajReaders` keeps `*.dcd` / `*.xtc` / `*.trr` /
     *   AMBER NetCDF in the list. The open dialog omits them (they cannot be
     *   opened on their own); the drop classifier asks for them so a dropped
     *   trajectory is recognised rather than rejected outright.
     */
    getOpenFilters(catId: number, opts?: { includeTrajReaders?: boolean }): Promise<ElectronFileFilter[]> { return fileApi.getOpenFilters(this._transport, catId, opts); }

    /** Create a new scene + default view on the worker side. */
    createNewSceneAndView(dpr: number, name?: string, bindView?: boolean, initialProps?: NewSceneInitialProps): Promise<{ scene_uid: number; view_uid: number; scene_name: string; view_name: string } | null> {
        return fileApi.createNewSceneAndView(this._transport, dpr, name, bindView, initialProps);
    }

    /** Load a QSC scene file into an existing scene. */
    loadScene(filePath: string, scene_id: number): Promise<LoadSceneResult> { return fileApi.loadScene(this._transport, filePath, scene_id); }

    /**
     * Load an object (PDB / map / mesh / ...) into a scene.
     *
     * `contentFirst` toggles the reader-selection strategy on the C++
     * side: when true (e.g. file dialog had only catch-all filters
     * selected), every reader is content-sniffed and the extension is
     * ignored; when false (a specific filter was selected), the
     * extension narrows the candidate set first and sniff disambiguates
     * only when multiple readers share the extension.
     *
     * `maxSniffBytes` is the ceiling of the escalating sniff byte budget
     * (0 / undefined = DEFAULT_SNIFF_CAP, see worker/shared/sniffConfig.ts).
     */
    loadObject(filePath: string, scene_id: number, options: FileOpenOptions,
               contentFirst = false, maxSniffBytes?: number, readerName?: string): Promise<LoadObjectResult> {
        return fileApi.loadObject(this._transport, filePath, scene_id, options,
                                  contentFirst, maxSniffBytes, readerName);
    }

    // --- Edit ---

    /** Undo `depth + 1` transactions on a scene; a failure names the step that failed. */
    undo(scene_id: number, depth = 0): Promise<HistoryStepResult> { return editApi.undo(this._transport, scene_id, depth); }

    /** Redo the most recently undone transaction. */
    redo(scene_id: number, depth = 0): Promise<HistoryStepResult> { return editApi.redo(this._transport, scene_id, depth); }
}
