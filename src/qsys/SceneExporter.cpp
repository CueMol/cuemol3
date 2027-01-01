// -*-Mode: C++;-*-
//
// Scene exporter
//
// $Id: SceneExporter.cpp,v 1.5 2011/01/03 16:47:05 rishitani Exp $

#include <common.h>

#include "SceneExporter.hpp"

#include <filesystem>
#include <qlib/FsPath.hpp>

namespace fs = std::filesystem;
using namespace qsys;

SceneExporter::~SceneExporter()
{
}

int SceneExporter::getCatID() const
{
  return IOH_CAT_RENDTOFILE;
}

/// attach to and lock the target object
void SceneExporter::attach(ScenePtr pScene)
{
  // TO DO: lock scene
  m_pClient = pScene;
}

/// detach from the target object
ScenePtr SceneExporter::detach()
{
  // TO DO: unlock scene
  ScenePtr p = m_pClient;
  m_pClient = ScenePtr();
  return p;
}

LString SceneExporter::makeRelSubPath(const LString &sub_name)
{
  const LString &str_mainpath = getPath();
  const LString &str_subpath_orig = getPath(sub_name);

  if (str_mainpath.isEmpty()) {
    MB_THROW(qlib::RuntimeException, "makeRelSubPath: main path is empty");
    return LString();
  }
  if (str_subpath_orig.isEmpty()) {
    MB_THROW(qlib::RuntimeException, "makeRelSubPath: sub path is empty");
    return LString();
  }

  LString rval;

  // Check and modify the mainpath to absolute form
  fs::path mainpath = qlib::utf8ToPath(str_mainpath);
  if (!mainpath.is_absolute()) {
    // Make mainpath to be absolute using current_path() (= PWD)
    mainpath = fs::absolute(mainpath);
    setPath(qlib::pathToUTF8(mainpath));
  }
  fs::path base_path = mainpath.parent_path();

  // Check and modify the inc file path
  fs::path subpath = qlib::utf8ToPath(str_subpath_orig);
  if (!subpath.is_absolute()) {
    // subpath is relative path (to the base_path) ==> return it
    rval = str_subpath_orig;
    subpath = qlib::absolutePath(subpath, base_path);
    // rewrite subpath with abs subpath
    setPath(sub_name, qlib::pathToUTF8(subpath));

  }
  else {
    // subpath is absolute path
    // make the inc-file path relative ==> return it
    rval = qlib::makeRelativePath(str_subpath_orig, qlib::pathToUTF8(base_path));
  }

  return rval;
}

CameraPtr SceneExporter::getCamera() const
{
  if (m_pCamera.isnull()) {
    return m_pClient->getCamera(m_cameraName);
  }

  return m_pCamera;
}

