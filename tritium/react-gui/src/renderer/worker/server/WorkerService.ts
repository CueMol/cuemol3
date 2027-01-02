// NOTE: @cuemol/core is externalized in the Vite worker build (see
// react-gui/electron.vite.config.ts) so that the native addon is loaded
// via require() at runtime rather than bundled by Vite.
import { NO_REPLY_SEQ } from '../shared/protocol';
import { getModule } from '@cuemol/core';
import { CueMol } from '@cuemol/core/src/cuemol';
import type { CueMolInternal } from '@cuemol/core/src/interfaces';
import { NULL_VIEW_HOST, type CreateViewHost, type ViewHost } from './types/ViewHost';
import type { SceneManager } from '@cuemol/core/src/wrappers/SceneManager';
import type { Scene } from '@cuemol/core/src/wrappers/Scene';
import type { CmdMgr } from '@cuemol/core/src/wrappers/CmdMgr';
import type { StreamManager } from '@cuemol/core/src/wrappers/StreamManager';
import type { ScrEventManager } from '@cuemol/core/src/wrappers/ScrEventManager';
import type { GUIView } from '@cuemol/core/src/wrappers/GUIView';
import type { StyleManager } from '@cuemol/core/src/wrappers/StyleManager';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import {
    TASK_PROGRESS_CHANNEL,
    type TaskProgressMessage,
    type TaskState,
} from '@renderer/worker/shared/taskProgress';
import {
    handleMouseDown,
    handleMouseUp,
    handleMouseMove,
    handleGesture,
    handleWheel,
} from './inputEvents';
import {
    loadUserStyle as loadUserStyleImpl,
    loadDotStyles as loadDotStylesImpl,
    loadDotToppar as loadDotTopparImpl,
    markBundledStylesReadOnly,
    saveUserStyle as saveUserStyleImpl,
    setViewInputConfigStyle as setViewInputConfigStyleImpl,
    registerWorkerEventListener,
} from './workerLifecycle';

import type {
    MethodKey,
    ServiceFn,
    ServiceKey,
} from '@renderer/worker/shared/calls';
import { forgetAnimProgress, pauseInactivePlayback, pumpAnimProgress } from '@renderer/worker/server/services/anim/anim.service';
import { isSceneBeingRendered } from '@renderer/worker/server/services/renderjob/renderJob.service';
import { hasPython } from '@renderer/worker/server/services/python/pythonBridge';
import { loadUserScripts } from '@renderer/worker/server/services/python/userScripts';
import { onActionsChanged } from '@renderer/worker/server/actions/actionLog';
import { asGuiCall, setEditRefusedListener } from '@renderer/worker/server/actions/guiEdit';
import { EDIT_REFUSED_CHANNEL, type PushKey, type PushMap } from '@renderer/worker/shared/pushChannels';
import type { PluginChannelName } from '@renderer/worker/shared/pluginCalls';
import { ACTIONS_CHANGED_CHANNEL } from '@renderer/worker/shared/actionTypes';

// import { createLogger } from '@cuemol/core/src/logger';
// const log = createLogger(import.meta.url);
const log = console;

/** Erased dispatch-table value types (per-key types are enforced by the maps). */
type AnyMethodFn = (...args: any[]) => any;
type AnyServiceFn = (ctx: WorkerContext, args: any) => any | Promise<any>;

/**
 * Worker-thread RPC coordinator.
 *
 * Owns the two dispatch tables and the `invoke()` entry point. The actual
 * method implementations live in sibling modules:
 *   - `inputEvents.ts`      -- pointer / wheel / gesture handling
 *   - `workerLifecycle.ts`  -- user-style / input-config / event wiring
 * The `ctx.svc` facade (`createObj` / `getService` / `pushMessage` /
 * `fromTypedArray` / `addView`) stays here.
 *
 * This is the engine: it knows no canvas, GL context or frame loop. Drawing
 * is a `ViewHost` the entry point injects, so the same class runs in the Web
 * Worker and, without one, in plain Node.
 */
export class WorkerService {

    private _methods: { [K in MethodKey]: AnyMethodFn };
    private _registered: { [K in ServiceKey]?: AnyServiceFn } = {};
    private _internal: CueMolInternal;
    private _cm: CueMol;
    private _createViewHost: CreateViewHost;
    /** Null until `initCueMol`. */
    private _viewHost: ViewHost | null = null;
    /** Calls for the canvas that arrived while bindCanvas was under way; null otherwise. */
    private _hostPending: Array<() => void> | null = null;
    private _postMessage: (data: any[]) => void;
    private _close: () => void;
    private _sceMgr: SceneManager | null = null;
    private _cmdMgr: CmdMgr | null = null;
    private _strMgr: StreamManager | null = null;
    private _styleMgr: StyleManager | null = null;
    private _evtMgr: ScrEventManager | null = null;
    /** Listener id from `registerWorkerEventListener`, for teardown. */
    private _evtListenerId: number | null = null;
    private _engineReady: Array<(cm: CueMol) => void> = [];

    constructor(
        postMessage: (data: any[]) => void,
        close: () => void = () => { },
        createViewHost: CreateViewHost = () => NULL_VIEW_HOST,
    ) {
        this._internal = getModule();
        this._cm = new CueMol({ internal: this._internal });
        this._postMessage = postMessage;
        this._close = close;
        this._createViewHost = createViewHost;
        log.info('_internal:', this._internal);

        this._methods = {
            'initCueMol': this.initCueMol,
            'loadUserStyle': this.loadUserStyle,
            'loadDotStyles': this.loadDotStyles,
            'loadDotToppar': this.loadDotToppar,
            'loadDotScripts': this.loadDotScripts,
            'saveUserStyle': this.saveUserStyle,
            'setViewInputConfigStyle': this.setViewInputConfigStyle,
            'terminateWorker': this.terminateWorker,
            //
            'addEventListener': this.addEventListener,
            'removeEventListener': this.removeEventListener,
            'bindCanvas': this.bindCanvas,
            'addView': this.addView,
            'activateView': this.activateView,
            'removeView': this.removeView,
            'resized': this.resized,
            'mouseDown': this.mouseDown,
            'mouseUp': this.mouseUp,
            'mouseMove': this.mouseMove,
            'wheel': this.wheelEvent,
            'gesture': this.gestureEvent,
        }
    }

    /**
     * Register a business-logic service handler under `name`.
     * Called once per `*.service.ts` entry during worker startup; the key
     * must exist in `ServiceMap` (worker/shared/calls/).
     */
    register<K extends ServiceKey>(name: K, fn: ServiceFn<K>): void {
        if (name in this._registered) {
            log.warn(`WorkerService.register: overwriting "${name}"`);
        }
        this._registered[name] = fn as AnyServiceFn;
    }

    /**
     * Create a new native C++ object and return its TS wrapper.
     * Service-side facade exposed as `ctx.svc.createObj`.
     */
    createObj(className: string): any | null {
        const obj = this._internal.createObj(className);
        if (!obj) return null;
        return this._cm.createWrapper(obj);
    }

    /**
     * Resolve a native singleton service and return its TS wrapper.
     * Service-side facade exposed as `ctx.svc.getService`.
     */
    getService(className: string): any | null {
        const obj = this._internal.getService(className);
        if (!obj) return null;
        return this._cm.createWrapper(obj);
    }

    /**
     * Whether a wrapper is of the .qif class `className` or one derived from
     * it. Service-side facade exposed as `ctx.svc.isInstanceOf`.
     */
    isInstanceOf(obj: unknown, className: string): boolean {
        return this._cm.isInstanceOf(obj, className);
    }

    /**
     * Push a message to the renderer on an out-of-band channel (no reply).
     * Used by long-running services (e.g. render jobs) to stream updates.
     * Built-in channels are the rows of `PushMap`; a plugin pushes on its own
     * (`pluginChannelName`).
     */
    pushMessage<K extends PushKey>(channel: K, payload: PushMap[K]): void;
    pushMessage(channel: PluginChannelName, payload: unknown): void;
    pushMessage(channel: string, payload: unknown): void {
        this._postMessage([channel, payload]);
    }

    /**
     * Wrap a TypedArray as a ByteArray that shares memory (zero-copy).
     * Used by streaming services to feed binary chunks into C++ readers.
     */
    /**
     * Resolves when the GPU read-backs the engine has asked for can be taken
     * (see `services/helpers/pickAt.ts`). At once without a view host.
     */
    readbacksSettled(): Promise<void> {
        return this._viewHost ? this._viewHost.readbacksSettled() : Promise.resolve();
    }

    /** Whether the engine has a host that draws (false in the headless command line). */
    canDraw(): boolean {
        return this._viewHost?.canDraw ?? false;
    }

    /** A diagnostic (see `services/view/deviceLoss.ts`). */
    simulateDeviceLoss(): Promise<boolean> {
        return this._viewHost ? this._viewHost.simulateDeviceLoss() : Promise.resolve(false);
    }

    fromTypedArray(src: any): any | null {
        return this._cm.fromTypedArray(src);
    }

    /**
     * Copy a ByteArray's bytes out into a new Uint8Array.
     *
     * The copying pair rather than the zero-copy `toTypedArray` /
     * `fromTypedArray`: these cross the worker boundary (clipboard payloads
     * are structured-cloned to the renderer), so the buffer must not alias
     * C++-owned memory whose ByteArray may be collected.
     */
    copyToTypedArray(src: any): any {
        return this._cm.copyToTypedArray(src);
    }

    /** Build a new ByteArray holding a copy of a TypedArray's bytes. */
    copyFromTypedArray(src: any): any | null {
        return this._cm.copyFromTypedArray(src);
    }

    /**
     * The context of one service call. Its `reportTask` pushes the task state
     * tagged with this call's seq, so the report reaches this call even when
     * an async service sends it after an `await` (services are not
     * serialized: another call can run in between).
     */
    private _buildContext(seqno: number): WorkerContext {
        return {
            svc: this,
            sceMgr: this._sceMgr!,
            cmdMgr: this._cmdMgr!,
            strMgr: this._strMgr!,
            styleMgr: this._styleMgr!,
            reportTask: (state: TaskState) => {
                // Nobody waits on a fire-and-forget call, so nothing to show.
                if (seqno === NO_REPLY_SEQ) return;
                const msg: TaskProgressMessage = { seq: seqno, ...state };
                this._postMessage([TASK_PROGRESS_CHANNEL, msg]);
            },
        };
    }

    /**
     * Single entry point for every renderer -> worker call.
     *
     * Looks `method` up in both dispatch tables and replies on the same
     * channel with `[method, seqno, ok, ...result]`:
     *   - `_methods` (infrastructure / RPC): invoked synchronously via apply.
     *   - `_registered` (business services): invoked async with a fresh
     *     `WorkerContext`; only the first arg is passed.
     * An unknown method replies with `ok = false`.
     *
     * @param method - dispatch-table key
     * @param seqno - renderer-side sequence number, echoed back for matching
     * @param args - call arguments
     */
    invoke(method: string, seqno: number, args: any[]): void {
        // log.info(`Worker> invoke called: ${method} seqno: ${seqno} args:`, args);
        // A fire-and-forget call: nothing on the renderer side is waiting, so
        // a reply would be posted, structured-cloned and dropped. At pointer
        // rates that is a second message per frame for no one.
        const reply = seqno === NO_REPLY_SEQ
            ? () => undefined
            : (data: any[]) => this._postMessage(data);
        const methodFn = (this._methods as Record<string, AnyMethodFn>)[method];
        const serviceFn = (this._registered as Record<string, AnyServiceFn | undefined>)[method];
        if (methodFn) {
            try {
                const result = methodFn.apply(this, args);
                if (result instanceof Promise) {
                    // A method that waits (bindCanvas): answer when it is done.
                    result
                        .then((r) => reply([method, seqno, true, r]))
                        .catch((e) => {
                            log.error(`Worker> call method failed: ${method},`, e);
                            reply([method, seqno, false, String(e)]);
                        });
                } else if (Array.isArray(result)) {
                    reply([method, seqno, true, ...result]);
                } else {
                    reply([method, seqno, true, result]);
                }
            } catch (e) {
                log.error(`Worker> call method failed: ${method},`, e);
                // Stringify like the service branch below does: a raw thrown
                // value is not necessarily structured-cloneable, and a
                // DataCloneError raised inside this catch would escape
                // self.onmessage and be funnelled as __worker_crash__ --
                // tearing down the whole worker over one failed call.
                reply([method, seqno, false, String(e)]);
            }
        } else if (serviceFn) {
            Promise.resolve()
                .then(() => asGuiCall(() => serviceFn(this._buildContext(seqno), args[0])))
                .then((result) => reply([method, seqno, true, result]))
                .catch((e) => {
                    // A service returns Result and never throws across the
                    // boundary (worker/shared/result.ts). Reaching here means a
                    // bug, not an expected failure; the wire shape is kept so
                    // the renderer still sees a rejection rather than a hang.
                    log.error(`Worker> service '${method}' threw instead of returning fail():`, e);
                    reply([method, seqno, false, String(e)]);
                });
        } else {
            log.error(`Worker> unknown method: ${method}`);
            reply([method, seqno, false]);
        }
    }

    //////////

    /** Have `fn` called at the end of `initCueMol`. */
    onEngineReady(fn: (cm: CueMol) => void): void {
        this._engineReady.push(fn);
    }

    /**
     * Initialize the C++ library, then resolve the core service singletons
     * (`SceneManager` / `CmdMgr` / `StreamManager` / `StyleManager` /
     * `ScrEventManager`) and the view host, and wire the event listener.
     * Must be the first worker call; all other methods assume it has run.
     */
    initCueMol(loadPath?: string): boolean {
        log.info(`Worker> initCueMol called, loadPath: ${loadPath}`);
        this._cm.initCueMol(loadPath);
        log.info('Worker> initCueMol OK');
        // Before the dot / user styles load: only these sets are bundled.
        markBundledStylesReadOnly(this._cm);

        // Animation playback runs on a C++ timer the host's frame loop pumps;
        // `afterIdle` is where the worker notices it moved and tells the
        // renderer. The context is built per frame so the sampler resolves the
        // manager from whatever scene is live, rather than holding one.
        const viewHost = this._createViewHost({
            internal: this._internal,
            cm: this._cm,
            afterIdle: () => pumpAnimProgress(this._buildContext(NO_REPLY_SEQ)),
        });
        this._viewHost = viewHost;
        this._sceMgr = this._cm.getSceneManager();
        this._cmdMgr = this._cm.getService('CmdMgr') as CmdMgr;
        this._strMgr = this._cm.getService('StreamManager') as StreamManager;
        this._styleMgr = this._cm.getService('StyleManager') as StyleManager;
        this._evtMgr = this._cm.getService('ScrEventManager') as ScrEventManager;

        this._evtListenerId = registerWorkerEventListener(
            this._evtMgr,
            this._postMessage,
            (textRender) => viewHost.renderText(textRender),
        );

        // The undo history moved (a commit, undo, redo, a clear): the Action
        // history pane and the toolbar's undo menu read it again.
        onActionsChanged((sceneId) => this.pushMessage(ACTIONS_CHANGED_CHANNEL, sceneId));

        // Many callers only log a failed edit, so the window is told apart from the reply.
        setEditRefusedListener((sceneId) => this.pushMessage(EDIT_REFUSED_CHANNEL, sceneId));

        for (const fn of this._engineReady) {
            try {
                fn(this._cm);
            } catch (e) {
                // What it would have added is missing; the application still starts.
                log.error('Worker> a module failed to set up on the engine:', e);
            }
        }

        return true;
    }

    /** Load the dot directory's style files (see `workerLifecycle.loadDotStyles`). */
    loadDotStyles(paths: string[]): number {
        return loadDotStylesImpl(this._cm, paths);
    }

    /** Run the dot directory's Python scripts (see `services/python/userScripts.ts`). */
    loadDotScripts(dir: string): number {
        return hasPython(this._cm) ? loadUserScripts(this._cm, dir).files.length : 0;
    }

    /** Load the dot directory's topology files (see `workerLifecycle.loadDotToppar`). */
    loadDotToppar(paths: string[]): number {
        return loadDotTopparImpl(this._cm, paths);
    }

    /** Load the user style set (see `workerLifecycle.loadUserStyle`). */
    loadUserStyle(userStylePath?: string): boolean {
        return loadUserStyleImpl(this._cm, userStylePath);
    }

    /** Save the user style set (see `workerLifecycle.saveUserStyle`). */
    saveUserStyle(userStylePath: string): boolean {
        return saveUserStyleImpl(this._cm, userStylePath);
    }

    /** Select the active mouse/gesture input-config preset. */
    setViewInputConfigStyle(styleName: string): boolean {
        return setViewInputConfigStyleImpl(this._cm, styleName);
    }

    /** Shut the worker down (closes the worker global scope). */
    terminateWorker(): void {
        log.info('Worker> terminateWorker called');
        // Hand the event-manager subscription back before closing: the C++
        // side holds this callback, and a re-initialised worker would
        // otherwise stack a second one on top of it.
        if (this._evtMgr !== null && this._evtListenerId !== null) {
            try {
                this._evtMgr.removeListener(this._evtListenerId);
            } catch (e) {
                log.warn('Worker> removeListener failed:', e);
            }
            this._evtListenerId = null;
        }
        this._close();
    }

    //////////

    /**
     * Subscribe to the CueMol event manager and return a slot id the
     * renderer later passes to `removeEventListener`.
     */
    addEventListener(aCatStr: string, aSrcType: any, aEvtType: any, aSrcID: number): number {
        const slot_id = this._evtMgr!.append(aCatStr, aSrcType, aEvtType, aSrcID);
        console.log('addEventListener OK slot_id=', slot_id);
        return slot_id;
    }

    /** Unsubscribe a previously registered event listener by slot id. */
    removeEventListener(nID: number): any {
        return this._evtMgr!.remove(nID);
    }

    /**
     * One-time init: hand the transferred OffscreenCanvas to the view host and
     * activate the given view. Calling twice throws (the canvas can only be
     * transferred once); use `addView` for extra views.
     */
    async bindCanvas(canvas: any, view_id: number, dpr: number, width: number, height: number): Promise<boolean> {
        if (!this._viewHost) {
            console.error('bindCanvas: view host not initialized');
            return false;
        }
        console.log('bindCanvas:', view_id, dpr, width, height);
        // A host may need time to come up (a GPU device is asked for
        // asynchronously). What arrives for the canvas meanwhile waits, and
        // runs in the order it came once the host is there.
        this._hostPending = [];
        try {
            await this._viewHost.bindCanvas(canvas, view_id, dpr, width, height);
        } finally {
            const pending = this._hostPending;
            this._hostPending = null;
            for (const run of pending) {
                try {
                    run();
                } catch (e) {
                    console.error('a call that waited for bindCanvas failed:', e);
                }
            }
        }
        return true;
    }

    /** bindCanvas is under way: keep the call for when it has finished. */
    private _deferUntilBound(run: () => void): boolean {
        if (this._hostPending === null) return false;
        this._hostPending.push(run);
        return true;
    }

    /**
     * Attach an additional view to the already-bound canvas and activate it.
     * Used for new scene tabs (`bindCanvas` is the one-time init).
     */
    addView(view_id: number, dpr: number): boolean {
        if (!this._viewHost) {
            console.error('addView: view host not initialized');
            return false;
        }
        if (this._deferUntilBound(() => { this.addView(view_id, dpr); })) return true;
        console.log('addView:', view_id, dpr);
        this._viewHost.addView(view_id, dpr);
        return true;
    }

    /**
     * Make `view_id` the view driven by the render loop.
     *
     * Also pauses interactive playback in every other scene: only this view
     * draws to the canvas, so an animation left playing in a background tab
     * would move a camera nobody sees. A scene an animation render is
     * driving is left alone (see pauseInactivePlayback).
     */
    activateView(view_id: number): void {
        if (!this._viewHost) {
            console.error('activateView: view host not initialized');
            return;
        }
        if (this._deferUntilBound(() => { this.activateView(view_id); })) return;
        this._viewHost.activateView(view_id);

        if (!this._sceMgr) return;
        let activeSceneUid: number | undefined;
        try {
            const view = this._sceMgr.getView(view_id) as { getScene: () => Scene | null } | null;
            activeSceneUid = view?.getScene()?.uid;
        } catch (e) {
            console.warn(`activateView: view ${view_id} not found:`, e);
            return;
        }
        // Without knowing which scene is in front there is no "behind" to
        // pause; pausing everything could stop the one the user is watching.
        if (activeSceneUid === undefined) return;
        pauseInactivePlayback(this._buildContext(NO_REPLY_SEQ), activeSceneUid, isSceneBeingRendered);
    }

    /**
     * Close a molview tab's view, in the order that makes it safe.
     *
     * 1. Stop the scene's animation. Its timer would otherwise keep firing
     *    into objects about to be destroyed, and a loop would restart it.
     * 2. Unbind the view from the canvas.
     * 3. Destroy. When this was the scene's last view the scene goes with it:
     *    `destroyScene` runs `unloading()` over the views first, which
     *    releases their GL resources while the context is still alive (the
     *    pipeline torn down from a destructor instead re-enters the dying
     *    view and traps), then the objects, then the scene itself -- whose
     *    destructor removes the animation manager's timer for good.
     *
     * Until this existed, closing a tab left the scene alive with everything
     * running: a looping animation kept drawing into the shared canvas over
     * whatever was opened next, and every closed scene stayed in memory.
     */
    removeView(view_id: number): boolean {
        if (!this._viewHost) {
            console.error('removeView: view host not initialized');
            return false;
        }
        if (this._deferUntilBound(() => { this.removeView(view_id); })) return true;
        console.log('removeView:', view_id);

        const sceMgr = this._sceMgr;
        let scene: Scene | null = null;
        if (sceMgr) {
            try {
                const view = sceMgr.getView(view_id) as { getScene: () => Scene | null } | null;
                scene = view?.getScene() ?? null;
            } catch (e) {
                console.warn(`removeView: view ${view_id} not found:`, e);
            }
        }

        // 1. Stop the animation before anything it touches goes away. stop()
        //    on an idle manager is a no-op, so there is nothing to check first.
        if (scene) {
            try {
                scene.getAnimMgr()?.stop();
            } catch (e) {
                console.warn('removeView: stopping animation failed:', e);
            }
            forgetAnimProgress(scene.uid);
        }

        // 2. Off the canvas.
        this._viewHost.removeView(view_id);

        // 3. Destroy: the scene with its last view, else just the view.
        if (scene && sceMgr) {
            try {
                if (scene.getViewCount() <= 1) {
                    const sceneUid = scene.uid;
                    console.log('removeView: last view closed, destroying scene', sceneUid);
                    sceMgr.destroyScene(sceneUid);
                } else {
                    scene.destroyView(view_id);
                }
            } catch (e) {
                console.warn(`removeView: tearing down view ${view_id} failed:`, e);
            }
        }
        return true;
    }

    /**
     * Handle a viewport resize event sent from the main thread.
     *
     * Setting `canvas.width` or `canvas.height` on an OffscreenCanvas clears
     * the WebGL drawing buffer immediately (WebGL spec behaviour).  The render
     * loop driven by `requestAnimationFrame` in `setUpdateView` would normally
     * redraw on the *next* frame, leaving one blank frame visible -- that is the
     * flicker the user would see during window resize.
     *
     * To prevent the blank frame, `checkAndUpdate` is called synchronously
     * right after the resize so that the new content is composited in the same
     * task as the buffer clear, before the browser has a chance to display the
     * cleared (black) state.
     *
     * @param view_id - CueMol view UID
     * @param w  - new CSS (logical) width in pixels
     * @param h  - new CSS (logical) height in pixels
     * @param dpr - device pixel ratio; the backing store is sized to w*dpr x h*dpr
     */
    resized(view_id: number, w: number, h: number, dpr: number): void {
        if (this._sceMgr === null || this._viewHost === null) {
            console.error('resized: scene manager or view host not initialized');
            return;
        }
        if (this._deferUntilBound(() => { this.resized(view_id, w, h, dpr); })) return;
        // Resolve the view BEFORE touching the canvas. Resizing the backing
        // store clears it, so discovering the view is gone afterwards leaves
        // a blank canvas and throws on the way out -- one black frame with no
        // redraw to follow it.
        const view = this._resolveView(view_id);
        if (!view) return;
        this._viewHost.resize(w, h, dpr);
        view.sizeChanged(w, h);
        // Force immediate redraw to avoid blank frame after canvas buffer clear
        view.checkAndUpdate();
    }

    //////////
    // Input events -- resolve `view_id -> GUIView` then delegate to inputEvents.

    /**
     * Resolve `view_id` to a live view, or null.
     *
     * Input events keep arriving for a fraction of a second after a view is
     * destroyed -- the renderer posts them from a pointer stream it does not
     * stop synchronously -- so "no such view" is an ordinary outcome here, not
     * an error. Every caller below treats it as "drop this event".
     */
    private _resolveView(view_id: number): GUIView | null {
        if (this._sceMgr === null) return null;
        try {
            return (this._sceMgr.getView(view_id) as GUIView | null) ?? null;
        } catch {
            return null;
        }
    }

    mouseDown(view_id: number, event: any): void {
        const view = this._resolveView(view_id);
        if (view) handleMouseDown(view, event);
    }

    mouseUp(view_id: number, event: any): void {
        const view = this._resolveView(view_id);
        if (view) handleMouseUp(view, event);
    }

    mouseMove(view_id: number, event: any): void {
        const view = this._resolveView(view_id);
        if (view) handleMouseMove(view, event);
    }

    gestureEvent(view_id: number, event: any): void {
        const view = this._resolveView(view_id);
        if (view) handleGesture(view, event);
    }

    wheelEvent(view_id: number, event: any): void {
        const view = this._resolveView(view_id);
        if (view) handleWheel(view, event);
    }

}
