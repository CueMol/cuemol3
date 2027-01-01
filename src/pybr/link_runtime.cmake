# Make LINK a directory link to TARGET (the Python runtime of the pybr plugin
# in the build tree), replacing an older link.
#
# usage: cmake -DLINK=<path> -DTARGET=<dir> -P link_runtime.cmake
#
# Windows uses a junction: a symlink needs a privilege there. The old link is
# removed with rmdir, which removes a junction without following it (and
# refuses a non-empty real directory).

if (CMAKE_HOST_WIN32)
  file(TO_NATIVE_PATH "${LINK}" _link)
  file(TO_NATIVE_PATH "${TARGET}" _target)
  if (EXISTS "${LINK}")
    execute_process(COMMAND cmd /c rmdir "${_link}" RESULT_VARIABLE _res)
    if (NOT _res EQUAL 0)
      message(FATAL_ERROR "cannot remove the old runtime link: ${LINK}")
    endif ()
  endif ()
  execute_process(COMMAND cmd /c mklink /J "${_link}" "${_target}"
    RESULT_VARIABLE _res OUTPUT_QUIET)
  if (NOT _res EQUAL 0)
    message(FATAL_ERROR "cannot link ${LINK} -> ${TARGET}")
  endif ()
else ()
  file(REMOVE "${LINK}")
  file(CREATE_LINK "${TARGET}" "${LINK}" SYMBOLIC)
endif ()
