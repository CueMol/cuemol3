// -*-Mode: C++;-*-
//
// Native plugin loading (host side)
//

#include <common.h>

#include "plugin.hpp"

#include <algorithm>
#include <system_error>
#include <typeinfo>

#include <qlib/DynLib.hpp>
#include <qlib/FsPath.hpp>
#include <qlib/LExceptions.hpp>
#include <qlib/qlib.hpp>

#include "plugin_api.hpp"

namespace fs = std::filesystem;
using qlib::DynLib;
using qlib::LString;

namespace cuemol2 {

namespace {

#ifdef WIN32
const char *const PLUGIN_SUFFIX = ".dll";
#else
// CMake names a MODULE library *.so on macOS as well.
const char *const PLUGIN_SUFFIX = ".so";
#endif

typedef const char *(*BuildIdFunc)();
typedef int (*InitFunc)(const char *);
typedef void (*FiniFunc)();

struct LoadedPlugin
{
    std::string name;
    FiniFunc fini;
};

/// The plugins whose init succeeded, in the order of loading.
std::vector<LoadedPlugin> &loadedPlugins()
{
    static std::vector<LoadedPlugin> s_plugins;
    return s_plugins;
}

bool isLoaded(const std::string &name)
{
    for (const LoadedPlugin &p : loadedPlugins()) {
        if (p.name == name) return true;
    }
    return false;
}

/// Load one plugin. Returns false (after reporting why) if it is left out.
bool loadOne(const std::string &name, const fs::path &libpath, const char *confpath)
{
    const LString logpath = qlib::pathToUTF8(libpath);

    DynLib lib;
    if (!lib.open(libpath)) {
        LOG_DPRINTLN("Plugin> cannot open %s: %s", logpath.c_str(),
                     lib.getError().c_str());
        return false;
    }

    BuildIdFunc fnBuildId =
        reinterpret_cast<BuildIdFunc>(lib.getSymbol("cuemol_plugin_build_id"));
    InitFunc fnInit = reinterpret_cast<InitFunc>(lib.getSymbol("cuemol_plugin_init"));
    FiniFunc fnFini = reinterpret_cast<FiniFunc>(lib.getSymbol("cuemol_plugin_fini"));
    if (fnBuildId == nullptr || fnInit == nullptr || fnFini == nullptr) {
        LOG_DPRINTLN("Plugin> %s is not a CueMol plugin (an entry point is missing)",
                     logpath.c_str());
        return false;
    }

    const char *pluginId = fnBuildId();
    if (pluginId == nullptr || std::string(pluginId) != getBuildId()) {
        LOG_DPRINTLN(
            "Plugin> %s was made by another build (%s, this is %s): not loaded",
            logpath.c_str(), pluginId != nullptr ? pluginId : "(null)", getBuildId());
        return false;
    }

    try {
        const int result = fnInit(confpath);
        if (result != 0) {
            LOG_DPRINTLN("Plugin> %s failed to initialize (%d)", name.c_str(), result);
            return false;
        }
    } catch (const qlib::LException &e) {
        LOG_DPRINTLN("Plugin> %s failed to initialize: <%s> %s", name.c_str(),
                     typeid(e).name(), e.getMsg().c_str());
        return false;
    } catch (...) {
        LOG_DPRINTLN("Plugin> %s failed to initialize: unknown exception",
                     name.c_str());
        return false;
    }

    loadedPlugins().push_back(LoadedPlugin{name, fnFini});
    LOG_DPRINTLN("Plugin> loaded %s", name.c_str());
    return true;
}

}  // namespace

const char *getBuildId() noexcept
{
    return CUEMOL_PLUGIN_BUILD_ID;
}

fs::path getBundledPluginDir()
{
    // Any address inside this shared library will do.
    const fs::path self =
        DynLib::getModulePath(reinterpret_cast<const void *>(&getBuildId));
    if (self.empty()) return fs::path();
    return self.parent_path() / "plugins";
}

std::vector<std::string> loadPlugins(const std::vector<fs::path> &dirs,
                                     const char *confpath,
                                     const std::vector<std::string> &skip)
{
    std::vector<std::string> result;

    for (const fs::path &dir : dirs) {
        std::error_code ec;
        if (dir.empty() || !fs::is_directory(dir, ec)) continue;

        // Sorted, so that the order of loading does not depend on the file system.
        std::vector<fs::path> subdirs;
        for (fs::directory_iterator it(dir, ec), end; !ec && it != end;
             it.increment(ec)) {
            std::error_code ec2;
            if (it->is_directory(ec2)) subdirs.push_back(it->path());
        }
        std::sort(subdirs.begin(), subdirs.end());

        for (const fs::path &subdir : subdirs) {
            const fs::path stem = subdir.filename();
            fs::path libpath = subdir / stem;
            libpath += PLUGIN_SUFFIX;
            if (!fs::is_regular_file(libpath, ec)) continue;

            const std::string name = qlib::pathToUTF8(stem).c_str();
            if (std::find(skip.begin(), skip.end(), name) != skip.end()) continue;
            if (isLoaded(name)) continue;

            if (loadOne(name, libpath, confpath)) result.push_back(name);
        }
    }

    return result;
}

void finiPlugins() noexcept
{
    std::vector<LoadedPlugin> &plugins = loadedPlugins();
    while (!plugins.empty()) {
        const LoadedPlugin plugin = plugins.back();
        plugins.pop_back();
        try {
            plugin.fini();
        } catch (...) {
            LOG_DPRINTLN("Plugin> %s threw in its finalization", plugin.name.c_str());
        }
    }
}

}  // namespace cuemol2
