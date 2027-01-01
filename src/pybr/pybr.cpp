//
// pybr: python bridge module
//

#include <common.h>

#include <filesystem>

#include <libcuemol2_api/plugin_api.hpp>
#include <qlib/DynLib.hpp>
#include <qlib/FsPath.hpp>
#include <qlib/LString.hpp>
namespace fs = std::filesystem;

#include <Python.h>
#include "pybr.hpp"
#include "wrapper.hpp"
#include "PythonBridge.hpp"

extern void pybr_regClasses();
extern void pybr_unregClasses();

// internal dummy module functions
namespace {
PyObject *initCueMol(PyObject *self, PyObject *args)
{
    return Py_BuildValue("");
}

PyObject *finiCueMol(PyObject *self, PyObject *args)
{
    return Py_BuildValue("");
}

PyObject *isInitialized(PyObject *self, PyObject *args)
{
    Py_RETURN_TRUE;
}
}  // namespace

static PyMethodDef module_methods[] = {
    {"initCueMol", (PyCFunction)initCueMol, METH_VARARGS,
     "initialize CueMol system.\n"},
    {"finiCueMol", (PyCFunction)finiCueMol, METH_VARARGS, "finalize CueMol system.\n"},
    {"isInitialized", (PyCFunction)isInitialized, METH_VARARGS,
     "check initialization.\n"},
    {NULL, NULL, 0, NULL}};

namespace pybr {

PyObject *initModuleFunc(void)
{
    auto m = wrapperInit();
    PyModule_AddFunctions(m, module_methods);
    return m;
}

namespace {

/// This plugin started the interpreter (and so has to finalize it).
bool g_bEmbedInit = false;

/// The classes of this module are registered.
bool g_bClassesRegistered = false;

/// The directory this plugin lives in (<plugin dir>/pybr). Everything the
/// plugin needs besides libcuemol2 is found relative to it: the Python
/// runtime in python/, the cuemol package in scripts/.
fs::path getPluginDir()
{
    const fs::path self =
        qlib::DynLib::getModulePath(reinterpret_cast<const void *>(&initModuleFunc));
    return self.parent_path();
}

/// Report a failed PyStatus and release the config.
bool failWith(const PyStatus &status, PyConfig *config, const char *what)
{
    LOG_DPRINTLN("Python> %s failed: %s", what,
                 status.err_msg != nullptr ? status.err_msg : "(no message)");
    PyConfig_Clear(config);
    return false;
}

/// Paths go to Python as wide strings: fs::path::wstring() is the native
/// form on Windows (no narrow code page in between) and a conversion of the
/// native narrow form elsewhere.
bool appendSearchPath(PyConfig *config, const fs::path &path)
{
    const PyStatus status =
        PyWideStringList_Append(&config->module_search_paths, path.wstring().c_str());
    return !PyStatus_Exception(status);
}

/// Start the interpreter on the runtime that ships in the plugin directory.
/// Returns false (after logging why) instead of terminating the process: a
/// broken runtime must not take the application down.
bool initEmbedWithPluginDir(const fs::path &pluginDir)
{
    std::error_code ec;
    const fs::path pythonHome = pluginDir / "python";
    if (!fs::is_directory(pythonHome, ec)) {
        LOG_DPRINTLN("Python> runtime not found: %s",
                     qlib::pathToUTF8(pythonHome).c_str());
        return false;
    }

    PyConfig config;
    PyConfig_InitIsolatedConfig(&config);

    PyStatus status = PyConfig_SetBytesString(&config, &config.program_name, "cuemol2");
    if (PyStatus_Exception(status)) return failWith(status, &config, "program_name");

    status = PyConfig_SetString(&config, &config.home, pythonHome.wstring().c_str());
    if (PyStatus_Exception(status)) return failWith(status, &config, "home");

    LOG_DPRINTLN("Python> PythonHome=%s", qlib::pathToUTF8(pythonHome).c_str());

    // The search path is set in full: the standard library of the bundled
    // runtime, and the cuemol package next to it. Nothing outside the plugin
    // directory is searched.
    config.module_search_paths_set = 1;
#ifdef WIN32
    // Windows layout of the runtime: Lib/ (standard library), DLLs/ (extension
    // modules), Lib/site-packages.
    const fs::path libPath = pythonHome / "Lib";
    const bool ok = appendSearchPath(&config, libPath) &&
                    appendSearchPath(&config, pythonHome / "DLLs") &&
                    appendSearchPath(&config, libPath / "site-packages") &&
                    appendSearchPath(&config, pluginDir / "scripts");
#else
    const LString verdir =
        LString::format("python%d.%d", PY_MAJOR_VERSION, PY_MINOR_VERSION);
    const fs::path libPath = pythonHome / "lib" / verdir.c_str();
    const bool ok = appendSearchPath(&config, libPath) &&
                    appendSearchPath(&config, libPath / "lib-dynload") &&
                    appendSearchPath(&config, libPath / "site-packages") &&
                    appendSearchPath(&config, pluginDir / "scripts");
#endif
    if (!ok) {
        LOG_DPRINTLN("Python> cannot set the module search path");
        PyConfig_Clear(&config);
        return false;
    }

    status = Py_InitializeFromConfig(&config);
    if (PyStatus_Exception(status)) return failWith(status, &config, "initialization");
    PyConfig_Clear(&config);

    return true;
}

bool initEmbedPython()
{
    if (Py_IsInitialized()) {
        LOG_DPRINTLN("Python> already initialized.");
        g_bEmbedInit = false;
        return true;
    }

    PyImport_AppendInittab("_cuemol_internal", &initModuleFunc);

    if (!initEmbedWithPluginDir(getPluginDir())) {
        return false;
    }
    g_bEmbedInit = true;

    // Redirect stdout/err to the logwindow
    PyRun_SimpleString(
        "import sys\n"
        "import _cuemol_internal as ci\n"
        "class CatchOutErr:\n"
        "    def __init__(self):\n"
        "        self.value = ''\n"
        "    def write(self, txt):\n"
        "        ci.print(txt)\n"
        "    def flush(self):\n"
        "        pass\n"
        "catchOutErr = CatchOutErr()\n"
        "sys.stdout = catchOutErr\n"
        "sys.stderr = catchOutErr\n");

    LOG_DPRINTLN("Python> initialize OK.");
    LOG_DPRINTLN("Python> %s.", Py_GetVersion());

    return true;
}

}  // namespace

bool init(const char *)
{
    // The classes are registered only once the interpreter runs, so that
    // "the class PythonBridge exists" means "Python is usable".
    if (!initEmbedPython()) return false;

    pybr_regClasses();
    g_bClassesRegistered = true;
    return true;
}

void fini()
{
    if (g_bClassesRegistered) {
        pybr_unregClasses();
        g_bClassesRegistered = false;
    }
    if (g_bEmbedInit) {
        Py_Finalize();
        g_bEmbedInit = false;
    }
}

}  // namespace pybr

//////////
// Native plugin entry points (libcuemol2_api/plugin_api.hpp)

const char *cuemol_plugin_build_id()
{
    return CUEMOL_PLUGIN_BUILD_ID;
}

int cuemol_plugin_init(const char *confpath)
{
    return pybr::init(confpath) ? 0 : 1;
}

void cuemol_plugin_fini()
{
    pybr::fini();
}
