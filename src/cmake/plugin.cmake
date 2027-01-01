# Native plugins of libcuemol2.
#
# cuemol_add_plugin(<name>
#   SOURCES <file>...
#   [OUTPUT_DIR <dir>]   # build-tree plugin directory (default: next to libcuemol2)
#   [NO_INSTALL])        # do not install (a plugin only the tests use)
#
# Makes the MODULE library <name> that libcuemol2 loads at start-up (see
# libcuemol2_api/plugin_api.hpp for the entry points it has to export, and
# libcuemol2_api/plugin.hpp for the loading rules).
#
# A plugin lives in a directory of its own, <plugin dir>/<name>/, together
# with everything only it needs; the library is <name>.so (<name>.dll on
# Windows). The plugin directory is <directory of libcuemol2>/plugins, both
# in the build tree and after installation, so the same rule finds it there.
#
# Rules this function sets up:
# - The plugin links libcuemol2 and nothing libcuemol2 already holds. The
#   module static libraries (qlib, qsys, ...) are not linked and their usage
#   requirements are not used either: a second copy of them would end up in
#   the plugin, and on Windows they carry <MOD>_EXPORTS, which would turn the
#   <MOD>_API macros into dllexport instead of dllimport.
# - Only the include directories and definitions of the external header
#   dependencies (fmt/spdlog, oneTBB) are passed, for compiling.
# - The symbol visibility is left as in libcuemol2 (not hidden): the plugin
#   shares polymorphic classes with it.

function(cuemol_add_plugin _name)
  cmake_parse_arguments(_arg "NO_INSTALL" "OUTPUT_DIR" "SOURCES" ${ARGN})

  add_library(${_name} MODULE ${_arg_SOURCES})

  if (_arg_OUTPUT_DIR)
    set(_out_dir "${_arg_OUTPUT_DIR}/${_name}")
  else ()
    set(_out_dir "$<TARGET_FILE_DIR:cuemol2>/plugins/${_name}")
  endif ()

  if (WIN32)
    set(_suffix ".dll")
  else ()
    # The loader looks for <name>.so on macOS too (CMake's MODULE default).
    set(_suffix ".so")
  endif ()

  # $<1:...>: a generator expression keeps multi-config generators from
  # appending a per-configuration subdirectory.
  set_target_properties(${_name} PROPERTIES
    PREFIX ""
    OUTPUT_NAME "${_name}"
    SUFFIX "${_suffix}"
    LIBRARY_OUTPUT_DIRECTORY "$<1:${_out_dir}>"
    RUNTIME_OUTPUT_DIRECTORY "$<1:${_out_dir}>"
    POSITION_INDEPENDENT_CODE ON
  )

  target_include_directories(${_name} PRIVATE
    ${CMAKE_SOURCE_DIR}/src
    ${CMAKE_BINARY_DIR}/src
    ${Boost_INCLUDE_DIRS}
    $<TARGET_PROPERTY:spdlog::spdlog,INTERFACE_INCLUDE_DIRECTORIES>
  )
  target_compile_definitions(${_name} PRIVATE
    $<TARGET_PROPERTY:spdlog::spdlog,INTERFACE_COMPILE_DEFINITIONS>
  )
  if (ENABLE_TBB)
    target_include_directories(${_name} PRIVATE
      $<TARGET_PROPERTY:TBB::tbb,INTERFACE_INCLUDE_DIRECTORIES>)
  endif ()

  if (WIN32)
    # Import the <MOD>_API symbols of cuemol2.dll.
    target_compile_definitions(${_name} PRIVATE LINK_SHARED)
  endif ()

  target_link_libraries(${_name} PRIVATE cuemol2)

  # From <prefix>/lib/plugins/<name>/ back to the libcuemol2 it extends.
  if (APPLE)
    set_target_properties(${_name} PROPERTIES INSTALL_RPATH "@loader_path/../..")
  elseif (UNIX)
    set_target_properties(${_name} PROPERTIES INSTALL_RPATH "$ORIGIN/../..")
  endif ()

  if (NOT _arg_NO_INSTALL)
    if (WIN32)
      set(_dest "${CMAKE_INSTALL_BINDIR}/plugins/${_name}")
    else ()
      set(_dest "${CMAKE_INSTALL_LIBDIR}/plugins/${_name}")
    endif ()
    install(TARGETS ${_name}
      LIBRARY DESTINATION "${_dest}"
      RUNTIME DESTINATION "${_dest}")
  endif ()
endfunction()
