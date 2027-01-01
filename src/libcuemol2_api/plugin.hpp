// -*-Mode: C++;-*-
//
// Native plugin loading (host side)
//
// Kept apart from loader.hpp on purpose: this header uses <filesystem>
// (C++17), and the UXP GUI includes loader.hpp in a Windows build that is
// compiled without C++17.
//

#pragma once

#include <filesystem>
#include <string>
#include <vector>

#include "api.hpp"

namespace cuemol2 {

/// The build id of this libcuemol2 (CUEMOL_PLUGIN_BUILD_ID of plugin_api.hpp).
LIBCUEMOL_API const char *getBuildId() noexcept;

/// The directory of the plugins that ship with libcuemol2:
/// <directory of the libcuemol2 shared library>/plugins.
/// Empty if the location of libcuemol2 cannot be determined.
LIBCUEMOL_API std::filesystem::path getBundledPluginDir();

/// Load the plugins found in the directories, in the order given.
///
/// A plugin is a subdirectory <name> that holds the shared library
/// <name>.so (<name>.dll on Windows). A directory that does not exist is
/// skipped. When the same name occurs more than once (also across calls)
/// only the first one is loaded. Names listed in skip are not loaded.
/// A plugin that cannot be opened, lacks an entry point, was made by another
/// build, or fails to initialize is reported to the log and left out; none of
/// these makes the call fail.
///
/// Returns the names of the plugins this call loaded.
LIBCUEMOL_API std::vector<std::string> loadPlugins(
    const std::vector<std::filesystem::path> &dirs, const char *confpath,
    const std::vector<std::string> &skip);

/// Finalize the loaded plugins in the reverse order of loading.
/// The libraries stay mapped.
LIBCUEMOL_API void finiPlugins() noexcept;

}  // namespace cuemol2
