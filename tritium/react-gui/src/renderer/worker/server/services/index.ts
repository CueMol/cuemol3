/**
 * @file worker/server/services/index.ts
 * @description Installs service modules on an engine.
 *
 * The modules come from the host as a table (`serviceModules.ts` for the Web
 * Worker), so nothing here depends on how they were collected.
 */

import type { CueMol } from '@cuemol/core/src/cuemol';
import type { WorkerService } from '@renderer/worker/server/WorkerService';
import type { ServiceFn, ServiceKey } from '@renderer/worker/shared/calls';
import { pluginServiceName } from '@renderer/worker/shared/pluginCalls';

type AnyServiceFn = ServiceFn<ServiceKey>;

/** What a `*.service.ts` module exports. */
export interface ServiceModule {
    /** The callable services, by name. */
    services?: Record<string, AnyServiceFn>;
    /**
     * Adds what the module contributes other than services: a console dialect,
     * ops for the catalogue. Called once per engine, so it must stand being
     * called again.
     */
    register?: () => void;
    /**
     * Called when the engine has started, for what has to ask the C++ library
     * first. Once per engine, like `register`.
     */
    engineReady?: (cm: CueMol) => void;
}

/** The service modules of a build, in registration order. */
export interface ServiceModules {
    core: readonly { path: string; module: ServiceModule }[];
    plugins: readonly { path: string; pluginId: string; module: ServiceModule }[];
}

/** Install every `services` entry a module exports, under `nameOf(entry)`. */
function registerModule(
    svc: WorkerService,
    path: string,
    m: ServiceModule,
    nameOf: (serviceName: string) => string,
): void {
    if (!m.services && !m.register && !m.engineReady) {
        console.warn(`services: skipping ${path} (no 'services', 'register' or 'engineReady' export)`);
        return;
    }
    m.register?.();
    if (m.engineReady) svc.onEngineReady(m.engineReady);
    for (const [serviceName, fn] of Object.entries(m.services ?? {})) {
        if (typeof fn !== 'function') continue;
        // The table has string keys at runtime; cast to the typed
        // ServiceKey domain so `svc.register` enforces ServiceFn<K>. A name
        // not in ServiceMap would compile but produce a runtime warning at
        // first invocation (unknown method) -- which is exactly the state a
        // plugin service is in, hence the namespaced name.
        svc.register(nameOf(serviceName) as ServiceKey, fn as ServiceFn<ServiceKey>);
    }
}

/** Install every module of the table: core services by name, a plugin's under its prefix. */
export function registerAllServices(svc: WorkerService, modules: ServiceModules): void {
    for (const { path, module } of modules.core) {
        registerModule(svc, path, module, (name) => name);
    }
    for (const { path, pluginId, module } of modules.plugins) {
        registerModule(svc, path, module, (name) => pluginServiceName(pluginId, name));
    }
}
