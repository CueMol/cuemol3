# Native plugin loading test.
#
# Two plugins only this test uses, and a test executable that links the
# cuemol2 shared library alone, as a plugin does. (The other test executables
# link the module static libraries; a plugin loaded into one of them would
# meet a second, uninitialized copy of qlib inside libcuemol2.)
#
# The test plugins go to a directory of their own, not to the plugin
# directory next to libcuemol2, so nothing but this test loads them.

set(CUEMOL2_TEST_PLUGIN_DIR "${CMAKE_BINARY_DIR}/test_plugins")

# testplug: registers the class TestPlugObj (generated wrapper + loader).
set(TESTPLUG_SRCS
  testplug.cpp
)
set(TESTPLUG_MCWG_QIFS
  TestPlugObj.qif
)
MCWRAPGEN_CLASS(TESTPLUG_SRCS ${TESTPLUG_MCWG_QIFS})
MCWRAPGEN_MODULE(TESTPLUG_SRCS testplug.moddef ${TESTPLUG_MCWG_QIFS})
# MCWRAPGEN_SCR_WRAPPERS is not called on purpose: the class must not enter
# the script wrapper tables of the application.

cuemol_add_plugin(testplug
  SOURCES ${TESTPLUG_SRCS} ${MCWG_HEADERS}
  OUTPUT_DIR "${CUEMOL2_TEST_PLUGIN_DIR}"
  NO_INSTALL)
target_include_directories(testplug PRIVATE ${CMAKE_CURRENT_SOURCE_DIR})

# testplug_badid: reports the build id of another build.
cuemol_add_plugin(testplug_badid
  SOURCES testplug_badid.cpp
  OUTPUT_DIR "${CUEMOL2_TEST_PLUGIN_DIR}"
  NO_INSTALL)

add_executable(test_plugin
  test_plugin.cpp
)
target_include_directories(test_plugin PRIVATE
  ${CMAKE_SOURCE_DIR}/src
  ${CMAKE_BINARY_DIR}/src
  ${Boost_INCLUDE_DIRS}
  $<TARGET_PROPERTY:spdlog::spdlog,INTERFACE_INCLUDE_DIRECTORIES>
)
target_compile_definitions(test_plugin PRIVATE
  $<TARGET_PROPERTY:spdlog::spdlog,INTERFACE_COMPILE_DEFINITIONS>
  CUEMOL2_SYSCONFIG_PATH="${CUEMOL2_TEST_SYSCONFIG}"
  CUEMOL2_TEST_PLUGIN_DIR="${CUEMOL2_TEST_PLUGIN_DIR}"
)
if (WIN32)
  target_compile_definitions(test_plugin PRIVATE LINK_SHARED)
endif ()
target_link_libraries(test_plugin PRIVATE cuemol2 GTest::gtest)
add_dependencies(test_plugin testplug testplug_badid)

# The pybr plugin (embedded Python), when this build makes it.
if (TARGET pybr)
  target_compile_definitions(test_plugin PRIVATE CUEMOL2_TEST_PYBR)
  add_dependencies(test_plugin pybr)
endif ()
gtest_discover_tests(test_plugin PROPERTIES LABELS "test_plugin")
