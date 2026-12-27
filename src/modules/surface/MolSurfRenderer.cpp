// -*-Mode: C++;-*-
//
//  molecular surface renderer
//
// $Id: MolSurfRenderer.cpp,v 1.12 2011/04/02 07:57:34 rishitani Exp $

#include <common.h>

#include "MolSurfRenderer.hpp"

#include <gfx/Mesh.hpp>
#include <gfx/DisplayContext.hpp>
#include <gfx/GradientColor.hpp>
#include <qsys/ScalarObject.hpp>
#include <qsys/Scene.hpp>
#include <qsys/SceneManager.hpp>
//#include <modules/molstr/AtomPosMap.hpp>
#include <modules/molstr/AtomColorMemo.hpp>
#include <modules/molstr/AtomPosMap2.hpp>
#include <modules/molstr/MolAtom.hpp>
#include <modules/molstr/MolCoord.hpp>

#include <memory>

//#include <gfx/DisplayList.hpp>
//#include <mbsys/QsysModule.hpp>
//#include <molstr/MolCoord.hpp>

using namespace surface;
using molstr::MolAtomPtr;
using molstr::MolCoord;
using qsys::ObjectPtr;
using qsys::SceneManager;

/// default constructor
MolSurfRenderer::MolSurfRenderer()
{
  m_pSurf = NULL;
  m_pAmap = NULL;
  m_nDrawMode = SFDRAW_FILL;
  m_nMode = SFREND_SIMPLE;
  m_lw = 1.2;

  m_nTgtMolID = qlib::invalid_uid;

  m_nClipCapMode = gfx::ClipCapPrim::MODE_SOLID;
  m_dClipCapGrid = 1.0;

  // multi_grad is a nested property; its changes reach propChanged() with
  // parent name "multi_grad" only after this registration.
  super_t::setupParentData("multi_grad");
}

/// destructor
MolSurfRenderer::~MolSurfRenderer()
{
  if (m_pAmap!=NULL) delete m_pAmap;
  if (m_nTgtMolID!=qlib::invalid_uid) {
    ObjectPtr pObj = SceneManager::getObjectS(m_nTgtMolID);
    if (!pObj.isnull()) {
      pObj->removeListener(this);
    }
    m_nTgtMolID=qlib::invalid_uid;
  }
}

///////////////////////////////////////////

const char *MolSurfRenderer::getTypeName() const
{
  return "molsurf";
}

LString MolSurfRenderer::toString() const
{
  return LString("molsurf");
}

bool MolSurfRenderer::isCompatibleObj(qsys::ObjectPtr pobj) const
{
  MolSurfObj *ptest = dynamic_cast<MolSurfObj *>(pobj.get());
  return ptest!=NULL;
}

///////////////////////////////////////////////

bool MolSurfRenderer::isShowVert(const Vector4D &v) const
{
  if (m_pShowSel->isEmpty())
    return true;
  if (m_pMol.isnull())
    return true;
  if (m_pAmap==NULL)
    return true;

  int aid = m_pAmap->searchNearestAtom(v);
  if (aid<0) {
    MB_DPRINTLN("nearest atom is not found at (%f,%f,%f)", v.x(), v.y(), v.z());
    return true;
  }

  MolAtomPtr pa = m_pMol->getAtom(aid);
  if (m_pShowSel->isSelected(pa))
    return true;

  return false;
}

void MolSurfRenderer::preRender(DisplayContext *pdc)
{
  if (getEdgeLineType()==gfx::DisplayContext::ELT_NONE) {
    pdc->setRenderState(pdc->getRenderState().withCull(m_bCullFace));
  }
  else {
    // edge/silhouette line is ON
    //   --> always don't draw backface (cull backface=true) for edge rendering
    pdc->setRenderState(pdc->getRenderState().withCull(true));
  }

  if (m_nDrawMode==SFDRAW_POINT) {
    pdc->setLighting(false);
    pdc->setPolygonMode(gfx::DisplayContext::POLY_POINT);
    pdc->setPointSize(m_lw);
  }
  else if (m_nDrawMode==SFDRAW_LINE) {
    pdc->setLighting(false);
    pdc->setPolygonMode(gfx::DisplayContext::POLY_LINE);
    pdc->setLineWidth(m_lw);
  }
  else {
    pdc->setLighting(true);
    pdc->setPolygonMode(gfx::DisplayContext::POLY_FILL);
  }
  
}

void MolSurfRenderer::postRender(DisplayContext *pdc)
{
  // reset to default drawing options
  pdc->setPolygonMode(gfx::DisplayContext::POLY_FILL);
  pdc->setPointSize(1.0);
  pdc->setLineWidth(1.0);
  pdc->setRenderState(pdc->getRenderState().withCull(true));
  pdc->setLighting(false);
}

void MolSurfRenderer::render(DisplayContext *pdl)
{
  MolSurfObj *pSurf = dynamic_cast<MolSurfObj *>(getClientObj().get());
  if (pSurf==NULL) {
    LOG_DPRINTLN("MolSurfRenerer> ERROR: client is null or not molsurf");
    return;
  }

  m_drawnBox.setEmpty();

  gfx::Mesh mesh;
  //mesh.setDefaultAlpha(getDefaultAlpha());

  ColorPtr col;
  int i, j, nfsiz = pSurf->getFaceSize();
  int nvsiz = pSurf->getVertSize();
  
  mesh.init(nvsiz, nfsiz);

  // pdl->sphere(10.0, getCenter());

  // check and get the associated molecule obj
  // and position to atom mapping
  if (m_nTgtMolID!=qlib::invalid_uid) {
    qsys::ObjectPtr pobj = SceneManager::getObjectS(m_nTgtMolID);
    m_pMol = MolCoordPtr(pobj, qlib::no_throw_tag());
    if (!m_pMol.isnull()) {
      // TO DO: re-generate atom-map only when Mol is changed.
      // (this impl always updates atommap when the renderer is invalidated.)
      makeAtomPosMap();
    }
  }

  mesh.color(getDefaultColor());
  if (m_nMode==SFREND_SIMPLE) {
  }
  else if (m_nMode==SFREND_SCAPOT||
           m_nMode==SFREND_MULTIGRAD) {
    //
    // ELEPOT/MULTIGRAD mode --> resolve the mode's scalar object
    // (elepot for potential, color_mapname for multigrad)
    //
    m_pScaObj = resolveScalarObj(getScene(), scaMode());
    if (m_pScaObj==NULL && m_nTgtMolID!=qlib::invalid_uid) {
      // try "target" property (for old version compat)
      qsys::ObjectPtr pobj = SceneManager::getObjectS(m_nTgtMolID);
      m_pScaObj = dynamic_cast<qsys::ScalarObject*>(pobj.get());
    }

    if (m_pScaObj==NULL) {
      LOG_DPRINTLN("MolSurfRend> \"%s\" is not a scalar object.",
                   getScalarTargetName(scaMode()).c_str());
    }
  }
  else if (m_nMode==SFREND_MOLFANC) {
    //
    // MOLFANC mode
    //
    if (!m_pMol.isnull()) {
      // initialize the coloring schemes (this renderer's and the target
      // mol's, both evaluated by ColSchmHolder::getColor())
      startColoring(m_pMol, this);
    }
    else {
      LOG_DPRINTLN("MolSurfRend> object \"%d\" is not found.", m_nTgtMolID);
    }
  }
  

  ////////////////////////////////////////////

  std::vector<int> idmap(nvsiz);

  // The atom of each vertex (the nearest one of the target mol), searched
  // once per vertex, in parallel, for both showsel and the molecule-mode
  // colour; both are then resolved once per atom.
  const bool bAtoms = !m_pMol.isnull() && m_pAmap!=NULL;
  const bool bMolCol = bAtoms && m_nMode==SFREND_MOLFANC;
  std::vector<int> aids;
  std::unique_ptr<molstr::AtomColorMemo> pAtoms;
  if (bAtoms && (bMolCol || !m_pShowSel->isEmpty())) {
    m_pAmap->searchNearestAtoms(
        nvsiz, [pSurf](size_t k) { return pSurf->getXformVertAt((int) k).v3d(); }, aids);
    pAtoms.reset(new molstr::AtomColorMemo(m_pMol, this, m_pShowSel, getSceneID(), bMolCol));
  }

  // setup verteces
  for (i=0, j=0; i<nvsiz; i++) {
    idmap[i] = j;
    //MSVert v = pSurf->getVertAt(i);
    MSVert v = pSurf->getXformVertAt(i);
    Vector4D pos = v.v3d();
    Vector4D norm = v.n3d();

    // skip hidden vertex by mol selection
    if (pAtoms && !pAtoms->get(aids[i]).bShown) {
      idmap[i] = -1;
      continue;
    }

    if (m_nMode==SFREND_SCAPOT ||
        m_nMode==SFREND_MULTIGRAD) {
      if (getScalarColor(m_pScaObj, pos, norm, scaMode(), col)) {
        mesh.color(col);
      }
    }
    else if (m_nMode==SFREND_MOLFANC) {
      // a vertex with no nearest atom keeps the previous colour
      if (bMolCol && aids[i]>=0) {
        const molstr::AtomColorMemo::Entry &e = pAtoms->get(aids[i]);
        if (e.bAtom)
          mesh.color(e.pCol);
      }
    }
#ifdef USE_VERT_TYPE_ID
    else {
      switch (v.ntype) {
      case MolSurf::FTID_DBG1:
        mesh.color(LColor(0.0f, 0.0f, 1.0f));
        break;
      case MolSurf::FTID_DBG2:
        mesh.color(LColor(0.0f, 1.0f, 0.0f));
        break;
      case MolSurf::FTID_DBG3:
        mesh.color(LColor(0.0f, 1.0f, 1.0f));
        break;
      case MolSurf::FTID_DBG4:
        mesh.color(LColor(1.0f, 0.0f, 0.0f));
        break;
      case MolSurf::FTID_DBG5:
        mesh.color(LColor(1.0f, 0.0f, 1.0f));
        break;
      case MolSurf::FTID_DBG6:
        mesh.color(LColor(1.0f, 1.0f, 0.0f));
        break;
      case MolSurf::FTID_DBG7:
        mesh.color(LColor(1.0f, 1.0f, 1.0f));
        break;
      }
    }
#endif
    
    mesh.normal(norm);
    mesh.setVertex(j, pos);
    ++j;
  }
  int nvlast = j;

  // setup faces
  int id[3];
  for (i=0,j=0; i<nfsiz; i++) {
    id[0] = idmap[(pSurf->getFaceAt(i)).id1];
    id[1] = idmap[(pSurf->getFaceAt(i)).id2];
    id[2] = idmap[(pSurf->getFaceAt(i)).id3];

    if (id[0]<0||id[0]>nvlast||
        id[1]<0||id[1]>nvlast||
        id[2]<0||id[2]>nvlast) {
      //LOG_DPRINTLN("MSurfRend> invalid face index %d,%d,%d", id[0], id[1], id[2]);
      //break;
      continue;
    }

    mesh.setFace(j, id[0], id[1], id[2]);
    ++j;
    // The occluder bounds follow the faces drawn, not the vertices kept: a
    // face with a vertex hidden by showsel is dropped above.
    const MSFace &f = pSurf->getFaceAt(i);
    for (int k : {f.id1, f.id2, f.id3})
      m_drawnBox.merge(pSurf->getXformVertAt(k).v3d());
  }
  int nflast = j;

  if (nvlast<nvsiz || nflast<nfsiz)
    mesh.reduce(nvlast, nflast);

  // do it!!
  pdl->drawMesh(mesh);

  // cleanup

  if (m_nMode==SFREND_MOLFANC && !m_pMol.isnull()) {
    // finalize the coloring schemes
    endColoring(m_pMol);
  }

  if (m_pAmap!=NULL) {
    delete m_pAmap;
    m_pAmap=NULL;
  }
  m_pMol = MolCoordPtr();
  m_pScaObj = NULL;

}

void MolSurfRenderer::collectOccluderBounds(std::vector<qlib::Vector4D> &out) const
{
  if (m_nDrawMode!=SFDRAW_FILL || m_drawnBox.isEmpty())
    return;
  appendBoxCorners(m_drawnBox.vstart, m_drawnBox.vend, getXformMatrix(), out);
}

Vector4D MolSurfRenderer::getCenter() const
{
  Vector4D pos, p;
  MSVert v;
  int i, n=0;

  MolSurfObj *pSurf = dynamic_cast<MolSurfObj *>(getClientObj().get());
  if (pSurf==NULL) {
    LOG_DPRINTLN("MolSurfRenerer> ERROR: client is null or not molsurf");
    return Vector4D();
  }
  int nvert = pSurf->getVertSize();
  int nskip = qlib::max<int>(1, nvert/1000-1);

  if (!m_pMol.isnull() && !m_pShowSel->isEmpty()) {
    nskip = 1;
  }

  for (i=0; i<nvert; i+=nskip) {
    //v = pSurf->getVertAt(i);
    v = pSurf->getXformVertAt(i);
    p = v.v3d();
    if (m_pAmap!=NULL) {
      if (!isShowVert(p)) {
        // skip hidden verteces by molsel
        continue;
      }
    }
    pos += p;
    n++;
  }

  if (n==0) {
    // TO DO: throw exception
    LOG_DPRINT("Renderer> cannot determine the center for ");
    LOG_DPRINTLN("%s:%s",
                 (pSurf->getName()).c_str(),
                 getName().c_str());
    return Vector4D();
  }

  pos = pos.divide(double(n));
  return pos;
}

bool MolSurfRenderer::hasCenter() const
{
  MolSurfObj *pSurf = dynamic_cast<MolSurfObj *>(getClientObj().get());
  if (pSurf==NULL) {
    return false;
  }
  int nvert = pSurf->getVertSize();
  if (nvert==0)
    return false;

  return true;
}

void MolSurfRenderer::propChanged(qlib::LPropEvent &ev)
{
  LString name = ev.getName();
  LString pname = ev.getParentName();
  
  if (name.equals("coloring")||
      pname.equals("coloring")||
      pname.startsWith("coloring.")) {
    invalidateDisplayCache();
  }
  else if (name.equals("target") ||
           name.equals("defaultcolor") ||
           name.equals("colormode")) {
    invalidateDisplayCache();
  }
  else if (name.equals("cullface")||
           name.equals("wireframe")||
           name.equals("dot")) {
    invalidateDisplayCache();
  }
  else if (pname.equals("multi_grad") &&
           m_nMode==SFREND_MULTIGRAD) {
    invalidateDisplayCache();
  }

  super_t::propChanged(ev);

}

void MolSurfRenderer::makeAtomPosMap()
{
  if (!m_pMol.isnull()) {
    if (m_pAmap!=NULL) delete m_pAmap;
    /*
    m_pAmap = MB_NEW AtomPosMap();
    m_pAmap->setTarget(m_pMol);
    m_pAmap->setSpacing(3.5);
    m_pAmap->generate(m_pMolSel);
      */

    m_pAmap = MB_NEW AtomPosMap2();
    m_pAmap->setTarget(m_pMol);
    m_pAmap->generate(m_pMolSel);
  }
}

/// Resolve mol name, set m_nTgtMolID, listen the MolCoord events, and returns MolCoord object
MolCoordPtr MolSurfRenderer::resolveMolIDImpl(const LString &name)
{
  qsys::ScenePtr pScene = getScene();
  if (pScene.isnull())
    return MolCoordPtr();

  MolCoordPtr pMol = pScene->getObjectByNameAs<MolCoord>(name);
  if (pMol.isnull()) {
    return pMol;
  }

  m_nTgtMolID = pMol->getUID();

  // event handling: attach to the new object
  pMol->addListener(this);

  MB_DPRINTLN("MolSurfRend.resolveMolID> resolved (%s), OK.", name.c_str());
  return pMol;
}

void MolSurfRenderer::setTgtObjName(const LString &name)
{
  // detach from oldobj
  if (m_nTgtMolID!=qlib::invalid_uid) {
    ObjectPtr pObj = SceneManager::getObjectS(m_nTgtMolID);
    if (!pObj.isnull()) {
      pObj->removeListener(this);
    }
    m_nTgtMolID = qlib::invalid_uid;
  }
  
  // get object by name
  if (name.isEmpty())
    return;
  
  m_sTgtMolName = name;

  if (getScene().isnull())
    return; // Scene is not loaded (when called in the scene-file loading)

  MolCoordPtr pMol = resolveMolIDImpl(name);
  if (pMol.isnull()) {
    // TO DO: throw exception??
    LOG_DPRINTLN("MolSurfRend> \"%s\" is not a MolCoord object.", name.c_str());
    return;
  }

  invalidateDisplayCache();
}

LString MolSurfRenderer::getTgtObjName() const
{
  if (m_nTgtMolID==qlib::invalid_uid)
    return LString();
  ObjectPtr pObj = SceneManager::getObjectS(m_nTgtMolID);
  if (pObj.isnull())
    return LString();
  return pObj->getName();
}

void MolSurfRenderer::objectChanged(qsys::ObjectEvent &ev)
{
  if (m_nMode==SFREND_MOLFANC &&
      ev.getType()==qsys::ObjectEvent::OBE_PROPCHG) {
    qlib::LPropEvent *pPE = ev.getPropEvent();
    if (pPE) {
      if (pPE->getName().equals("defaultcolor")||
          pPE->getName().equals("coloring")||
          pPE->getParentName().equals("coloring")||
          pPE->getParentName().startsWith("coloring.")) {
        invalidateDisplayCache();
      }
    }
  }

  super_t::objectChanged(ev);
}

void MolSurfRenderer::sceneChanged(qsys::SceneEvent &ev)
{
  if (ev.getType()==qsys::SceneEvent::SCE_SCENE_ONLOADED) {
    // resolve target mol name, if required
    if (!m_sTgtMolName.isEmpty())
      resolveMolIDImpl(m_sTgtMolName);
  }
  else if (ev.getType()==qsys::SceneEvent::SCE_OBJ_ADDED &&
	   ev.getTarget()==getClientObjID()) {
    MB_DPRINTLN("MolSurfRend.sceneChanged> This rend(obj) is loaded to the scene!!");
    // resolve target mol name, if required
    if (!m_sTgtMolName.isEmpty())
      resolveMolIDImpl(m_sTgtMolName);
  }
  else if (ev.getType()==qsys::SceneEvent::SCE_REND_ADDED &&
	   ev.getTarget()==getUID()) {
    MB_DPRINTLN("MolSurfRend.sceneChanged> This rend is loaded to the scene!!");
    // resolve target mol name, if required
    if (!m_sTgtMolName.isEmpty())
      resolveMolIDImpl(m_sTgtMolName);
  }

  super_t::sceneChanged(ev);
}

qsys::ObjectPtr MolSurfRenderer::getColorMapObj() const
{
  return getColorMapObjImpl(getScene());
}

///////////////////////////////////////////
// Cap at the slab front plane

bool MolSurfRenderer::isClipCapDraw(DisplayContext *pdc) const
{
  return gfx::ClipCapPrim::isCapDraw(pdc) && isClipCapOn();
}

bool MolSurfRenderer::isPlaneCapDraw(DisplayContext *pdc) const
{
  // The cap of the renderer's clip plane: by clip_cap_mode alone, whatever
  // the scene's slab cap switch says.
  return m_nClipCapMode!=gfx::ClipCapPrim::MODE_OFF && m_nDrawMode==SFDRAW_FILL &&
         !getClipPlanes().empty() && gfx::ClipCapPrim::isCapDraw(pdc);
}

bool MolSurfRenderer::isClipCapOn() const
{
  if (m_nClipCapMode==gfx::ClipCapPrim::MODE_OFF || m_nDrawMode!=SFDRAW_FILL)
    return false;
  qsys::ScenePtr pScene = getScene();
  return !pScene.isnull() && pScene->isClipCap();
}

void MolSurfRenderer::buildCountMesh(DisplayContext *pdc)
{
  MolSurfObj *pSurf = dynamic_cast<MolSurfObj *>(getClientObj().get());
  if (pSurf==NULL)
    return;
  const int nverts = pSurf->getVertSize();
  const int nfaces = pSurf->getFaceSize();
  if (nverts==0 || nfaces==0 || !m_countPrim.init(pdc))
    return;

  m_countPrim.setPolygonMode(DisplayContext::POLY_FILL);
  m_countPrim.alloc(pdc, nverts, nfaces);
  m_capBox.setEmpty();
  for (int i=0; i<nverts; ++i) {
    const MSVert v = pSurf->getXformVertAt(i);
    m_countPrim.setVertex(i, v.v3d());
    m_countPrim.setNormal(i, v.n3d());
    m_countPrim.setColor(i, 0xFFFFFFFF);
    m_capBox.merge(v.v3d());
  }
  for (int i=0; i<nfaces; ++i) {
    const MSFace &f = pSurf->getFaceAt(i);
    m_countPrim.setFace(i, f.id1, f.id2, f.id3);
  }
  m_countPrim.setUpdated(true);
}

void MolSurfRenderer::drawClipCap(DisplayContext *pdc, bool bPlane)
{
  if (!m_countPrim.isValid())
    buildCountMesh(pdc);
  if (!m_countPrim.isValid())
    return;

  // bPlane: the cap of the renderer's clip plane (m_planeCap), otherwise the
  // slab cap (m_clipCap). The counted mesh and the colours are the same.
  gfx::ClipCapPrim &cap = bPlane ? m_planeCap : m_clipCap;
  if (bPlane)
    cap.beginPlaneCount(pdc);
  else
    cap.beginCount(pdc);
  gfx::ClipCapPrim::drawCount(pdc, m_countPrim);
  cap.endCount(pdc);

  if (m_nClipCapMode==gfx::ClipCapPrim::MODE_SURFACE && m_nMode!=SFREND_SIMPLE) {
    const auto fn = [this](const std::vector<Vector4D> &pts, std::vector<quint32> &cols) {
      capGridColors(pts, cols, getSceneID());
    };
    if (bPlane)
      cap.paintPlaneGrid(pdc, m_dClipCapGrid, getClipPlanes().front(), m_capBox, fn);
    else
      cap.paintGrid(pdc, m_dClipCapGrid, m_capBox, fn);
  }
  else {
    const ColorPtr pcol =
        (m_nClipCapMode==gfx::ClipCapPrim::MODE_SURFACE) ? getDefaultColor() : getClipCapColor();
    const quint32 code = pcol->getDevCode(getSceneID());
    if (bPlane)
      cap.paintPlaneSolid(pdc, code, getClipPlanes().front(), m_capBox);
    else
      cap.paintSolid(pdc, code);
  }

  // the count pass leaves face culling off
  pdc->setRenderState(pdc->getRenderState().withCull(m_bCullFace));
}

void MolSurfRenderer::display(DisplayContext *pdc)
{
  if (isClipCapDraw(pdc))
    drawClipCap(pdc, false);
  if (isPlaneCapDraw(pdc))
    drawClipCap(pdc, true);
  super_t::display(pdc);
  if (gfx::ClipCapPrim::exportTargets(
          pdc, isClipCapOn(),
          m_nClipCapMode!=gfx::ClipCapPrim::MODE_OFF && m_nDrawMode==SFDRAW_FILL &&
              !getClipPlanes().empty()))
    exportClipCap(pdc);
}

void MolSurfRenderer::exportClipCap(DisplayContext *pdc)
{
  MolSurfObj *pSurf = dynamic_cast<MolSurfObj *>(getClientObj().get());
  if (pSurf==NULL)
    return;
  const int nverts = pSurf->getVertSize();
  const int nfaces = pSurf->getFaceSize();
  if (nverts==0 || nfaces==0)
    return;
  std::vector<Vector4D> verts(nverts);
  for (int i=0; i<nverts; ++i)
    verts[i] = pSurf->getXformVertAt(i).v3d();
  std::vector<int> faces(size_t(nfaces)*3);
  for (int i=0; i<nfaces; ++i) {
    const MSFace &f = pSurf->getFaceAt(i);
    faces[i*3+0] = f.id1;
    faces[i*3+1] = f.id2;
    faces[i*3+2] = f.id3;
  }
  pdc->drawClipCapSolid(verts, faces);

  if (m_nClipCapMode==gfx::ClipCapPrim::MODE_SURFACE && m_nMode!=SFREND_SIMPLE) {
    pdc->setClipCapGrid(m_dClipCapGrid,
                        [this](const std::vector<Vector4D> &pts, std::vector<quint32> &cols) {
                          capGridColors(pts, cols, qlib::invalid_uid);
                        });
  }
  else {
    const ColorPtr pcol =
        (m_nClipCapMode==gfx::ClipCapPrim::MODE_SURFACE) ? getDefaultColor() : getClipCapColor();
    pdc->setClipCapColor(pcol->getCode());
  }
}

void MolSurfRenderer::capGridColors(const std::vector<Vector4D> &pts,
                                    std::vector<quint32> &cols,
                                    qlib::uid_t nCtxtID)
{
  // the same colouring as the surface vertices (render()), over every atom:
  // the cap is the section of the whole solid, also where showsel hides it
  // colour codes for the display (the scene's colour profile) or, with
  // an invalid id, the raw codes (an offline renderer)
  const qlib::uid_t nSceneID = nCtxtID;
  quint32 defDev = 0xFFFFFFFF;
  {
    const ColorPtr pdef = getDefaultColor();
    if (!pdef.isnull())
      defDev = pdef->getDevCode(nSceneID);
  }
  cols.assign(pts.size(), defDev);

  if (m_nMode==SFREND_MOLFANC) {
    if (m_nTgtMolID==qlib::invalid_uid)
      return;
    MolCoordPtr pMol(SceneManager::getObjectS(m_nTgtMolID), qlib::no_throw_tag());
    if (pMol.isnull())
      return;
    AtomPosMap2 amap;
    amap.setTarget(pMol);
    amap.generate(m_pMolSel);
    amap.ensureBuilt();
    std::vector<int> aids;
    amap.searchNearestAtoms(pts.size(), [&pts](size_t i) { return pts[i]; }, aids);

    startColoring(pMol, this);
    molstr::AtomColorMemo atoms(pMol, this, SelectionPtr(), nSceneID, true);
    for (size_t i=0; i<pts.size(); ++i) {
      const molstr::AtomColorMemo::Entry &e = atoms.get(aids[i]);
      if (e.bAtom && !e.pCol.isnull())
        cols[i] = e.nDevCode;
    }
    endColoring(pMol);
    return;
  }

  const ScalarMode mode = scaMode();
  if (mode==SCM_NONE)
    return;
  qsys::ScalarObject *pSca = resolveScalarObj(getScene(), mode);
  if (pSca==NULL && m_nTgtMolID!=qlib::invalid_uid) {
    // the "target" property (old version compat), as render()
    qsys::ObjectPtr pobj = SceneManager::getObjectS(m_nTgtMolID);
    pSca = dynamic_cast<qsys::ScalarObject*>(pobj.get());
  }
  if (pSca==NULL)
    return;
  ColorPtr pcol;
  // at the cut itself: no offset along a normal (ramp_above)
  const Vector4D zero(0.0, 0.0, 0.0);
  for (size_t i=0; i<pts.size(); ++i) {
    if (getScalarColor(pSca, pts[i], zero, mode, pcol))
      cols[i] = pcol->getDevCode(nSceneID);
  }
}

void MolSurfRenderer::invalidateDisplayCache()
{
  m_countPrim.invalidate();
  m_capBox.setEmpty();
  m_clipCap.invalidateGrid();
  m_planeCap.invalidateGrid();
  super_t::invalidateDisplayCache();
}

void MolSurfRenderer::unloading()
{
  m_clipCap.invalidate();
  m_planeCap.invalidate();
  m_countPrim.invalidate();
  super_t::unloading();
}

void MolSurfRenderer::setClipCapMode(int n)
{
  m_nClipCapMode = n;
  super_t::invalidateDisplayCache();
}

void MolSurfRenderer::setClipCapColor(const ColorPtr &pcol)
{
  m_pClipCapColor = pcol;
  super_t::invalidateDisplayCache();
}

void MolSurfRenderer::setClipCapGrid(double d)
{
  if (!(d >= gfx::ClipCapPrim::GRID_MIN_SPACING)) {
    MB_THROW(qlib::IllegalArgumentException,
             LString::format("clip_cap_grid must be at least %g (angstrom); %g given",
                             gfx::ClipCapPrim::GRID_MIN_SPACING, d));
  }
  m_dClipCapGrid = d;
  m_clipCap.invalidateGrid();
  m_planeCap.invalidateGrid();
  super_t::invalidateDisplayCache();
}

void MolSurfRenderer::scalarColorPropChanged()
{
  if (isScalarColorMode())
    invalidateDisplayCache();
}

