// Native plugin loading (libcuemol2_api/plugin.hpp).
//
// This executable links the cuemol2 shared library only, as a plugin does:
// the plugins it loads must meet the same ClassRegistry as this test.

#include <common.h>

#include <algorithm>
#include <filesystem>
#include <string>
#include <vector>

#include <gtest/gtest.h>

#include <libcuemol2_api/loader.hpp>
#include <libcuemol2_api/plugin.hpp>
#include <qlib/ClassRegistry.hpp>
#include <qlib/LString.hpp>

namespace fs = std::filesystem;

int main(int argc, char **argv)
{
    ::testing::InitGoogleTest(&argc, argv);
    cuemol2::init_qlib();
    const int initResult = cuemol2::init(CUEMOL2_SYSCONFIG_PATH, false);
    int result = 1;
    if (initResult == 0) {
        result = RUN_ALL_TESTS();
    }
    cuemol2::fini();
    cuemol2::fini_qlib();
    return result;
}

#ifdef CUEMOL2_TEST_PYBR
#include <qlib/LScrObjects.hpp>
#include <qlib/LVarArgs.hpp>

namespace {
// Run Python source through PythonBridge.runString, the way a script host
// does. Returns false if the call reported an error.
bool runPython(const char *src)
{
    qlib::ClassRegistry *pReg = qlib::ClassRegistry::getInstance();
    auto *pBridge =
        dynamic_cast<qlib::LScriptable *>(pReg->getSingletonObj("PythonBridge"));
    if (pBridge == nullptr) return false;
    qlib::LVarArgs args(1);
    args.at(0).setStringValue(src);
    try {
        return pBridge->invokeMethod("runString", args);
    } catch (const qlib::LException &) {
        return false;
    }
}
}  // namespace

// The pybr plugin next to libcuemol2 was loaded by cuemol2::init() (in main),
// with everything it needs found inside its own directory:
// - the Python runtime and its extension modules (NumPy: on Linux this fails
//   unless the plugin is opened with RTLD_GLOBAL),
// - the cuemol package and the generated wrapper classes (getService returns
//   a wrapper object),
// - the ndarray bridge of the package (absent from the old pybr scripts).
// This test comes first: the next one finalizes every plugin.
TEST(PluginTest, PybrRunsPythonWithNumpyAndCuemol)
{
    qlib::ClassRegistry *pReg = qlib::ClassRegistry::getInstance();
    ASSERT_TRUE(pReg->isRegistered("PythonBridge"));

    EXPECT_TRUE(
        runPython("import numpy\n"
                  "assert numpy.arange(3).sum() == 3\n"));
    EXPECT_TRUE(
        runPython("import cuemol.scripts\n"
                  "from cuemol import internal\n"
                  "sm = internal.getService('SceneManager')\n"
                  "assert type(sm).__name__ == 'SceneManager'\n"
                  "assert callable(internal.toNDArray)\n"));

    // A host calls a function with a string, and gets a string or the error.
    auto *pBridge =
        dynamic_cast<qlib::LScriptable *>(pReg->getSingletonObj("PythonBridge"));
    ASSERT_NE(pBridge, nullptr);
    qlib::LVarArgs args(3);
    args.at(0).setStringValue("json");
    args.at(1).setStringValue("loads");
    args.at(2).setStringValue("\"\\u00e9\"");
    ASSERT_TRUE(pBridge->invokeMethod("callFunction", args));
    EXPECT_EQ(args.retval().getStringValue(), "\xc3\xa9");
    args.at(2).setStringValue("{");
    EXPECT_THROW(pBridge->invokeMethod("callFunction", args), qlib::LException);

    // A Python exception is reported, not swallowed.
    EXPECT_FALSE(runPython("raise RuntimeError('expected by the test')\n"));
}
#endif

// The plugin of the build is loaded and its class reaches the registry of
// libcuemol2; the plugin of another build is left out; a missing directory
// is not an error; finalizing takes the class away again.
TEST(PluginTest, LoadsMatchingBuildOnly)
{
    qlib::ClassRegistry *pReg = qlib::ClassRegistry::getInstance();
    ASSERT_NE(pReg, nullptr);
    ASSERT_FALSE(pReg->isRegistered("TestPlugObj"));

    const fs::path plugdir(CUEMOL2_TEST_PLUGIN_DIR);
    const std::vector<std::string> loaded = cuemol2::loadPlugins(
        {plugdir / "no_such_dir", plugdir}, CUEMOL2_SYSCONFIG_PATH, {});

    EXPECT_EQ(loaded, std::vector<std::string>{"testplug"});
    EXPECT_TRUE(pReg->isRegistered("TestPlugObj"));

    // The same name is not loaded twice.
    EXPECT_TRUE(cuemol2::loadPlugins({plugdir}, CUEMOL2_SYSCONFIG_PATH, {}).empty());

    cuemol2::finiPlugins();
    EXPECT_FALSE(pReg->isRegistered("TestPlugObj"));

    // A name in the skip list is not loaded.
    EXPECT_TRUE(
        cuemol2::loadPlugins({plugdir}, CUEMOL2_SYSCONFIG_PATH, {"testplug"}).empty());
    EXPECT_FALSE(pReg->isRegistered("TestPlugObj"));
}
