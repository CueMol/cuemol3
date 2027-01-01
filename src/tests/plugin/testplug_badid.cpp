// -*-Mode: C++;-*-
//
// Test plugin that claims to come from another build: must not be loaded
//

#include <common.h>

#include <libcuemol2_api/plugin_api.hpp>

const char *cuemol_plugin_build_id()
{
    return "0.0.0.0+another-build";
}

int cuemol_plugin_init(const char *)
{
    return 0;
}

void cuemol_plugin_fini() {}
