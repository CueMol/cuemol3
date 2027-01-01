// -*-Mode: C++;-*-
//
// Test plugin: registers the class TestPlugObj
//

#include <common.h>

#include <libcuemol2_api/plugin_api.hpp>

extern void testplug_regClasses();
extern void testplug_unregClasses();

const char *cuemol_plugin_build_id()
{
    return CUEMOL_PLUGIN_BUILD_ID;
}

int cuemol_plugin_init(const char *)
{
    testplug_regClasses();
    return 0;
}

void cuemol_plugin_fini()
{
    testplug_unregClasses();
}
