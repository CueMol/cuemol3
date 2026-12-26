/**
 * @file worker/server/services/serviceModules.ts
 * @description The service modules of this build, collected by the bundler.
 *
 * The only place worker code uses `import.meta.glob`. A host's entry (the
 * Web Worker's `worker_launcher.ts`) imports the table and hands it to
 * `registerAllServices`; engine code must not import it, so that a host with
 * another way of collecting modules can bring its own table.
 */

import type { ServiceModule, ServiceModules } from './index';

const core = import.meta.glob(['./*.service.ts', './*/*.service.ts'], { eager: true }) as Record<
    string,
    ServiceModule
>;

/**
 * The built-in plugins' modules (`src/plugins/<id>/worker/`).
 *
 * A separate glob from the core one on purpose: these register under a
 * namespaced name and are NOT declared in `ServiceMap`, so keeping the two
 * sets apart is what lets `calls/index.test.ts` go on asserting an exact
 * one-for-one match between the map and the core registrations.
 */
const plugins = import.meta.glob(['../../../../plugins/*/worker/*.service.ts'], {
    eager: true,
}) as Record<string, ServiceModule>;

/** `.../plugins/<id>/worker/<name>.service.ts` gives `<id>`. */
function pluginIdFromPath(path: string): string {
    const m = /\/plugins\/([^/]+)\/worker\//.exec(path);
    if (!m) throw new Error(`cannot read the plugin id from ${path}`);
    return m[1];
}

export const SERVICE_MODULES: ServiceModules = {
    core: Object.keys(core).sort().map((path) => ({ path, module: core[path] })),
    plugins: Object.keys(plugins).sort().map((path) => ({
        path,
        pluginId: pluginIdFromPath(path),
        module: plugins[path],
    })),
};
