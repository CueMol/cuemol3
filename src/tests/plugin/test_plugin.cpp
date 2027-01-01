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
