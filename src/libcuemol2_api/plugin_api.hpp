// -*-Mode: C++;-*-
//
// Entry points of a native plugin
//
// A native plugin is a shared library that libcuemol2 loads at start-up from
// <directory of libcuemol2>/plugins/<name>/<name>.so (.dll on Windows). It
// is built together with libcuemol2 (see cuemol_add_plugin in
// src/cmake/plugin.cmake) and exports the three functions below.
//

#pragma once

#include <version.hpp>

#ifdef WIN32
#define CUEMOL_PLUGIN_EXPORT extern "C" __declspec(dllexport)
#else
#define CUEMOL_PLUGIN_EXPORT extern "C" __attribute__((visibility("default")))
#endif

/// Identifies the build (version and commit). A plugin uses the C++ classes
/// of libcuemol2 directly, so it only works with the very build it was made
/// in; libcuemol2 does not load a plugin whose id differs from its own.
#define CUEMOL_PLUGIN_BUILD_ID STRPRODUCTVER "+" STRBUILD_ID

/// Return CUEMOL_PLUGIN_BUILD_ID.
CUEMOL_PLUGIN_EXPORT const char *cuemol_plugin_build_id();

/// Register the classes (and stream handlers) of the plugin.
/// confpath is the system configuration file cuemol2::init() was given.
/// Return zero on success; on a non-zero value the plugin counts as not
/// loaded and cuemol_plugin_fini() is not called.
CUEMOL_PLUGIN_EXPORT int cuemol_plugin_init(const char *confpath);

/// Undo cuemol_plugin_init(). Called before the modules of libcuemol2 are
/// finalized. The library stays mapped afterwards.
CUEMOL_PLUGIN_EXPORT void cuemol_plugin_fini();
