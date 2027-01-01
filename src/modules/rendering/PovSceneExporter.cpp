// -*-Mode: C++;-*-
//
// POV-Ray scene output class
//
// $Id: PovSceneExporter.cpp,v 1.8 2011/04/11 11:37:29 rishitani Exp $

#include <common.h>

#include "PovSceneExporter.hpp"
#include "PovDisplayContext.hpp"

#include <qlib/LClassUtils.hpp>
#include <qlib/ClassRegistry.hpp>
#include <qlib/LStream.hpp>

#include <qsys/qsys.hpp>

#include <filesystem>
#include <qlib/FsPath.hpp>
namespace fs = std::filesystem;

using namespace render;
using qsys::ScenePtr;
using qsys::CameraPtr;
using qsys::ViewPtr;

PovSceneExporter::PovSceneExporter()
     : m_bPerspective(true), m_bMakeRelIncPath(true)
{
  m_bUseClipZ = false;
  m_bPostBlend = false;

  m_bEnableEdgeLines = true;

  //default: no crease limit
  m_dCreaseLimit = -1.0; //qlib::toRadian(85.0);

  m_dEdgeRise = 0.5;

  m_bWritePix = false;
}

PovSceneExporter::~PovSceneExporter()
{
}

void PovSceneExporter::write()
{
  PovDisplayContext *ppovdc = MB_NEW PovDisplayContext();

  LString str_povpath = getPath();
  LString str_incpath = getPath("inc");

  // Check and mangle the path names
  if (m_bMakeRelIncPath) {
    if (!str_povpath.isEmpty() && !str_incpath.isEmpty()) {
      // Check and modify the main pov file path
      fs::path povpath = qlib::utf8ToPath(str_povpath);
      if (!povpath.is_absolute()) {
        povpath = fs::absolute(povpath);
        setPath(qlib::pathToUTF8(povpath));
      }
      fs::path base_path = povpath.parent_path();
      ppovdc->setImageBaseDir(qlib::pathToUTF8(base_path));
      // Check and modify the inc file path
      fs::path incpath = qlib::utf8ToPath(str_incpath);
      if (!incpath.is_absolute()) {
        ppovdc->setIncFileName(str_incpath);
        incpath = qlib::absolutePath(incpath, base_path);
        setPath("inc", qlib::pathToUTF8(incpath));
      }
      else {
        // make the inc-file path relative
        LString relpath = qlib::makeRelativePath(str_incpath, qlib::pathToUTF8(base_path));
        ppovdc->setIncFileName(relpath);
      }
    }
  }
  else {
    ppovdc->setIncFileName(str_incpath);
    // label images go next to the include file
    fs::path incpath = qlib::utf8ToPath(str_incpath);
    if (incpath.is_absolute())
      ppovdc->setImageBaseDir(qlib::pathToUTF8(incpath.parent_path()));
  }

  // Main stream
  qlib::OutStream *pOutPov = createOutStream();
  // Sub stream (inc file)
  qlib::OutStream *pOutInc = createOutStream("inc");

  ScenePtr pScene = getClient();

  CameraPtr pCam = getCamera();
  qlib::ensureNotNull(pCam.get());

  // ppovdc->setTargetView(pView);
  ppovdc->init(pOutPov, pOutInc);
  //ppovdc->startPovRender();

  ppovdc->setClipZ(m_bUseClipZ);
  ppovdc->setPostBlend(m_bPostBlend);
  ppovdc->setPerspective(m_bPerspective);
  ppovdc->setBgColor(pScene->getBgColor());

  ppovdc->enableEdgeLines(m_bEnableEdgeLines);
  ppovdc->setCreaseLimit(m_dCreaseLimit);
  ppovdc->setEdgeRise(m_dEdgeRise);
  ppovdc->setWritePix(m_bWritePix);

  const double zoom = pCam->getZoom();
  ppovdc->setZoom(zoom);
  ppovdc->setSlabDepth(pCam->getSlabDepth());
  ppovdc->setViewDist(pCam->getCamDist());

  ppovdc->loadIdent();
  ppovdc->rotate(pCam->m_rotQuat);
  ppovdc->translate(-(pCam->m_center));

  // calc line width factor
  int height = getHeight();
  if (height<=0 && pScene->getViewCount()>0) {
    ViewPtr pView = pScene->beginView()->second;
    double hpix = pView->getHeight();
    ppovdc->setLineScale(zoom/hpix);
    ppovdc->setPixSclFac(2.0);
  }
  else {
    MB_DPRINTLN("POV> hint image height=%d", height);
    const double fac = zoom/( double(height)*1.5 );
    MB_DPRINTLN("POV> line scale factor=%f", fac);
    ppovdc->setLineScale(fac);
    ppovdc->setPixSclFac(2.0);
  }

  pScene->display(ppovdc);

  m_strBlendTab = ppovdc->getPostBlendTableJSON();
  if (m_bWritePix)
    m_strImgFileNames = ppovdc->getImgFileNames();

  //ppovdc->endPovRender();
  delete ppovdc;

  // cleanup the created streams
  pOutPov->close();
  pOutInc->close();
  delete pOutPov;
  delete pOutInc;
}

/** name of the writer */
const char *PovSceneExporter::getName() const
{
  return "pov";
}

/** get file-type description */
const char *PovSceneExporter::getTypeDescr() const
{
  return "POV-Ray SDL (*.pov)";
}

/** get file extension */
const char *PovSceneExporter::getFileExt() const
{
  return "*.pov";
}

