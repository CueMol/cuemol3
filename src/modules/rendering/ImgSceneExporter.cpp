// -*-Mode: C++;-*-
//
// Image scene output class
//
// $Id: ImgSceneExporter.cpp,v 1.2 2011/03/13 12:02:45 rishitani Exp $

#include <common.h>

#include "ImgSceneExporter.hpp"



#include <memory>
#include <vector>
#include <qlib/FileStream.hpp>
#include <gfx/DisplayContext.hpp>
#include <qsys/View.hpp>
#include <qsys/Scene.hpp>

#include <qsys/Object.hpp>
#include <qsys/Renderer.hpp>

#include <vector>

using namespace render;
using gfx::DisplayContext;
using qsys::View;
using qsys::ViewPtr;
using qsys::Scene;
using qsys::ScenePtr;
using qsys::CameraPtr;

ImgSceneExporter::ImgSceneExporter()
     : m_nWidth(500), m_nHeight(500), m_nIter(0), m_nAAOpt(0), m_bUseDepth(false)
{
}

ImgSceneExporter::~ImgSceneExporter()
{
  // beginWrite() without endWrite()
  delete m_pImgView;
}

namespace {

/// Hides the visible selection highlights of a scene while it lives.
///
/// Renderer::setVisible is the plain setter, not the "visible" property, so
/// nothing is recorded in the undo history and no change event is fired:
/// the image is drawn without the highlight and the scene is left exactly as
/// it was, even when the export runs inside an open transaction.
class SelHighlightHider
{
public:
  SelHighlightHider(const ScenePtr &pScene, bool bHide)
  {
    if (!bHide) return;
    for (auto oi = pScene->beginObj(); oi != pScene->endObj(); ++oi) {
      qsys::ObjectPtr pObj = oi->second;
      if (pObj.isnull()) continue;
      for (auto ri = pObj->beginRend(); ri != pObj->endRend(); ++ri) {
        qsys::RendererPtr pRend = ri->second;
        if (pRend.isnull() || !pRend->isVisible()) continue;
        if (LString(pRend->getTypeName()).equals("*selection")) {
          pRend->setVisible(false);
          m_hidden.push_back(pRend);
        }
      }
    }
  }
  ~SelHighlightHider()
  {
    for (auto &pRend : m_hidden) pRend->setVisible(true);
  }
  SelHighlightHider(const SelHighlightHider &) = delete;
  SelHighlightHider &operator=(const SelHighlightHider &) = delete;

private:
  std::vector<qsys::RendererPtr> m_hidden;
};

}  // namespace

void ImgSceneExporter::write()
{
  // In one go: right for a backend that has its read-backs at once (the
  // OpenGL ones).
  beginWrite();
  endWrite();
}

void ImgSceneExporter::beginWrite()
{
  ScenePtr pScene = getClient();

  int height = getHeight();
  int width = getWidth();
  int aa_opt = getAAOpt();

  // get the initial view
  Scene::ViewIter vi = pScene->beginView();
  if (vi==pScene->endView()) {
    // ERROR: No view is defined
    MB_THROW(qlib::RuntimeException, "No view is attached to the scene.");
    return;
  }
  ViewPtr pView = vi->second;

  if (m_pImgView != nullptr) {
    delete m_pImgView;
    m_pImgView = nullptr;
  }
  View *pImgView = pView->createOffScreenView(width, height, aa_opt);
  if (pImgView==NULL) {
    MB_THROW(qlib::RuntimeException,
             "The view cannot render off screen (it has no drawing context, or the context does not support it).");
    return;
  }
  m_pImgView = pImgView;
  m_nReadTicket = 0;
  pImgView->setSceneID(pScene->getUID());

  // Setup view params
  CameraPtr pCam = getCamera();
  qlib::ensureNotNull(pCam.get());
  pImgView->setCamera(pCam);

  // Transparent background only when RGBA (alpha) output is requested.
  pImgView->setBgTransparent(m_bUseAlpha);

  // Capture a depth visualization instead of color when requested.
  pImgView->setDepthMode(m_bUseDepth);

  // Draw the scene, without the selection highlight when it is not wanted
  {
    SelHighlightHider hider(pScene, !m_bShowSel);
    pImgView->drawScene();
  }

  // The whole image, in one read-back.
  m_nReadTicket = pImgView->requestReadPixels();
}

void ImgSceneExporter::endWrite()
{
  // The off-screen view goes whatever happens below.
  std::unique_ptr<View> pImgView(m_pImgView);
  m_pImgView = nullptr;
  if (!pImgView) {
    MB_THROW(qlib::RuntimeException, "endWrite() without beginWrite()");
    return;
  }

  const int width = getWidth();
  const int height = getHeight();
  const int ncomp = (m_bUseAlpha)?4:3;
  const size_t nRow = size_t(width) * size_t(ncomp);

  std::vector<char> image(nRow * size_t(height));
  if (m_nReadTicket == 0 || !pImgView->takeReadPixels(m_nReadTicket, image.data(), ncomp)) {
    MB_THROW(qlib::RuntimeException, "The rendered image could not be read back.");
    return;
  }

  LString filename = getPath();
  try {
    // The encoder asks for the image a band at a time (a row, from the top).
    const int nBufSize = prepare(filename);
    std::vector<char> band(nBufSize, 0);

    int posx, posy;
    int bw, bh;
    while (request(posx, posy, bw, bh)) {
      for (int r = 0; r < bh; ++r) {
        const char *src = image.data() + size_t(posy + r) * nRow + size_t(posx) * size_t(ncomp);
        std::copy(src, src + size_t(bw) * size_t(ncomp), band.data() + size_t(r) * size_t(bw) * size_t(ncomp));
      }
      writeData(band.data(), nBufSize);
    }
  }
  catch (...) {
    completed();
    throw;
  }

  completed();
}

/** name of the writer */
const char *ImgSceneExporter::getName() const
{
  return "raw";
}

/** get file-type description */
const char *ImgSceneExporter::getTypeDescr() const
{
  return "Raw RGB image (*.raw)";
}

/** get file extension */
const char *ImgSceneExporter::getFileExt() const
{
  return "*.raw";
}

///////////////////////////////////////////////

int ImgSceneExporter::prepare(const char *filename)
{
  m_pfos = MB_NEW qlib::FileOutStream;
  m_pfos->open(filename);
  m_nIter = 0;

  if (m_bUseAlpha)
    return 4 * getWidth();

  return 4 * ((3 * getWidth() + 3) / 4);
}

bool ImgSceneExporter::request(int &posx, int &posy, int &width, int &height)
{
  if (m_nIter>=getHeight())
    return false;
  
  posx = 0;
  posy = getHeight()-1 - m_nIter;
  width = getWidth();
  height = 1;
  ++m_nIter;

  return true;
}

void ImgSceneExporter::writeData(const char *pbuf, int nsize)
{
  m_pfos->write(pbuf, 0, nsize);
}

void ImgSceneExporter::completed()
{
  if (m_pfos==NULL) return;
  m_pfos->close();
  delete m_pfos;
  m_pfos = NULL;
}


qlib::OutStream *ImgSceneExporter::getOutStream() const
{
  return m_pfos;
}

