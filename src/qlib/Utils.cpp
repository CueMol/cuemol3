// -*-Mode: C++;-*-
//
// utilities
//
// $Id: Utils.cpp,v 1.7 2011/03/10 13:11:55 rishitani Exp $

#include <common.h>

#include "LString.hpp"
#include "LDebug.hpp"
#include "Utils.hpp"
#include "LExceptions.hpp"

#ifdef _WIN32
#  include "LUnicode.hpp"
#  include <sys/stat.h>
#endif

#include <filesystem>
#include "FsPath.hpp"

using namespace qlib;
namespace fs = std::filesystem;

namespace qlib {

  LString getLeafName(const LString &aPath)
  {
    return pathToUTF8(utf8ToPath(aPath).filename());
  }

LString makeRelativePath(const LString &aAbs, const LString &aBase)
{
  fs::path abspath = utf8ToPath(aAbs);
  fs::path basepath = utf8ToPath(aBase);
  if (!abspath.is_absolute() || !basepath.is_absolute())
    return aAbs; // aAbs or aBase is not absolute path

  if (abspath.root_path()!=basepath.root_path())
    return aAbs; // root names are different; cannot make relative path

  fs::path::const_iterator iter1 = abspath.begin();
  fs::path::const_iterator iter1_end = abspath.end();
  fs::path::const_iterator iter2 = basepath.begin();
  fs::path::const_iterator iter2_end = basepath.end();

  for (; iter1!=iter1_end && iter2!=iter2_end ; ++iter1, ++iter2) {
    if (*iter1!=*iter2) break;
  }

  fs::path relpath;
  //if (iter1!=iter1_end && iter2!=iter2_end) {
    for (; iter2!=iter2_end; ++iter2)
      relpath /= "..";
    for (; iter1!=iter1_end; ++iter1)
      relpath /= *iter1;
  //}

  return pathToUTF8(relpath);
}

LString makeAbsolutePath(const LString &aRel, const LString &aBase)
{
  MB_DPRINTLN("makeAbsPath rel=%s, base=%s", aRel.c_str(), aBase.c_str());

  fs::path relpath = utf8ToPath(aRel);
  fs::path basepath = utf8ToPath(aBase);
  if (relpath.is_absolute())
    return aRel; // aRel is already in abs form

  // convert to the absolute representation

  fs::path::const_iterator iter1 = relpath.begin();
  fs::path::const_iterator iter1_end = relpath.end();

  int nup = 0;
  for (; iter1!=iter1_end; ++iter1) {
    if (*iter1=="..")
      ++nup;
    else
      break;
  }

  if (nup==0) {
    // There's no up-dir ('..') string --> just concat to make abs path.
    return pathToUTF8(absolutePath(relpath, basepath));
  }

  for (; nup>0; --nup) {
    MB_ASSERT(basepath.has_parent_path());
    basepath = basepath.parent_path();
  }
  
  for (; iter1!=iter1_end; ++iter1) {
    basepath /= *iter1;
  }

  return pathToUTF8(basepath);
}

bool isAbsolutePath(const LString &aPath)
{
  return utf8ToPath(aPath).is_absolute();
}

bool isFileReadable(const LString &strpath)
{
#ifdef _WIN32
  U16Char *pwcs;

  try {
    // conv pathname
    pwcs = qlib::UTF8toUCS16(strpath);
  }
  catch (const LException &ex) {
    // conversion error
    // --> file is not readable
    //return false;

    LString msg = LString::format("isFileReadable: cannot convert UTF8 file name <%s>", strpath.c_str());
    LOG_DPRINTLN(msg);
    MB_THROW(RuntimeException, msg);
    return NULL;
  }
  
  struct _stat buf;
  int result = _wstat( (wchar_t *)pwcs, &buf );
  delete [] pwcs;
  if (result==0 && (buf.st_mode&_S_IFREG))
    return true;
#else
  fs::path path = utf8ToPath(strpath);

  if (fs::exists(path) &&
      fs::is_regular_file(path))
    return true;
#endif

  return false;
}

}

