/**
 * @file worker/client/WorkerTransport.ts
 * @description Renderer-side handle for the Web Worker process.
 *
 * Owns the `Worker` instance, allocates per-call sequence numbers, routes
 * replies back to their callers, and exposes typed `invokeService<K>` /
 * `invokeMethod<K>` helpers built on top of the low-level
 * `invokeWorker` array-tail protocol. Also hands `event-notify` to its owner and
 * fans the push channels (`worker/shared/pushChannels.ts`, plus the plugins'
 * own) out to subscribers.
 */
import type {
    MethodArgs,
    MethodKey,
    MethodResult,
    ServiceArgs,
    ServiceKey,
    ServiceResult,
} from '@renderer/worker/shared/calls';
import { isPushChannel, type PushKey, type PushMap } from '@renderer/worker/shared/pushChannels';
import { isPluginChannel, pluginServiceName, type PluginChannelName } from '@renderer/worker/shared/pluginCalls';
import {
    TASK_PROGRESS_CHANNEL,
    type TaskProgressMessage,
    type TaskState,
} from '@renderer/worker/shared/taskProgress';
import type { CrashSource } from '@shared/types/crash';
import { report as reportCrash } from '@renderer/crash/CrashReporter';

const log = console;

/** Build the per-call dispatch key from a method name and sequence number. */
function makeMethodSeq(method: string, seqno: number): string {
    return method + '.' + seqno.toString();
}

/**
 * Payload tuple for a worker `event-notify` push:
 * `[slot, category, srcCat, evtType, srcUID, evtStr]`.
 */
export type EventNotifyArgs = [number, string, number, number, number, string];

/**
 * Listener for a plugin push channel.
 *
 * The payload is opaque here: the transport only routes it. The plugin's own
 * `definePluginChannel<T>` puts the type back on at the subscribing end.
 */
export type PluginChannelListener = (payload: unknown) => void;

/**
 * A pending tracked call that has named its long task (`ctx.reportTask` on
 * the worker side). `startedAt` is when the call was sent (renderer clock).
 */
export interface LongTask extends TaskState {
    seq: number;
    /** Service / method name of the call. */
    name: string;
    /** `performance.now()` when the call was sent. */
    startedAt: number;
}

/** What `subscribeLongTasks` reports: the oldest reported task and how many there are. */
export interface LongTasksSnapshot {
    /** The oldest pending call that has reported, or null when none has. */
    current: LongTask | null;
    /** Pending calls that have reported (including `current`). */
    count: number;
}

export type LongTasksListener = (snapshot: LongTasksSnapshot) => void;

/**
 * A call waiting for its reply.
 *
 * Held in a Map rather than a plain object so the whole set can be walked and
 * settled when the worker goes away: an object literal was easy to leak from,
 * and a call whose reply never arrives is a promise nobody ever settles.
 */
interface PendingCall {
    /** Reply handler, called as `(ok, ...result)`. */
    handler: (...args: unknown[]) => void;
    /** Method name, for the diagnostic when a call is settled by force. */
    method: string;
}

/**
 * Cheap integer counters, for measuring the transport rather than guessing
 * at it. Dev builds expose them as `window.__cuemolTransportStats`.
 *
 * `orphanReplies` is the interesting one: a reply the transport can no longer
 * route means either a fire-and-forget call that should not have been given a
 * sequence number, or a bug. It should sit at zero.
 */
export interface TransportStats {
    /** Messages posted to the worker. */
    posted: number;
    /** Replies received and routed to a waiting caller. */
    replies: number;
    /** Replies that matched no pending call and were dropped. */
    orphanReplies: number;
    /** `event-notify` pushes received from the worker. */
    eventNotifies: number;
}

/** Construction options for {@link WorkerTransport}. */
export interface WorkerTransportOptions {
    /** Forwarder for `event-notify` payloads (typically routes to `EventSlots.notify`). */
    onEventNotify: (args: EventNotifyArgs) => void;
}

/**
 * Web Worker transport. One instance per renderer process; owned by
 * `AsyncCueMol`.
 */
/** Per-call options for the typed service helper. */
export interface InvokeOptions {
    /**
     * Do not count this call toward `isBusy()` / `subscribeBusy()`. For
     * pointer-rate streams (viewport hover) whose reply nobody waits on as
     * "work"; a tracked call would flicker the status-bar Busy pill and the
     * wait cursor.
     */
    quiet?: boolean;
}

export class WorkerTransport {
    private _ready: boolean = false;
    private _crashed: boolean = false;
    private _seqno: number = 0;
    private _worker: Worker;
    private _pending = new Map<string, PendingCall>();
    private _stats: TransportStats = {
        posted: 0, replies: 0, orphanReplies: 0, eventNotifies: 0,
    };
    private _pendingCount: number = 0;
    private _busyListeners: Set<(busy: boolean) => void> = new Set();
    /**
     * Tracked calls in flight, by seq (Map keeps insertion = send order). A
     * call gets its task state once the worker reports one; only those are
     * long tasks.
     */
    private _tracked = new Map<number, { seq: number; name: string; startedAt: number; state: TaskState | null }>();
    private _longTasksListeners: Set<LongTasksListener> = new Set();
    private _onEventNotify: (args: EventNotifyArgs) => void;
    /** Push listeners by channel, built-in and plugin. */
    private _pushListeners = new Map<string, Set<PluginChannelListener>>();

    /**
     * Spawn the Web Worker (entry: `../server/worker_launcher.ts`) and
     * install the `onmessage` dispatcher.
     *
     * @param opts - `onEventNotify` handler used for `event-notify` push
     *   messages.
     */
    constructor(opts: WorkerTransportOptions) {
        this._onEventNotify = opts.onEventNotify;
        log.info('launch worker...');
        this._worker = new Worker(new URL('../server/worker_launcher.ts', import.meta.url));
        log.info('launch worker OK');

        // Native worker termination signal -- e.g. an unhandled throw in a
        // worker event handler not caught by the launcher's global error
        // listener, or a runtime-level kill. After this fires, further
        // postMessage calls are silently dropped, so mark the transport
        // crashed and reject any in-flight calls.
        this._worker.onerror = (e: ErrorEvent) => {
            this._handleWorkerCrash('worker-global', {
                message: e.message || '(worker error)',
                stack: (e.error instanceof Error) ? e.error.stack : undefined,
                filename: e.filename || undefined,
                lineno: e.lineno || undefined,
                colno: e.colno || undefined,
            });
        };

        // Structured-clone failure on a postMessage payload. The worker is
        // technically alive but data is now out of sync with our reply
        // dispatch, so treat it as fatal too.
        this._worker.onmessageerror = () => {
            this._handleWorkerCrash('worker-global', {
                message: 'Worker postMessage deserialization failed',
            });
        };

        this._worker.onmessage = (event: MessageEvent) => {
            // Crash report posted from inside the worker (launcher global
            // handlers or render-loop try-catch). Branch before normal
            // dispatch so it does not collide with method names.
            if (Array.isArray(event.data) && event.data[0] === '__worker_crash__') {
                const p = event.data[1] ?? {};
                const isRenderLoop = p && p.type === 'render-loop';
                this._handleWorkerCrash(
                    isRenderLoop ? 'worker-render-loop' : 'worker-message',
                    {
                        message: typeof p.message === 'string' ? p.message : '(worker crash)',
                        stack: typeof p.stack === 'string' ? p.stack : undefined,
                        filename: typeof p.filename === 'string' ? p.filename : undefined,
                        lineno: typeof p.lineno === 'number' ? p.lineno : undefined,
                        colno: typeof p.colno === 'number' ? p.colno : undefined,
                    },
                );
                return;
            }

            const [method, seqno, ...args] = event.data;

            if (method === 'event-notify') {
                this._stats.eventNotifies++;
                const evtargs = event.data.slice(1) as EventNotifyArgs;
                try {
                    this._onEventNotify(evtargs);
                } catch (e) {
                    log.info('event manager notify failed:', e);
                }
                return;
            }

            if (method === TASK_PROGRESS_CHANNEL) {
                // event.data shape: ['task-progress', TaskProgressMessage]
                const [msg] = event.data.slice(1) as [TaskProgressMessage];
                this._onTaskProgress(msg);
                return;
            }

            // A push has no seqno: ['<channel>', payload]. Checked before the
            // reply path below, which would count one nobody listens to as an
            // orphan reply. A plugin service REPLY has the `plugin.` prefix,
            // not `plugin-channel.`, and goes on to that path.
            if (isPushChannel(method) || isPluginChannel(method)) {
                for (const cb of this._pushListeners.get(method) ?? []) {
                    try { cb(seqno); } catch (e) { log.warn(method + ' listener:', e); }
                }
                return;
            }

            const method_seq = makeMethodSeq(method, seqno);
            const pending = this._pending.get(method_seq);
            if (pending) {
                this._pending.delete(method_seq);
                this._stats.replies++;
                pending.handler.apply(this, args);
            } else {
                // No caller is waiting. Either the worker replied to a
                // fire-and-forget call (which should have used NO_REPLY_SEQ),
                // or a reply arrived twice. Dropping it is right; counting it
                // is how the first case gets noticed.
                this._stats.orphanReplies++;
            }
        };

        this._ready = true;
    }

    /**
     * Listen on a push channel of the worker.
     *
     * A plugin's channel carries an opaque payload: the plugin puts its own
     * type back on with `definePluginChannel`, which is what it subscribes
     * through.
     *
     * @returns An unsubscribe function.
     */
    subscribe<K extends PushKey>(channel: K, cb: (payload: PushMap[K]) => void): () => void;
    subscribe(channel: PluginChannelName, cb: PluginChannelListener): () => void;
    subscribe(channel: string, cb: (payload: never) => void): () => void {
        const listener = cb as PluginChannelListener;
        const listeners = this._pushListeners.get(channel) ?? new Set();
        this._pushListeners.set(channel, listeners);
        listeners.add(listener);
        return () => { listeners.delete(listener); };
    }

    /** Whether the worker has been launched and not yet terminated. */
    isReady(): boolean { return this._ready; }

    /**
     * Whether the worker has crashed. After this becomes true any pending
     * `invokeWorker` is rejected and new calls are rejected synchronously.
     */
    isCrashed(): boolean { return this._crashed; }

    /**
     * Funnel for every worker-side crash signal (`onerror`,
     * `onmessageerror`, and the worker-posted `__worker_crash__` message).
     * Reports through the renderer-wide CrashReporter and tears the worker
     * down so further calls fail fast instead of hanging forever.
     */
    private _handleWorkerCrash(
        source: Extract<CrashSource, 'worker-global' | 'worker-message' | 'worker-render-loop'>,
        payload: { message: string; stack?: string; filename?: string; lineno?: number; colno?: number },
    ): void {
        if (this._crashed) {
            // Already handled -- a single crash often surfaces through
            // multiple channels (postMessage + re-throw -> onerror).
            return;
        }
        this._crashed = true;
        this._ready = false;
        reportCrash({
            source,
            message: payload.message,
            stack: payload.stack,
            filename: payload.filename,
            lineno: payload.lineno,
            colno: payload.colno,
            timestamp: Date.now(),
        });
        // Reject every pending call so callers do not hang waiting on a
        // dead worker.
        this._settleAllPending(new Error('Worker crashed: ' + payload.message));
        try { this._worker.terminate(); } catch { /* worker may already be dead */ }
    }

    /**
     * Low-level send. Bypasses the busy counter; used by typed helpers and
     * by fire-and-forget event forwarders.
     *
     * @param method - Worker-side handler name.
     * @param seq - Sequence number from {@link getSeqNo}.
     * @param args - Positional arguments forwarded to the worker.
     * @param xfer - Optional `Transferable` (used by `bindCanvas`).
     */
    postMessage(method: string, seq: number, args: any[], xfer: any = null): void {
        this._stats.posted++;
        if (xfer === null)
            this._worker.postMessage([method, seq, ...args]);
        else
            this._worker.postMessage([method, seq, ...args], [xfer]);
    }

    /** Allocate the next call sequence number. */
    getSeqNo(): number {
        this._seqno++;
        return this._seqno;
    }

    /**
     * Register a one-shot reply handler keyed by `method.seqno`. Consumed
     * by `onmessage` when the worker replies, then deleted.
     */
    addListener(method: string, seqno: number, handler: any): void {
        this._pending.set(makeMethodSeq(method, seqno), { handler, method });
    }

    /**
     * Fail every in-flight call with `err`.
     *
     * Called when the worker goes away -- crash or deliberate terminate. Every
     * pending call is a promise waiting on a reply that is never coming, so
     * leaving them unsettled hangs the callers forever.
     */
    private _settleAllPending(err: Error): void {
        const pending = this._pending;
        this._pending = new Map();
        for (const call of pending.values()) {
            try { call.handler.call(this, false, err); } catch { /* ignore */ }
        }
    }

    /**
     * Cheap message counters (dev builds only; see {@link TransportStats}).
     */
    getStats(): Readonly<TransportStats> { return this._stats; }

    /** Increment the pending-call counter, firing `busy=true` on rising edge. */
    private _incPending(): void {
        const wasBusy = this._pendingCount > 0;
        this._pendingCount++;
        if (!wasBusy) this._notifyBusyChange(true);
    }

    /** Decrement the pending-call counter, firing `busy=false` at zero. */
    private _decPending(): void {
        if (this._pendingCount <= 0) return;
        this._pendingCount--;
        if (this._pendingCount === 0) this._notifyBusyChange(false);
    }

    /** Fan-out helper invoked when the pending-call edge crosses zero. */
    private _notifyBusyChange(busy: boolean): void {
        for (const cb of this._busyListeners) {
            try { cb(busy); } catch (e) { log.warn('busy listener error:', e); }
        }
    }

    /**
     * Merge a worker task report into its call. A report for a call that is
     * not tracked (quiet) or already replied is dropped.
     */
    private _onTaskProgress(msg: TaskProgressMessage): void {
        const call = this._tracked.get(msg.seq);
        if (!call) return;
        const { seq: _seq, ...state } = msg;
        call.state = { ...(call.state ?? {}), ...state };
        this._notifyLongTasks();
    }

    /** Forget a finished tracked call; tell listeners if it was a long task. */
    private _endTracked(seq: number): void {
        const call = this._tracked.get(seq);
        if (!call) return;
        this._tracked.delete(seq);
        if (call.state) this._notifyLongTasks();
    }

    /** The oldest reported task and the number of reported tasks. */
    getLongTasks(): LongTasksSnapshot {
        let current: LongTask | null = null;
        let count = 0;
        for (const call of this._tracked.values()) {
            if (!call.state) continue;
            count++;
            if (!current) current = { ...call.state, seq: call.seq, name: call.name, startedAt: call.startedAt };
        }
        return { current, count };
    }

    private _notifyLongTasks(): void {
        if (this._longTasksListeners.size === 0) return;
        const snap = this.getLongTasks();
        for (const cb of this._longTasksListeners) {
            try { cb(snap); } catch (e) { log.warn('long-tasks listener error:', e); }
        }
    }

    /**
     * Subscribe to long-task changes: a call reporting its task state, a
     * report changing it, or a reported call ending.
     *
     * @returns An unsubscribe function.
     */
    subscribeLongTasks(cb: LongTasksListener): () => void {
        this._longTasksListeners.add(cb);
        return () => { this._longTasksListeners.delete(cb); };
    }

    /** Whether at least one tracked call is currently in flight. */
    isBusy(): boolean { return this._pendingCount > 0; }

    /**
     * Subscribe to busy-state edges.
     *
     * @param cb - Called with `true` when the first call goes pending and
     *   `false` when the last call resolves.
     * @returns An unsubscribe function.
     */
    subscribeBusy(cb: (busy: boolean) => void): () => void {
        this._busyListeners.add(cb);
        return () => { this._busyListeners.delete(cb); };
    }

    /**
     * Raw worker call. Returns the worker reply as the `args` tail of the
     * message; reject on a `result === false` reply.
     *
     * @param method - Worker-side handler name.
     * @param args - Positional arguments.
     * @returns The trailing args of the worker's reply message.
     * @remarks Tracked by the busy counter. Prefer the typed helpers
     *   ({@link invokeService}, {@link invokeMethod})
     *   for any new call site.
     */
    async invokeWorker(method: string, ...args: any[]): Promise<any[]> {
        return this._call(method, args, { tracked: true });
    }

    /**
     * Send one worker call and wait for its reply.
     *
     * @param method - Worker-side handler name.
     * @param args - Positional arguments.
     * @param opts.tracked - Count the call toward `isBusy()`.
     * @param opts.transfer - Optional `Transferable` for the message.
     */
    private _call(
        method: string,
        args: any[],
        opts: { tracked: boolean; transfer?: any },
    ): Promise<any[]> {
        if (this._crashed) {
            return Promise.reject(new Error('Worker has crashed; ' + method + ' call rejected'));
        }
        const cur_seq = this.getSeqNo();
        if (opts.tracked) {
            this._incPending();
            this._tracked.set(cur_seq, { seq: cur_seq, name: method, startedAt: performance.now(), state: null });
        }
        const promise = new Promise<any[]>((resolve, reject) => {
            this.addListener(method, cur_seq, (result: boolean, ...msgargs: any[]): void => {
                try {
                    if (result) resolve(msgargs);
                    else reject(msgargs[0]);
                } finally {
                    if (opts.tracked) {
                        this._decPending();
                        this._endTracked(cur_seq);
                    }
                }
            });
        });
        this.postMessage(method, cur_seq, args, opts.transfer ?? null);
        return promise;
    }

    /**
     * Raw worker call carrying a `Transferable`. Used by `bindCanvas` to
     * hand off an `OffscreenCanvas`.
     *
     * @param method - Worker-side handler name.
     * @param transfer - The `Transferable` (passed in the `[transfer]`
     *   list).
     * @param args - Positional arguments.
     * @returns The trailing args of the worker's reply.
     * @remarks **Not** tracked by the busy counter (one-shot init only).
     */
    async invokeWorkerWithTransfer(method: string, transfer: any, ...args: any[]): Promise<any[]> {
        return this._call(method, args, { tracked: false, transfer });
    }

    // --- Typed call helpers ---
    // Preferred over `invokeWorker` for new code. Each helper wraps the
    // array-tail response into the single-value contract documented by
    // the corresponding map in `worker/shared/calls/`.

    /**
     * Call a worker service (`ServiceMap` entry).
     *
     * @param name - Service key (compile-checked against `ServiceMap`).
     * @param args - Service request payload.
     * @param opts - `quiet: true` leaves the call out of the busy counter
     *   (pointer-rate streams such as the viewport hover, whose replies are
     *   not work the user waits on and would only flicker the Busy pill).
     */
    async invokeService<K extends ServiceKey>(
        name: K,
        args: ServiceArgs<K>,
        opts?: InvokeOptions,
    ): Promise<ServiceResult<K>> {
        const result = await this._call(name, [args], { tracked: !opts?.quiet });
        return result[0] as ServiceResult<K>;
    }

    /**
     * Call a service contributed by a plugin.
     *
     * Same wire shape as `invokeService`; only the name differs, being
     * namespaced by the plugin id so it cannot collide with a `ServiceMap`
     * key. Untyped here -- the plugin's own `definePluginServices` client
     * puts its call contract back on top.
     */
    async invokePluginService(
        pluginId: string,
        name: string,
        args: unknown,
        opts?: InvokeOptions,
    ): Promise<unknown> {
        const result = await this._call(pluginServiceName(pluginId, name), [args], {
            tracked: !opts?.quiet,
        });
        return result[0];
    }

    /**
     * Call a worker variadic method (`MethodMap` entry -- infrastructure /
     * hot-path events such as `bindCanvas` or `mouseMove`).
     *
     * @param name - Method key.
     * @param args - Variadic argument tuple.
     */
    async invokeMethod<K extends MethodKey>(name: K, ...args: MethodArgs<K>): Promise<MethodResult<K>> {
        const result = await this.invokeWorker(name, ...args);
        return result[0] as MethodResult<K>;
    }

    /**
     * Terminate the underlying `Worker`. After this, `isReady()` returns
     * false and no further calls may be made.
     */
    terminate(): void {
        this._worker.terminate();
        this._ready = false;
        // A deliberate terminate used to leave in-flight calls unsettled --
        // only the crash path rejected them -- so a caller awaiting one hung
        // for the life of the session.
        this._settleAllPending(new Error('Worker terminated'));
    }
}
