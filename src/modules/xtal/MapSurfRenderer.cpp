// -*-Mode: C++;-*-
//
// Generate/Render the map contour surface of ScalarObject
//

#include <common.h>

// #define SHOW_NORMAL

#include "MapSurfRenderer.hpp"
#include "MapSurfRenderer_consts.hpp"
#include "MapLod.hpp"
#include "DensityMap.hpp"
#include <gfx/DisplayContext.hpp>
#include <gfx/MarchingCubes.hpp>
#include <gfx/Mesh.hpp>
#include <qlib/parallel.hpp>
#include <qlib/EventManager.hpp>

#include <memory>

#include <qsys/ScrEventManager.hpp>
#include <qsys/ViewEvent.hpp>
#include <qsys/View.hpp>
#include <qsys/Scene.hpp>
#include <qsys/SceneManager.hpp>
#include <modules/molstr/AtomColorMemo.hpp>
#include <modules/molstr/AtomIterator.hpp>
#include <modules/molstr/AtomPosMap2.hpp>
#include <modules/molstr/MolAtom.hpp>
#include <modules/molstr/MolCoord.hpp>

using namespace xtal;
namespace mct = gfx::mctables;
using qlib::Matrix4D;
using qlib::Matrix3D;
using qsys::ScrEventManager;
using qsys::SceneManager;
using molstr::AtomIterator;
using molstr::MolAtomPtr;

// default constructor
MapSurfRenderer::MapSurfRenderer()
     : super_t()
{
  m_bPBC = false;
  m_bAutoUpdate = true;
  m_bDragUpdate = false;
  m_nDrawMode = MSRDRAW_FILL;
  m_lw = 1.2;
  m_pCMap = NULL;

  m_nTgtMolID = qlib::invalid_uid;
  m_pAtomPosMap = NULL;
  m_dColMolRange = 0.0;

  m_nBinFac = 1;
  m_nMaxGrid = 100;
  m_nStep = 1;
  m_bCapDisplay = false;
  m_nCapMode = CAP_AUTO;

  m_bGenSurfMode = false;

  m_bMeshCacheValid = false;
  m_bAidValid = false;
  m_bColorDirty = false;

  m_nClipCapMode = gfx::ClipCapPrim::MODE_SOLID;
  m_dClipCapGrid = 1.0;
  m_bCountCaps = false;
  m_dDustSize = 0.0;
  m_nDustMetric = DUST_SIZE;
  m_nDustVerts = 0;
  m_bDustCompValid = false;

  m_bCheckShaderOK = false;
  m_bUseShader = false;
}

// destructor
MapSurfRenderer::~MapSurfRenderer()
{
  // for safety, remove from event manager is needed here...
  ScrEventManager *pSEM = ScrEventManager::getInstance();
  pSEM->removeViewListener(this);

  if (m_pAtomPosMap!=NULL)
    delete m_pAtomPosMap;

  // detach from the coloring target mol
  if (m_nTgtMolID!=qlib::invalid_uid) {
    qsys::ObjectPtr pObj = SceneManager::getObjectS(m_nTgtMolID);
    if (!pObj.isnull()) {
      pObj->removeListener(this);
    }
    m_nTgtMolID = qlib::invalid_uid;
  }
}

/////////////////////////////////

const char *MapSurfRenderer::getTypeName() const
{
  return "isosurf";
}

void MapSurfRenderer::setSceneID(qlib::uid_t nid)
{
  super_t::setSceneID(nid);
  if (nid!=qlib::invalid_uid) {
    ScrEventManager *pSEM = ScrEventManager::getInstance();
    pSEM->addViewListener(nid, this);
  }
}

qlib::uid_t MapSurfRenderer::detachObj()
{
  ScrEventManager *pSEM = ScrEventManager::getInstance();
  pSEM->removeViewListener(this);

  return super_t::detachObj();
}  

void MapSurfRenderer::viewChanged(qsys::ViewEvent &ev)
{
  const int nType = ev.getType();

  if (nType!=qsys::ViewEvent::VWE_PROPCHG &&
      nType!=qsys::ViewEvent::VWE_PROPCHG_DRG &&
      nType!=qsys::ViewEvent::VWE_SIZECHG)
    return;

  qsys::View *pView = ev.getTargetPtr();
  if (pView==NULL)
    return;

  if (getEffectiveRegionMode()==REGION_FULL) {
    // Full region mode: the center follows the view without a rebuild and
    // the visible box drives the debounced region refinement (MapRenderer)
    handleFullModeViewEvent(ev, m_bAutoUpdate, m_bDragUpdate);
    return;
  }

  // Box region mode: the historical center following (a center change is
  // a geometry change of the center +- extent box).
  if (nType==qsys::ViewEvent::VWE_SIZECHG)
    return;

  if (!m_bAutoUpdate && !m_bDragUpdate)
    return;

  if (!ev.getDescr().equals("center"))
    return;

  Vector4D c = pView->getViewCenter();

  if (m_bDragUpdate) {
    if (nType==qsys::ViewEvent::VWE_PROPCHG ||
        nType==qsys::ViewEvent::VWE_PROPCHG_DRG) {
      setCenter(c);
      setDefaultPropFlag("center", false);
    }
    return;
  }

  if (m_bAutoUpdate) {
    if (nType==qsys::ViewEvent::VWE_PROPCHG) {
      setCenter(c);
      setDefaultPropFlag("center", false);
    }
    return;
  }
  
  return;
}

void MapSurfRenderer::setMaxGrids(int n)
{
  if (m_nMaxGrid == n)
    return;
  m_nMaxGrid = n;
  // the max extent clamps the box range, so this is a geometry change
  invalidateGeomCache();

  /*
  if (getClientObj().isnull())
    return; // not initialized (-> don't get maxext/change the extent)
  
  // shrink the extent, if the extent exceeds maxext.
  double dmax = getMaxExtent();
  double dext = getExtent();
  if (dmax<dext) {
    setExtent(dmax);
  }
   */
}

double MapSurfRenderer::getMaxExtent() const
{
  ScalarObject *pMap = qlib::ensureNotNull( getScalarObj() );

  double grdsz = 1.0;

  if (pMap!=NULL)
    grdsz = qlib::min(pMap->getColGridSize(),
                      qlib::min(pMap->getRowGridSize(),
                                pMap->getSecGridSize()));

  return m_nMaxGrid * pMap->getColGridSize() / 2.0;
}

///////////////////////////////////////////////////////////////

void MapSurfRenderer::preRender(DisplayContext *pdc)
{
  pdc->color(getColor());

  if (m_nDrawMode==MSRDRAW_POINT) {
    pdc->setLighting(false);
    pdc->setPolygonMode(gfx::DisplayContext::POLY_POINT);
    pdc->setPointSize(m_lw);
  }
  else if (m_nDrawMode==MSRDRAW_LINE) {
    pdc->setLighting(false);
    pdc->setPolygonMode(gfx::DisplayContext::POLY_LINE);
    pdc->setLineWidth(m_lw);
  }
  else {
    pdc->setLighting(true);
    //pdc->setPolygonMode(gfx::DisplayContext::POLY_FILL);
    // Ridge line generates dot noise on the surface (but this may be bug of marching cubes implementation...)
    pdc->setPolygonMode(gfx::DisplayContext::POLY_FILL_NORGLN);
  }
  
  if (getEdgeLineType()==gfx::DisplayContext::ELT_NONE) {
    pdc->setRenderState(pdc->getRenderState().withCull(m_bCullFace));
  }
  else {
    // edge/silhouette line is ON
    //   --> always don't draw backface (cull backface=true) for edge rendering
    pdc->setRenderState(pdc->getRenderState().withCull(true));
  }
}

void MapSurfRenderer::postRender(DisplayContext *pdc)
{
  // reset to default drawing options
  pdc->setPolygonMode(gfx::DisplayContext::POLY_FILL);
  pdc->setPointSize(1.0);
  pdc->setLineWidth(1.0);
  pdc->setRenderState(pdc->getRenderState().withCull(true));
  pdc->setLighting(false);
}

void MapSurfRenderer::setupXformMat(DisplayContext *pdl)
{
  ScalarObject *pMap = m_pCMap;
  DensityMap *pXtal = dynamic_cast<DensityMap *>(pMap);

  const Matrix4D &xfm = pMap->getXformMatrix();
  if (!xfm.isIdent()) {
    pdl->multMatrix(xfm);
  }

  // map origin (MRC ORIGIN for DensityMap; zero for crystallographic maps)
  {
    const Vector4D vorig = pMap->getOrigin();
    if (pXtal==NULL || !vorig.isZero3D())
      pdl->translate(vorig);
  }

  //  setup frac-->orth matrix
  if (pXtal!=NULL) {
    Matrix3D orthmat = pXtal->getXtalInfo().getOrthMat();
    pdl->multMatrix(Matrix4D(orthmat));
  }

#ifdef DBG_DRAW_AXIS
  pdl->startLines();
  // pdl->color(1,1,0);
  pdl->vertex(0,0,0);
  pdl->vertex(1,0,0);
  pdl->vertex(0,0,0);
  pdl->vertex(0,1,0);
  pdl->vertex(0,0,0);
  pdl->vertex(0,0,1);
  pdl->end();
#endif

  {  
    Vector4D vtmp;
    if (pXtal!=NULL)
      vtmp = Vector4D(1.0/double(pXtal->getColInterval()),
                      1.0/double(pXtal->getRowInterval()),
                      1.0/double(pXtal->getSecInterval()));
    else
      vtmp = Vector4D(pMap->getColGridSize(),
                      pMap->getRowGridSize(),
                      pMap->getSecGridSize());

    pdl->scale(vtmp);

    vtmp = Vector4D(m_nStCol, m_nStRow, m_nStSec);
    pdl->translate(vtmp);
  }
}

// generate display list
void MapSurfRenderer::render(DisplayContext *pdl)
{
  ScalarObject *pMap = getScalarObj();
  m_pCMap = pMap;

  // The mol boundary and the map range are only recomputed when the mesh
  // is rebuilt: the cached vertices are in cell-grid coordinates relative
  // to the range start (setupXformMat translates by it), so a color-only
  // display-list rebuild must keep the range the cache was built with. In
  // full region mode the view box may have moved inside the hysteresis
  // margin since, and recomputing the range here would shift the surface.
  if (!m_bMeshCacheValid) {
    setupMolBndry();
    makerange();
  }

  pdl->pushMatrix();
  setupXformMat(pdl);

  MB_DPRINTLN("MapSurfRenderer Rendereing...");

  // Bake the base color into the display list. The cache builds the list by
  // calling render() on the recording context, while preRender()'s color() is
  // applied to the outer context only; without this the recorded vertices keep
  // the display list's default gray. In non-simple color modes setVertexColor()
  // overrides this per vertex.
  pdl->color(getColor());

  pdl->startTriangles();
  renderImpl(pdl);
  pdl->end();

#ifdef SHOW_NORMAL
  pdl->startLines();
  BOOST_FOREACH (const Vector4D &elem, m_tmpv) {
    pdl->vertex(elem);
  }
  pdl->end();
  m_tmpv.clear();
#endif
  
  MB_DPRINTLN("MapSurfRenderer Rendereing OK\n");

  pdl->popMatrix();
  m_pCMap = NULL;
}

void MapSurfRenderer::makerange()
{
  Vector4D cent = getCenter();
  double extent = getExtent();
  if (extent>getMaxExtent())
    extent = getMaxExtent();

  ScalarObject *pMap = m_pCMap; //static_cast<ScalarObject *>(getClientObj().get());
  DensityMap *pXtal = dynamic_cast<DensityMap *>(pMap);
  if (pMap==NULL)
    return;

  // Box region mode (the historical center +- extent cube) unless the
  // effective region policy is full.
  m_bCapDisplay = false;
  if (getEffectiveRegionMode()==REGION_FULL) {
    makerangeFull(pMap);
    return;
  }

  // Marching stride: the explicit lod step, or the binning factor in auto
  // mode (the cell budget only applies to the full region mode).
  m_nStep = (m_nLod==LOD_AUTO) ? m_nBinFac : m_nLod;
  if (m_nStep<1)
    m_nStep = 1;

  //
  // col,row,sec
  //

  const Matrix4D &xfm = pMap->getXformMatrix();
  if (!xfm.isIdent()) {
    // apply inv of xformMat
    Matrix3D rmat = xfm.getMatrix3D();
    rmat = rmat.invert();
    Vector4D tr = xfm.getTransPart();
    cent -= tr;
    cent = rmat.mulvec(cent);
  }

  Vector4D vmin(cent.x()-extent, cent.y()-extent, cent.z()-extent);
  Vector4D vmax(cent.x()+extent, cent.y()+extent, cent.z()+extent);

  // get origin / translate the origin to (0,0,0)
  vmin -= pMap->getOrigin();
  vmax -= pMap->getOrigin();

  if (pXtal!=NULL) {
    const CrystalInfo &xt = pXtal->getXtalInfo();
    xt.orthToFrac(vmin);
    xt.orthToFrac(vmax);

    // check PBC (the stored block must span the whole cell)
    const double dimx = pMap->getColGridSize()*pMap->getColNo();
    const double dimy = pMap->getRowGridSize()*pMap->getRowNo();
    const double dimz = pMap->getSecGridSize()*pMap->getSecNo();
    const double cea = xt.a();
    const double ceb = xt.b();
    const double cec = xt.c();
    const bool bSpansCell = qlib::isNear4(dimx, cea) &&
                            qlib::isNear4(dimy, ceb) &&
                            qlib::isNear4(dimz, cec);
    m_bPBC = isPBCEligible(pXtal, bSpansCell);
  }
  else {
    m_bPBC = false;
  }

  if (pXtal!=NULL) {
    vmin.x() *= pXtal->getColInterval();
    vmin.y() *= pXtal->getRowInterval();
    vmin.z() *= pXtal->getSecInterval();
    vmax.x() *= pXtal->getColInterval();
    vmax.y() *= pXtal->getRowInterval();
    vmax.z() *= pXtal->getSecInterval();
  }
  else {
    vmin.x() /= pMap->getColGridSize();
    vmin.y() /= pMap->getRowGridSize();
    vmin.z() /= pMap->getSecGridSize();
    vmax.x() /= pMap->getColGridSize();
    vmax.y() /= pMap->getRowGridSize();
    vmax.z() /= pMap->getSecGridSize();
  }

  if (!m_bPBC) {
    // limit XYZ in the available region of map
    vmin.x() = floor(qlib::max<double>(vmin.x(), pMap->getStartCol()));
    vmin.y() = floor(qlib::max<double>(vmin.y(), pMap->getStartRow()));
    vmin.z() = floor(qlib::max<double>(vmin.z(), pMap->getStartSec()));
    
    vmax.x() = floor(qlib::min<double>(vmax.x(), pMap->getStartCol()+pMap->getColNo()));
    vmax.y() = floor(qlib::min<double>(vmax.y(), pMap->getStartRow()+pMap->getRowNo()));
    vmax.z() = floor(qlib::min<double>(vmax.z(), pMap->getStartSec()+pMap->getSecNo()));
  }

  // the box can lie entirely outside the map (non-PBC): clamp to an empty
  // range instead of a negative size
  m_nActCol = qlib::max(0, int(vmax.x() - vmin.x()));
  m_nActRow = qlib::max(0, int(vmax.y() - vmin.y()));
  m_nActSec = qlib::max(0, int(vmax.z() - vmin.z()));

  m_nStCol = int(vmin.x());
  m_nStRow = int(vmin.y());
  m_nStSec = int(vmin.z());
  //int stcol = int(vmin.x())-pMap->getStartCol();
  //int strow = int(vmin.y())-pMap->getStartRow();
  //int stsec = int(vmin.z())-pMap->getStartSec();
}

void MapSurfRenderer::makerangeFull(ScalarObject *pMap)
{
  // Full region mode: no periodic wrap, the surface is closed at the
  // region boundary, and the range is the stored block clipped to the
  // padded view box / molecule boundary, in absolute cell-grid node
  // indices.
  m_bPBC = false;
  m_bCapDisplay = true;

  int lo[3], hi[3], s;
  computeFullRegion(pMap, lo, hi, s);

  const int st[3] = {pMap->getStartCol(), pMap->getStartRow(), pMap->getStartSec()};
  const int n[3] = {pMap->getColNo(), pMap->getRowNo(), pMap->getSecNo()};

  // Align the sample nodes to multiples of the stride relative to the
  // block start; the aligned span never passes the last aligned node, so
  // no cube reads past the block.
  const LodRange rc = lodAlignRange(lo[0], hi[0], st[0], n[0], s);
  const LodRange rr = lodAlignRange(lo[1], hi[1], st[1], n[1], s);
  const LodRange rs = lodAlignRange(lo[2], hi[2], st[2], n[2], s);

  m_nStCol = rc.start;
  m_nStRow = rr.start;
  m_nStSec = rs.start;
  m_nActCol = rc.span;
  m_nActRow = rr.span;
  m_nActSec = rs.span;
  m_nStep = s;

  const int clo[3] = {rc.start, rr.start, rs.start};
  const int chi[3] = {rc.start + rc.span, rr.start + rr.span, rs.start + rs.span};
  setCurRegion(clo, chi, s);

  MB_DPRINTLN("MapSurfRend> full region [%d,%d]x[%d,%d]x[%d,%d] of %dx%dx%d nodes, step %d",
              clo[0], chi[0], clo[1], chi[1], clo[2], chi[2], n[0], n[1], n[2], s);
}

void MapSurfRenderer::setupColorEnv()
{
  ScalarObject *pMap = m_pCMap;

  /////////////////////
  // setup workarea

  m_dLevel = resolveLevel(pMap);

  m_nMapColNo = pMap->getColNo();
  m_nMapRowNo = pMap->getRowNo();
  m_nMapSecNo = pMap->getSecNo();

  m_pColMapObj = NULL;
  m_pGrad = NULL;
  m_pColMol = MolCoordPtr();

  if (getColorMode()==MapRenderer::MAPREND_MULTIGRAD) {
    m_pGrad = getMultiGrad().get();
    LString nm = getColorMapName();
    if (!nm.isEmpty()) {
      m_pColMapObj = ensureNotNull(getScene())->getObjectByNameAs<qsys::ScalarObject>(nm).get();
    }
    if (m_pColMapObj==NULL) {
      LOG_DPRINTLN("MapSurfRend> \"%s\" is not a scalar object.", nm.c_str());
    }
    setupXformMat();
  }
  else if (!m_bGenSurfMode &&
           getColorMode()==MapRenderer::MAPREND_MOLFANC) {
    if (m_nTgtMolID!=qlib::invalid_uid) {
      qsys::ObjectPtr pobj = SceneManager::getObjectS(m_nTgtMolID);
      m_pColMol = MolCoordPtr(pobj, qlib::no_throw_tag());
    }
    if (!m_pColMol.isnull()) {
      makeAtomPosMap();

      // Sync the ColoringScheme fallback color with the solid color prop
      molstr::ColSchmHolder::setDefaultColor(MapRenderer::getColor());

      // initialize the coloring schemes (this renderer's and the target
      // mol's, both evaluated by ColSchmHolder::getColor())
      startColoring(m_pColMol, this);

      setupXformMat();
    }
    else {
      LOG_DPRINTLN("MapSurfRend> MOLFANC target mol \"%d\" is not found.",
                   int(m_nTgtMolID));
      // Don't keep a map that pins the MolCoordPtr of a removed object
      invalidateAtomPosMap();
    }
  }
}

void MapSurfRenderer::cleanupColorEnv()
{
  // cleanup for MOLFANC mode
  if (!m_pColMol.isnull())
    endColoring(m_pColMol);
  // m_pAtomPosMap is intentionally kept alive here: it is cached across
  // renders and dropped only via invalidateAtomPosMap().
  m_pColMol = MolCoordPtr();

  m_pColMapObj = NULL;
  m_pGrad = NULL;
}

void MapSurfRenderer::renderImpl(DisplayContext *pdl)
{
  setupColorEnv();

  /////////////////////
  // do marching cubes

  const bool bGenSurf = (pdl==NULL);

  if (bGenSurf) {
    // gen-surf path: transient double-precision records, no mesh cache
    // (keeps generateSurfObj output byte-identical to the historical path)
    std::vector<MCVertBuf> slabs;
    runMarchingCubes(true, slabs);

    // dust: drop the triangles of the hidden pieces (the surface object
    // gets what the display shows)
    std::vector<char> keep;
    if (isDustActive())
      dustKeepMask(slabs, m_xform, keep);

    const int nslabs = (int) slabs.size();
    size_t itri = 0;
    for (int si=0; si<nslabs; ++si) {
      const MCVertBuf &buf = slabs[si];
      if (keep.empty()) {
        for (MCVertBuf::const_iterator it = buf.begin(); it != buf.end(); ++it)
          addMSVert(it->pos, it->norm);
        continue;
      }
      for (size_t i=0; i+3<=buf.size(); i+=3, ++itri) {
        if (!keep[itri])
          continue;
        for (size_t k=0; k<3; ++k)
          addMSVert(buf[i+k].pos, buf[i+k].norm);
      }
    }
    // benchmark timing (uncomment when profiling):
    // const std::chrono::steady_clock::time_point t1 = ...;
    // LOG_DPRINTLN("MapSurfRend> replay %.2f ms (gensurf)", replay_ms);
  }
  else {
    // display path: build/reuse the persistent mesh cache, then replay it
    // into the display list with serial coloring
    if (!m_bMeshCacheValid)
      buildMeshCache();
    if (getColorMode()==MapRenderer::MAPREND_MOLFANC &&
        !m_pColMol.isnull() && m_pAtomPosMap!=NULL && !m_bAidValid)
      resolveAidCache();
    replayMeshCache(pdl);
  }

  cleanupColorEnv();
}

void MapSurfRenderer::runMarchingCubes(bool bGenSurf,
                                       std::vector<MCVertBuf> &slabs) const
{
  ScalarObject *pMap = m_pCMap;

  const int ncol = m_nActCol;
  const int nrow = m_nActRow;
  const int nsec = m_nActSec;

  slabs.clear();
  if (ncol<=0 || nrow<=0 || nsec<=0)
    return; // empty region (box outside the map): nothing to march

  // Phase 1: run the per-cell marching-cubes kernel over the grid, slab by
  // slab along the col axis, recording the emissions into per-slab buffers.
  // The kernel only reads shared state, so the slabs run concurrently on
  // oneTBB; consuming the buffers in slab order reproduces the serial
  // emission order exactly, independent of the thread count.
  const int nslabs = (ncol + m_nStep - 1) / m_nStep;
  slabs.resize(nslabs);

  qlib::parallel_for(0, (size_t) nslabs, [&](size_t si) {
    const int i = (int) si * m_nStep;
    MCVertBuf &out = slabs[si];
    float values[8];
    bool bary[8];

    for (int j=0; j<nrow; j+=m_nStep)
      for (int k=0; k<nsec; k+=m_nStep) {

        int ix = i+m_nStCol - pMap->getStartCol();
        int iy = j+m_nStRow - pMap->getStartRow();
        int iz = k+m_nStSec - pMap->getStartSec();
        if (!m_bPBC) {
          // The whole cube (far corner at +step) must lie inside the map
          // block; getDen() returns 0 outside, which would cut a bogus
          // surface along the block edge.
          if (ix<0||iy<0||iz<0)
            continue;
          if (ix+m_nStep>=m_nMapColNo||
              iy+m_nStep>=m_nMapRowNo||
              iz+m_nStep>=m_nMapSecNo)
            continue;
        }

        bool bin = false;
        int ii;
        for (ii=0; ii<8; ii++) {
          const int ixx = ix + (mct::cubeVertexOffset[ii][0]) * m_nStep;
          const int iyy = iy + (mct::cubeVertexOffset[ii][1]) * m_nStep;
          const int izz = iz + (mct::cubeVertexOffset[ii][2]) * m_nStep;
          values[ii] = getDen(ixx, iyy, izz);

          // check mol boundary
          bary[ii] = inMolBndry(pMap, ixx, iyy, izz);
          if (bary[ii])
            bin = true;
        }

        if (!bin)
          continue;

        marchCubeCell(i, j, k, values, bary, bGenSurf, out);
      }
  });

  // benchmark timing (uncomment when profiling; measure around the
  // parallel_for above):
  // LOG_DPRINTLN("MapSurfRend> MC build %.2f ms "
  //              "(backend=%s, threads=%d, %d slabs, %d verts)",
  //              build_ms,
  //              qlib::parallel_enabled() ? "oneTBB" : "serial",
  //              qlib::parallel_max_concurrency(), nslabs, (int) nrec);
}

bool MapSurfRenderer::wantCountCaps() const
{
  if (m_nClipCapMode==gfx::ClipCapPrim::MODE_OFF)
    return false;
  // for the slab cap (the scene's switch) or the cap of a clip plane of
  // this renderer
  qsys::ScenePtr pScene = getScene();
  if ((pScene.isnull() || !pScene->isClipCap()) && getClipPlanes().empty())
    return false;
  // Not with dust: the caps of the hidden pieces would have to be left out
  // of the count, piece by piece. Not with a molecule boundary: its cut
  // stays open anyway.
  return !isCapEnabled(false) && !isDustActive() && !isUseMolBndry();
}

void MapSurfRenderer::buildMeshCache()
{
  m_bCountCaps = wantCountCaps();

  std::vector<MCVertBuf> slabs;
  runMarchingCubes(false, slabs);

  size_t nrec = 0;
  for (size_t si=0; si<slabs.size(); ++si)
    nrec += slabs[si].size();

  auto toCached = [](const MCVert &r) {
    CachedVert cv;
    cv.x = (float) r.pos.x();
    cv.y = (float) r.pos.y();
    cv.z = (float) r.pos.z();
    cv.nx = (float) r.norm.x();
    cv.ny = (float) r.norm.y();
    cv.nz = (float) r.norm.z();
    cv.aid = -1;
    return cv;
  };

  m_countCapPos.clear();
  m_countCapBox.setEmpty();
  m_meshCache.clear();
  m_dustComps.clear();
  m_bDustCompValid = false;
  m_meshBox.setEmpty();

  if (isDustActive()) {
    // Dust: label the connected pieces, and lay the cache out piece by
    // piece, largest (by the dust metric) first. The displayed part is then
    // a prefix, so a later dust_size change only moves the cut.
    std::vector<int> triComp;
    std::vector<dust::Comp> comps;
    dust::labelComponents(slabs, calcXformMat(m_pCMap), triComp, comps);

    std::vector<int> order;
    dust::sortComps(comps, m_nDustMetric, order);

    std::vector<size_t> start(comps.size());
    m_dustComps.resize(comps.size());
    size_t off = 0;
    for (size_t r=0; r<order.size(); ++r) {
      start[order[r]] = off;
      off += comps[order[r]].nverts;
      m_dustComps[r] = comps[order[r]];
    }

    m_meshCache.resize(off);
    size_t itri = 0;
    for (size_t si=0; si<slabs.size(); ++si) {
      const MCVertBuf &buf = slabs[si];
      for (size_t i=0; i+3<=buf.size(); i+=3, ++itri) {
        size_t &o = start[triComp[itri]];
        for (size_t k=0; k<3; ++k)
          m_meshCache[o++] = toCached(buf[i+k]);
      }
    }

    m_bDustCompValid = true;
    applyDustCut();
  }
  else {
    // The border caps made only for the slab cap's parity count
    // (m_bCountCaps, while cap_mode does not display them) are kept apart.
    const bool bCountOnly = m_bCountCaps && !isCapEnabled(false);
    m_meshCache.reserve(nrec);
    for (size_t si=0; si<slabs.size(); ++si) {
      const MCVertBuf &buf = slabs[si];
      for (MCVertBuf::const_iterator it = buf.begin(); it != buf.end(); ++it) {
        if (bCountOnly && it->cap) {
          m_countCapBox.merge(it->pos);
          m_countCapPos.push_back((float) it->pos.x());
          m_countCapPos.push_back((float) it->pos.y());
          m_countCapPos.push_back((float) it->pos.z());
          continue;
        }
        m_meshCache.push_back(toCached(*it));
        m_meshBox.merge(it->pos);
      }
    }
    m_nDustVerts = m_meshCache.size();
  }

  m_bMeshCacheValid = true;
  m_bAidValid = false;

  // benchmark timing (uncomment when profiling):
  // LOG_DPRINTLN("MapSurfRend> mesh flatten %.2f ms (%d verts, %.1f MB)",
  //              flat_ms, (int) nrec,
  //              double(nrec * sizeof(CachedVert)) / (1024.0 * 1024.0));
}

void MapSurfRenderer::applyDustCut()
{
  std::vector<int> order(m_dustComps.size());
  for (size_t i=0; i<order.size(); ++i)
    order[i] = (int) i;
  const int k = dust::keepCount(m_dustComps, order, m_nDustMetric, m_dDustSize);

  m_nDustVerts = 0;
  m_meshBox.setEmpty();
  for (int i=0; i<k; ++i) {
    const dust::Comp &c = m_dustComps[i];
    m_nDustVerts += c.nverts;
    if (!c.box.isEmpty()) {
      m_meshBox.merge(c.box.vstart);
      m_meshBox.merge(c.box.vend);
    }
  }
}

void MapSurfRenderer::reorderDustComps()
{
  std::vector<int> order;
  dust::sortComps(m_dustComps, m_nDustMetric, order);

  bool bIdentity = true;
  for (size_t i=0; i<order.size(); ++i)
    if (order[i] != (int) i) {
      bIdentity = false;
      break;
    }
  if (bIdentity)
    return;

  // block offsets of the pieces in the current layout
  std::vector<size_t> start(m_dustComps.size());
  size_t off = 0;
  for (size_t i=0; i<m_dustComps.size(); ++i) {
    start[i] = off;
    off += m_dustComps[i].nverts;
  }

  // the aid column moves with the vertices, so the MOLFANC atoms stay valid
  std::vector<CachedVert> cache;
  cache.reserve(m_meshCache.size());
  std::vector<dust::Comp> comps(m_dustComps.size());
  for (size_t r=0; r<order.size(); ++r) {
    const dust::Comp &c = m_dustComps[order[r]];
    const size_t s0 = start[order[r]];
    cache.insert(cache.end(), m_meshCache.begin() + s0,
                 m_meshCache.begin() + s0 + c.nverts);
    comps[r] = c;
  }
  m_meshCache.swap(cache);
  m_dustComps.swap(comps);
}

void MapSurfRenderer::dustKeepMask(const std::vector<MCVertBuf> &slabs,
                                   const Matrix4D &xf,
                                   std::vector<char> &keep) const
{
  std::vector<int> triComp;
  std::vector<dust::Comp> comps;
  dust::labelComponents(slabs, xf, triComp, comps);

  std::vector<int> order;
  dust::sortComps(comps, m_nDustMetric, order);
  const int k = dust::keepCount(comps, order, m_nDustMetric, m_dDustSize);

  std::vector<char> keepComp(comps.size(), 0);
  for (int r=0; r<k; ++r)
    keepComp[order[r]] = 1;

  keep.resize(triComp.size());
  for (size_t t=0; t<triComp.size(); ++t)
    keep[t] = keepComp[triComp[t]];
}

void MapSurfRenderer::setDustSize(double d)
{
  if (d == m_dDustSize)
    return;
  m_dDustSize = d;
  if (m_bMeshCacheValid && m_bDustCompValid) {
    // the pieces of the current mesh are known: only move the cut
    applyDustCut();
    invalidateGpuMesh();
    super_t::invalidateDisplayCache();
  }
  else if (m_bMeshCacheValid && !isDustActive()) {
    // built without dust and dust stays off: the whole mesh is shown
  }
  else {
    // the pieces are unknown (dust turned on, or no mesh yet): rebuild
    invalidateGeomCache();
  }
}

void MapSurfRenderer::setDustMetric(int n)
{
  if (n == m_nDustMetric)
    return;
  m_nDustMetric = n;
  if (m_bMeshCacheValid && m_bDustCompValid) {
    reorderDustComps();
    applyDustCut();
    invalidateGpuMesh();
    super_t::invalidateDisplayCache();
  }
  else if (m_bMeshCacheValid && !isDustActive()) {
    // no effect while dust is off
  }
  else {
    invalidateGeomCache();
  }
}

void MapSurfRenderer::resolveAidCache()
{
  MB_ASSERT(m_pAtomPosMap!=NULL);

  // All the vertices, the hidden dust pieces included: a later dust_size or
  // dust_metric change reveals them without re-resolving.

  const size_t nverts = m_meshCache.size();
  std::vector<int> aids;
  m_pAtomPosMap->searchNearestAtoms(nverts, [&](size_t i) {
    const CachedVert &cv = m_meshCache[i];
    Vector4D vv(cv.x, cv.y, cv.z);
    vv.w() = 1.0;
    m_xform.xform4D(vv);
    return vv;
  }, aids);
  for (size_t i=0; i<nverts; ++i) {
    int aid = aids[i];
    if (m_dColMolRange > 0.0) {
      const CachedVert &cv = m_meshCache[i];
      Vector4D vv(cv.x, cv.y, cv.z);
      vv.w() = 1.0;
      m_xform.xform4D(vv);
      aid = limitColorAid(aid, vv);
    }
    m_meshCache[i].aid = aid;
  }

  m_bAidValid = true;

  // benchmark timing (uncomment when profiling):
  // LOG_DPRINTLN("MapSurfRend> aid resolve %.2f ms (parallel, %d verts)",
  //              aid_ms, (int) nverts);
}

void MapSurfRenderer::replayMeshCache(DisplayContext *pdl)
{
  // Serial replay: vertex colors are evaluated here because the coloring
  // schemes (incl. script-implemented ones) are not safe to call
  // concurrently.
  const int cmode = getColorMode();
  // MOLFANC with a resolved aid column: colors are memoized per atom, so
  // the (two-pass) coloring-scheme evaluation runs once per atom instead
  // of once per vertex.
  const bool bMolFanc = (cmode==MapRenderer::MAPREND_MOLFANC &&
                         m_bAidValid && !m_pColMol.isnull());
  const bool bColor = (cmode!=MapRenderer::MAPREND_SIMPLE);
  std::unique_ptr<molstr::AtomColorMemo> pAtoms;
  if (bMolFanc)
    pAtoms.reset(new molstr::AtomColorMemo(m_pColMol, this, SelectionPtr(), getSceneID()));
  // a vertex with no atom (none near enough, colormol_range) or no colour
  const ColorPtr pBase = MapRenderer::getColor();

  const size_t nverts = m_nDustVerts;
  for (size_t i=0; i<nverts; ++i) {
    const CachedVert &cv = m_meshCache[i];
    const Vector4D pos(cv.x, cv.y, cv.z);
    if (bMolFanc) {
      // no atom (or no colour): the solid color, as the GPU path
      // (resolveVertexColors) -- not the previous vertex's colour
      const ColorPtr &pcol = pAtoms->get(cv.aid).pCol;
      pdl->color(pcol.isnull() ? pBase : pcol);
    }
    else if (bColor) {
      setVertexColor(pdl, pos);
    }
#ifdef SHOW_NORMAL
    m_tmpv.push_back(pos);
    m_tmpv.push_back(pos + Vector4D(cv.nx, cv.ny, cv.nz));
#endif
    pdl->normal(Vector4D(cv.nx, cv.ny, cv.nz));
    pdl->vertex(pos);
  }

  // benchmark timing (uncomment when profiling):
  // LOG_DPRINTLN("MapSurfRend> replay/color %.2f ms (colormode=%d, %d verts)",
  //              replay_ms, cmode, (int) nverts);
}

void MapSurfRenderer::invalidateMeshCache()
{
  m_meshCache.clear();
  std::vector<CachedVert>().swap(m_meshCache);
  m_nDustVerts = 0;
  std::vector<dust::Comp>().swap(m_dustComps);
  m_bDustCompValid = false;
  m_bMeshCacheValid = false;
  m_bAidValid = false;
  invalidateCurRegion();
  m_trigGpuPrim.invalidate();
  m_clipCap.invalidateGrid();
  m_planeCap.invalidateGrid();
  super_t::invalidateDisplayCache();
}

void MapSurfRenderer::invalidateGpuMesh()
{
  m_countCapPrim.invalidate();
  m_trigGpuPrim.invalidate();
}

void MapSurfRenderer::invalidateGeomCache()
{
  invalidateMeshCache();
}

void MapSurfRenderer::invalidateDisplayCache()
{
  // Generic (color-level) invalidation: keep the mesh cache, mark the
  // GPU-side colors dirty, and drop the display list as before. All
  // geometry-affecting inputs route through invalidateGeomCache()/
  // invalidateMeshCache() instead.
  m_bColorDirty = true;
  m_clipCap.invalidateGrid();
  m_planeCap.invalidateGrid();
  super_t::invalidateDisplayCache();
}

Vector4D MapSurfRenderer::getGrdNorm2(int ix, int iy, int iz) const
{
  Vector4D rval;

  // Central difference over one marching stride: at coarse strides the
  // +-1 node difference is high-frequency noise relative to the surface.
  const int n = m_nStep;
  rval.x() = getDen(ix-n, iy,   iz  ) - getDen(ix+n, iy,   iz );
  rval.y() = getDen(ix,   iy-n, iz  ) - getDen(ix,   iy+n, iz  );
  rval.z() = getDen(ix,   iy,   iz-n) - getDen(ix,   iy,   iz+n);

  return rval;
}

/// True when all four cube corners of border face iBorder are inside the
/// molecule boundary (bdr_verts[iBorder][0..3] hold the corner indices;
/// [4..7] hold the edge indices, offset by 8).
inline bool isBorderFaceInBndry(const bool bary[8], int iBorder)
{
  const int *iverts = bdr_verts[iBorder];
  for (int i=0; i<4; ++i)
    if (!bary[iverts[i]])
      return false;
  return true;
}

inline int getVertFlag4(int iVertFlag, const int *iv)
{
  int ires = 0;

  for (int i=0; i<4; ++i)
    if (iVertFlag & (1<<iv[i]))
      ires |= 1<<i;

  return ires;
}


//////////////////////////////////////////

void MapSurfRenderer::marchCubeCell(int fx, int fy, int fz,
                                    const float values[8],
                                    const bool bary[8],
                                    bool bGenSurf, MCVertBuf &out) const
{
  int iCorner, iVertex, iEdge, iTriangle, iFlagIndex, iEdgeFlags;

  Vector4D asEdgeVertex[12];
  Vector4D asEdgeNorm[12];
  quint64 asEdgeKey[12];
  Vector4D norms[8];
  bool edgeBinFlags[12];

  // Find which vertices are above the level (0) and which are not (1)
  iFlagIndex = gfx::mc::cornerFlags(values, m_dLevel);

  // Border caps close the surface at the range boundary. The policy is
  // the cap_mode property; CAP_AUTO keeps the historical coupling to the
  // region mode and the gen-surf path. m_bCountCaps: the caps are also made
  // for the slab cap's parity count when they are not displayed
  // (buildMeshCache() keeps them apart).
  const bool bCapShown = isCapEnabled(bGenSurf);
  const bool bCap = bCapShown || m_bCountCaps;

  // The corners outside of what the caps fill. The displayed caps fill the
  // side above the level, whatever its sign (the historical behavior). The
  // caps made for the count alone fill the solid the surface encloses: the
  // side below a negative level (the negative peaks of a difference map).
  const int iSolidOut = (!bCapShown && m_dLevel<0) ? (~iFlagIndex & 255) : iFlagIndex;

  // If the cube is entirely on one side of the surface, there are no
  // intersections; it only has border caps when it is on the filled side.
  if(iFlagIndex == 255 && !(bCap && iSolidOut == 0)) {
    return;
  }

  // Calclate the 6-bit border flags
  int border_flag = 0;
  if (fx==0)
    border_flag |= 1<<0;
  if (m_nActCol<=fx+m_nStep)
    border_flag |= 1<<1;
  if (fy==0)
    border_flag |= 1<<2;
  if (m_nActRow<=fy+m_nStep)
    border_flag |= 1<<3;
  if (fz==0)
    border_flag |= 1<<4;
  if (m_nActSec<=fz+m_nStep)
    border_flag |= 1<<5;

  if(iSolidOut == 0 && bCap) {
    // Fill the border of the extent
    // inside of the iso-surface
    int nx, ny, nz, dx, dy, dz, dx2, dy2, dz2;

    for (int i=0; i<6; ++i) {
      int mask = 1<<i;
      if (border_flag & mask) {

        // The surface is clipped at the molecule boundary (an edge with
        // an outside endpoint is dropped below), so a cap face outside the
        // boundary would stick out where the surface was removed.
        if (!isBorderFaceInBndry(bary, i))
          continue;

        nx = border_normal[i][0];
        ny = border_normal[i][1];
        nz = border_normal[i][2];

        dx = ( (nx+1)/2 )*m_nStep;
        dy = ( (ny+1)/2 )*m_nStep;
        dz = ( (nz+1)/2 )*m_nStep;

        for (int j=0; j<6; ++j) {
          int k = (i%2) * 6 + j;
          // the face spans one marching stride, like the cell itself
          dx2 =  border_plane[k][(3+0-i/2)%3] * m_nStep;
          dy2 =  border_plane[k][(3+1-i/2)%3] * m_nStep;
          dz2 =  border_plane[k][(3+2-i/2)%3] * m_nStep;
          const int gx = fx+dx+dx2, gy = fy+dy+dy2, gz = fz+dz+dz2;
          out.push_back(MCVert{Vector4D(gx, gy, gz), Vector4D(nx, ny, nz),
                               dust::packKey(gx, gy, gz, dust::KEY_NODE), true});
        }
      }
    }
    return;
  }

  // Find which edges are intersected by the surface
  iEdgeFlags = gfx::mc::edgeFlags(iFlagIndex);

  {
    for (int ii=0; ii<8; ii++) {
      norms[ii].w() = -1.0;
    }
  }
  ScalarObject *pMap = m_pCMap;
  const int ix = fx+m_nStCol - pMap->getStartCol();
  const int iy = fy+m_nStRow - pMap->getStartRow();
  const int iz = fz+m_nStSec - pMap->getStartSec();

  // Find the point of intersection of the surface with each edge
  // Then find the normal to the surface at those points
  for(iEdge = 0; iEdge < 12; iEdge++) {
    //if there is an intersection on this edge
    if(iEdgeFlags & (1<<iEdge)) {
      const int ec0 = mct::cubeEdgeConnection[iEdge][0];
      const int ec1 = mct::cubeEdgeConnection[iEdge][1];
      if (bary[ec0]==false || bary[ec1]==false) {
        edgeBinFlags[iEdge] = false;
        continue;
      }
      edgeBinFlags[iEdge] = true;

      const double fOffset = gfx::mc::edgeOffset(values[ ec0 ],
                                                 values[ ec1 ],
                                                 float(m_dLevel));

      asEdgeVertex[iEdge].x() =
        double(fx) +
          (mct::cubeVertexOffset[ec0][0] + fOffset*mct::cubeEdgeDirection[iEdge][0]) * m_nStep;
      asEdgeVertex[iEdge].y() =
        double(fy) +
          (mct::cubeVertexOffset[ec0][1] + fOffset*mct::cubeEdgeDirection[iEdge][1]) * m_nStep;
      asEdgeVertex[iEdge].z() =
        double(fz) +
          (mct::cubeVertexOffset[ec0][2] + fOffset*mct::cubeEdgeDirection[iEdge][2]) * m_nStep;
      asEdgeVertex[iEdge].w() = 0;

      // lattice key: the lower node of the grid edge and the edge axis
      // (the two cells sharing the edge interpolate it from opposite ends,
      // so only the key, not the position, is identical in both)
      {
        int g[3], axis = 0;
        for (int d=0; d<3; ++d) {
          const int lo = qlib::min(mct::cubeVertexOffset[ec0][d],
                                   mct::cubeVertexOffset[ec1][d]);
          if (mct::cubeEdgeDirection[iEdge][d]!=0)
            axis = d;
          g[d] = lo * m_nStep;
        }
        asEdgeKey[iEdge] = dust::packKey(fx+g[0], fy+g[1], fz+g[2], axis);
      }

      Vector4D nv0,nv1;
      if (norms[ ec0 ].w()<0.0) {
        const int ixx = ix + (mct::cubeVertexOffset[ec0][0]) * m_nStep;
        const int iyy = iy + (mct::cubeVertexOffset[ec0][1]) * m_nStep;
        const int izz = iz + (mct::cubeVertexOffset[ec0][2]) * m_nStep;
        nv0 = norms[ec0] = getGrdNorm2(ixx, iyy, izz);
      }
      else {
        nv0 = norms[ec0];
      }
      if (norms[ ec1 ].w()<0.0) {
        const int ixx = ix + (mct::cubeVertexOffset[ec1][0]) * m_nStep;
        const int iyy = iy + (mct::cubeVertexOffset[ec1][1]) * m_nStep;
        const int izz = iz + (mct::cubeVertexOffset[ec1][2]) * m_nStep;
        nv1 = norms[ec1] = getGrdNorm2(ixx, iyy, izz);
      }
      else {
        nv1 = norms[ec1];
      }
      asEdgeNorm[iEdge] = (nv0.scale(1.0-fOffset) + nv1.scale(fOffset)).normalize();
    }
  }

  // Draw the triangles that were found.  There can be up to five per cube
  for(iTriangle = 0; iTriangle < 5; iTriangle++) {
    if(mct::triangleConnectionTable[iFlagIndex][3*iTriangle] < 0)
      break;

    bool bNotDraw = false;
    for(iCorner = 0; iCorner < 3; iCorner++) {
      iVertex = mct::triangleConnectionTable[iFlagIndex][3*iTriangle+iCorner];
      if (!edgeBinFlags[iVertex]) {
        bNotDraw = true;
        break;
      }
    }
    if (bNotDraw)
      continue;

    for(iCorner = 0; iCorner < 3; iCorner++) {
      iVertex = mct::triangleConnectionTable[iFlagIndex][3*iTriangle+iCorner];

      // The negative-level normal flip is applied at record time; phase 2
      // replays the records verbatim.
      if (m_dLevel<0)
        out.push_back(MCVert{asEdgeVertex[iVertex], -asEdgeNorm[iVertex],
                             asEdgeKey[iVertex]});
      else
        out.push_back(MCVert{asEdgeVertex[iVertex], asEdgeNorm[iVertex],
                             asEdgeKey[iVertex]});

    } // for(iCorner = 0; iCorner < 3; iCorner++)

  } // for(iTriangle = 0; iTriangle < 5; iTriangle++)


  // Fill the border of the extent
  if(bCap) {
    Vector4D v[8+12];
    quint64 vkey[8+12];
    for (int i=0; i<8; ++i) {
      const int gx = fx + mct::cubeVertexOffset[i][0] * m_nStep;
      const int gy = fy + mct::cubeVertexOffset[i][1] * m_nStep;
      const int gz = fz + mct::cubeVertexOffset[i][2] * m_nStep;
      v[i] = Vector4D(gx, gy, gz);
      v[i].w() = 0;
      vkey[i] = dust::packKey(gx, gy, gz, dust::KEY_NODE);
    }
    for (int i=0; i<12; ++i) {
      v[i+8] = asEdgeVertex[i];
      vkey[i+8] = asEdgeKey[i];
    }
    
    for (int iBorder=0; iBorder<6; ++iBorder) {
      int mask = 1<<iBorder;
      if (border_flag & mask) {

        // Same clipping as above. This face also refers to the edge
        // vertices v[8..19]: an edge dropped at the molecule boundary
        // never had asEdgeVertex[] computed, and using it put a cap
        // corner at the grid origin (a spike). All four corners being
        // inside guarantees every edge of the face was computed.
        if (!isBorderFaceInBndry(bary, iBorder))
          continue;
        
        Vector4D norm(border_normal[iBorder][0], border_normal[iBorder][1], border_normal[iBorder][2]);
        
        const int *iverts = bdr_verts[iBorder]; //{0, 4, 7, 3};
        int ivf4 = getVertFlag4(iSolidOut, iverts);

        const int *tris = bdr_tris[ivf4];
        int ntris = 3;
        if (ivf4==5 || ivf4==10) {
          // Saddle face: all four edges are crossed, and the surface cuts
          // the face along two segments, either (edge 0 - edge 1, edge 2 -
          // edge 3) or (edge 3 - edge 0, edge 1 - edge 2). The cap has to
          // end on the segments the triangles of this cell actually have,
          // or the mesh is left open here.
          const int e0 = iverts[4] - 8, e1 = iverts[5] - 8;
          bool bSeg01 = false;
          for (int it=0; it<5 && !bSeg01; ++it) {
            const int *t = &mct::triangleConnectionTable[iFlagIndex][3*it];
            if (t[0]<0) break;
            for (int c=0; c<3; ++c) {
              const int a = t[c], b = t[(c+1)%3];
              if ((a==e0 && b==e1) || (a==e1 && b==e0)) {
                bSeg01 = true;
                break;
              }
            }
          }
          // flag 5: the segment 0-1 cuts off the inside corner 1 (not
          // connected); flag 10: it cuts off the outside corner 1 (connected)
          const bool bConn = (ivf4==5) ? !bSeg01 : bSeg01;
          tris = bdr_saddle_tris[ivf4==10 ? 1 : 0][bConn ? 1 : 0];
          ntris = 4;
        }

        for (int j=0; j<ntris*3; ++j) {
          int iv = tris[j];
          if (iv<0) break;
          out.push_back(MCVert{v[iverts[iv]], norm, vkey[iverts[iv]], true});
        }
      }
    }
    return;
  }

}

///////////////////////////////////////////////////////////////
// GpuPrim display path

void MapSurfRenderer::display(DisplayContext *pdc)
{
  // File (non-GL) export -- incl. umbreon/povray -- and non-fill draw modes
  // (line/point) use the legacy display-list path (render()).
  if (pdc->isFile() || m_nDrawMode!=MSRDRAW_FILL) {
    super_t::display(pdc);
    if (m_nDrawMode==MSRDRAW_FILL &&
        (pdc->hasClipCapSolid() || pdc->hasClipPlaneCap()))
      exportClipCap(pdc);
    return;
  }

  if (!m_bCheckShaderOK) {
    m_bUseShader = m_trigGpuPrim.init(pdc);
    if (m_bUseShader)
      MB_DPRINTLN("MapSurfRend> triangle shader OK");
    m_bCheckShaderOK = true;
  }
  if (!m_bUseShader) {
    // shader unavailable --> legacy path
    super_t::display(pdc);
    return;
  }

  ScalarObject *pMap = getScalarObj();
  if (pMap==NULL)
    return;
  m_pCMap = pMap;

  // The slab cap was switched on after the mesh was built: the border caps
  // its count needs are not there yet, so build the mesh again with them.
  if (m_bMeshCacheValid && !m_bCountCaps && wantCountCaps())
    m_bMeshCacheValid = false;

  const bool bNeedBuild =
      !m_bMeshCacheValid || !m_trigGpuPrim.isValid() || m_bColorDirty ||
      (getColorMode()==MapRenderer::MAPREND_MOLFANC && !m_bAidValid);

  if (bNeedBuild) {
    // mol boundary + map-range info only for a geometry rebuild (see
    // render(): the mesh cache is relative to the range start)
    if (!m_bMeshCacheValid) {
      setupMolBndry();
      makerange();
    }

    setupColorEnv();

    if (!m_bMeshCacheValid) {
      buildMeshCache();
      m_trigGpuPrim.invalidate();
    }
    if (getColorMode()==MapRenderer::MAPREND_MOLFANC &&
        !m_pColMol.isnull() && m_pAtomPosMap!=NULL && !m_bAidValid) {
      resolveAidCache();
      // atom correspondence changed --> colors must be re-resolved
      m_bColorDirty = true;
    }

    if (!m_trigGpuPrim.isValid()) {
      buildGpuMesh(pdc);
    }
    else if (m_bColorDirty) {
      // Color-only change: rewrite colors in place (VBO/VAO reused);
      // rebuild if the vertex count no longer matches.
      if (!updateGpuColors())
        buildGpuMesh(pdc);
    }
    m_bColorDirty = false;

    cleanupColorEnv();
  }

  if (!m_trigGpuPrim.isValid()) {
    m_pCMap = NULL;
    return;
  }

  preRender(pdc);
  if (isClipCapDraw(pdc))
    drawClipCap(pdc, false);
  if (isPlaneCapDraw(pdc))
    drawClipCap(pdc, true);
  pdc->pushMatrix();
  // Apply the same map transform the DL path bakes into its vertices; the
  // cached records stay in cell-grid coordinates.
  setupXformMat(pdc);
  m_trigGpuPrim.setEdgeLineType(pdc->getEdgeLineType());
  m_trigGpuPrim.draw(pdc);
  pdc->popMatrix();
  postRender(pdc);

  m_pCMap = NULL;
}

bool MapSurfRenderer::isClipCapDraw(DisplayContext *pdc) const
{
  return gfx::ClipCapPrim::isCapDraw(pdc) && isClipCapSolid();
}

bool MapSurfRenderer::isPlaneCapDraw(DisplayContext *pdc) const
{
  // The cap of the renderer's clip plane: by clip_cap_mode alone, whatever
  // the scene's slab cap switch says.
  return !getClipPlanes().empty() && gfx::ClipCapPrim::isCapDraw(pdc) && isCountClosed();
}

bool MapSurfRenderer::isClipCapSolid() const
{
  qsys::ScenePtr pScene = getScene();
  if (pScene.isnull() || !pScene->isClipCap())
    return false;
  return isCountClosed();
}

bool MapSurfRenderer::isCountClosed() const
{
  if (m_nClipCapMode==gfx::ClipCapPrim::MODE_OFF)
    return false;

  // The parity count needs a closed mesh around the displayed solid:
  // - a molecule boundary (zone) cut stays open,
  // - the region boundary has to be capped: by the displayed border caps,
  //   or by those made for the count alone (m_bCountCaps; not with dust,
  //   see wantCountCaps()),
  // - the displayed border caps fill the side above the level; at a
  //   negative level that is not the solid the surface encloses, and the
  //   count would come out inverted.
  if (isUseMolBndry())
    return false;
  if (isCapEnabled(false))
    return m_pCMap!=NULL && resolveLevel(m_pCMap)>=0.0;
  return m_bCountCaps;
}

void MapSurfRenderer::drawClipCap(DisplayContext *pdc, bool bPlane)
{
  // bPlane: the cap of the renderer's clip plane (m_planeCap), otherwise the
  // slab cap (m_clipCap). The counted mesh and the colours are the same.
  gfx::ClipCapPrim &cap = bPlane ? m_planeCap : m_clipCap;
  if (bPlane)
    cap.beginPlaneCount(pdc);
  else
    cap.beginCount(pdc);
  pdc->pushMatrix();
  setupXformMat(pdc);
  gfx::ClipCapPrim::drawCount(pdc, m_trigGpuPrim);
  if (m_countCapPrim.isValid())
    gfx::ClipCapPrim::drawCount(pdc, m_countCapPrim);
  pdc->popMatrix();
  cap.endCount(pdc);

  // the bounds of the counted mesh, from cell-grid to the coordinates of
  // the paint call (the map transform is not on the stack here)
  qlib::Box3D cbox = m_meshBox;
  if (!m_countCapBox.isEmpty()) {
    cbox.merge(m_countCapBox.vstart);
    cbox.merge(m_countCapBox.vend);
  }
  qlib::Box3D wbox;
  if (!cbox.isEmpty()) {
    const Matrix4D xf = calcXformMat(m_pCMap);
    for (int c=0; c<8; ++c) {
      Vector4D v((c&1) ? cbox.vend.x() : cbox.vstart.x(),
                 (c&2) ? cbox.vend.y() : cbox.vstart.y(),
                 (c&4) ? cbox.vend.z() : cbox.vstart.z(), 1.0);
      xf.xform4D(v);
      wbox.merge(Vector4D(v.x(), v.y(), v.z()));
    }
  }

  if (m_nClipCapMode==gfx::ClipCapPrim::MODE_SURFACE &&
      getColorMode()!=MapRenderer::MAPREND_SIMPLE) {
    // coloured like the surface: the colours at the points of a grid
    const auto fn = [this](const std::vector<Vector4D> &pts, std::vector<quint32> &cols) {
      capGridColors(pts, cols, getSceneID());
    };
    if (bPlane)
      cap.paintPlaneGrid(pdc, m_dClipCapGrid, getClipPlanes().front(), wbox, fn);
    else
      cap.paintGrid(pdc, m_dClipCapGrid, wbox, fn);
  }
  else {
    // the surface colour, unless a cap colour was given (solid mode)
    const gfx::ColorPtr pcol =
        (m_nClipCapMode==gfx::ClipCapPrim::MODE_SURFACE) ? getColor() : getClipCapColor();
    const quint32 code = pcol->getDevCode(getSceneID());
    if (bPlane)
      cap.paintPlaneSolid(pdc, code, getClipPlanes().front(), wbox);
    else
      cap.paintSolid(pdc, code);
  }

  // the count pass leaves face culling off
  pdc->setRenderState(pdc->getRenderState().withCull(m_bCullFace));
}

void MapSurfRenderer::exportClipCap(DisplayContext *pdc)
{
  ScalarObject *pMap = getScalarObj();
  if (pMap==NULL || m_nClipCapMode==gfx::ClipCapPrim::MODE_OFF)
    return;
  m_pCMap = pMap;

  // The mesh cache of the GL path, built here when the file export comes
  // first (with the border caps the count needs, as display() does)
  if (m_bMeshCacheValid && !m_bCountCaps && wantCountCaps())
    m_bMeshCacheValid = false;
  if (!m_bMeshCacheValid) {
    setupMolBndry();
    makerange();
    setupColorEnv();
    buildMeshCache();
    cleanupColorEnv();
    m_trigGpuPrim.invalidate();
  }
  // the slab cap and / or the cap of the renderer's clip plane
  if (!gfx::ClipCapPrim::exportTargets(pdc, isClipCapSolid(),
                                       isCountClosed() && !getClipPlanes().empty())) {
    m_pCMap = NULL;
    return;
  }

  // The displayed mesh (a prefix of the cache under dust) and the border
  // caps made for the count alone, in cell-grid coordinates
  std::vector<Vector4D> verts;
  verts.reserve(m_nDustVerts + m_countCapPos.size()/3);
  for (size_t i=0; i<m_nDustVerts && i<m_meshCache.size(); ++i) {
    const CachedVert &cv = m_meshCache[i];
    verts.push_back(Vector4D(cv.x, cv.y, cv.z));
  }
  for (size_t i=0; i+3<=m_countCapPos.size(); i+=3)
    verts.push_back(Vector4D(m_countCapPos[i], m_countCapPos[i+1], m_countCapPos[i+2]));
  verts.resize(verts.size() - verts.size()%3);
  std::vector<int> faces(verts.size());
  for (size_t i=0; i<faces.size(); ++i)
    faces[i] = (int) i;

  pdc->pushMatrix();
  setupXformMat(pdc);
  pdc->drawClipCapSolid(verts, faces);
  pdc->popMatrix();

  if (m_nClipCapMode==gfx::ClipCapPrim::MODE_SURFACE &&
      getColorMode()!=MapRenderer::MAPREND_SIMPLE) {
    pdc->setClipCapGrid(m_dClipCapGrid,
                        [this](const std::vector<Vector4D> &pts, std::vector<quint32> &cols) {
                          capGridColors(pts, cols, qlib::invalid_uid);
                        });
  }
  else {
    const gfx::ColorPtr pcol =
        (m_nClipCapMode==gfx::ClipCapPrim::MODE_SURFACE) ? getColor() : getClipCapColor();
    pdc->setClipCapColor(pcol->getCode());
  }
  m_pCMap = NULL;
}

size_t MapSurfRenderer::countMeshEdges(size_t &nOdd, size_t &nMulti, bool bCountCaps)
{
  nOdd = nMulti = 0;
  size_t ntris = 0;
  m_pCMap = getScalarObj();
  if (m_pCMap==NULL)
    return 0;
  setupMolBndry();
  makerange();
  setupColorEnv();

  const bool bSaved = m_bCountCaps;
  m_bCountCaps = bCountCaps;
  std::vector<MCVertBuf> slabs;
  runMarchingCubes(false, slabs);
  m_bCountCaps = bSaved;
  cleanupColorEnv();
  m_pCMap = NULL;

  typedef std::pair<qlib::quint64, qlib::quint64> Edge;
  std::vector<Edge> edges;
  for (const MCVertBuf &buf : slabs) {
    const size_t n = buf.size() - buf.size()%3;
    ntris += n/3;
    for (size_t i=0; i<n; i+=3) {
      for (int k=0; k<3; ++k) {
        const qlib::quint64 a = buf[i+k].key;
        const qlib::quint64 b = buf[i+(k+1)%3].key;
        if (a!=b)
          edges.push_back(a<b ? Edge(a, b) : Edge(b, a));
      }
    }
  }
  std::sort(edges.begin(), edges.end());
  for (size_t i=0; i<edges.size(); ) {
    size_t j = i;
    while (j<edges.size() && edges[j]==edges[i])
      ++j;
    const size_t cnt = j - i;
    if (cnt%2==1)
      ++nOdd;
    else if (cnt>2)
      ++nMulti;
    i = j;
  }
  return ntris;
}

void MapSurfRenderer::capGridColors(const std::vector<Vector4D> &pts,
                                    std::vector<quint32> &cols,
                                    qlib::uid_t nCtxtID)
{
  // the same colouring as the surface vertices (resolveVertexColors)
  setupColorEnv();

  // colour codes for the display (the scene's colour profile) or, with
  // an invalid id, the raw codes (an offline renderer)
  const qlib::uid_t nSceneID = nCtxtID;
  quint32 basecol = 0xFFFFFFFF;
  {
    ColorPtr pbase = MapRenderer::getColor();
    if (!pbase.isnull())
      basecol = pbase->getDevCode(nSceneID);
  }
  cols.assign(pts.size(), basecol);

  const int cmode = getColorMode();
  if (cmode==MapRenderer::MAPREND_MOLFANC && !m_pColMol.isnull() && m_pAtomPosMap!=NULL) {
    std::vector<int> aids;
    m_pAtomPosMap->searchNearestAtoms(pts.size(),
                                      [&pts](std::size_t i) { return pts[i]; }, aids);
    molstr::AtomColorMemo atoms(m_pColMol, this, SelectionPtr(), nSceneID);
    for (size_t i=0; i<pts.size(); ++i) {
      const molstr::AtomColorMemo::Entry &e = atoms.get(limitColorAid(aids[i], pts[i]));
      if (!e.pCol.isnull())
        cols[i] = e.nDevCode;
    }
  }
  else if (cmode==MapRenderer::MAPREND_MULTIGRAD && m_pColMapObj!=NULL && m_pGrad!=NULL) {
    for (size_t i=0; i<pts.size(); ++i) {
      ColorPtr pcol = m_pGrad->getColor(m_pColMapObj->getValueAt(pts[i]));
      if (!pcol.isnull())
        cols[i] = pcol->getDevCode(nSceneID);
    }
  }

  cleanupColorEnv();
}

void MapSurfRenderer::setClipCapGrid(double d)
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

void MapSurfRenderer::setClipCapMode(int n)
{
  m_nClipCapMode = n;
  // no geometry change: only redraw
  super_t::invalidateDisplayCache();
}

void MapSurfRenderer::setClipCapColor(const gfx::ColorPtr &pcol)
{
  m_pClipCapColor = pcol;
  super_t::invalidateDisplayCache();
}

void MapSurfRenderer::unloading()
{
  m_clipCap.invalidate();
  m_planeCap.invalidate();
  m_trigGpuPrim.invalidate();
  super_t::unloading();
}

void MapSurfRenderer::resolveVertexColors(std::vector<quint32> &vcols)
{
  // the displayed prefix only (the rest are hidden dust pieces)
  const size_t nverts = m_nDustVerts;
  vcols.resize(nverts);

  const int cmode = getColorMode();
  const qlib::uid_t nSceneID = getSceneID();

  quint32 basecol = 0xFFFFFFFF;
  {
    ColorPtr pbase = MapRenderer::getColor();
    if (!pbase.isnull())
      basecol = pbase->getDevCode(nSceneID);
  }

  if (cmode==MapRenderer::MAPREND_MOLFANC &&
      m_bAidValid && !m_pColMol.isnull()) {
    // per-atom memoized colors (schemes are evaluated once per atom);
    // unresolved vertices keep the base color, matching the DL path where
    // the baked base color remains in effect on lookup failure
    molstr::AtomColorMemo atoms(m_pColMol, this, SelectionPtr(), nSceneID);
    for (size_t i=0; i<nverts; ++i) {
      const molstr::AtomColorMemo::Entry &e = atoms.get(m_meshCache[i].aid);
      vcols[i] = e.pCol.isnull() ? basecol : e.nDevCode;
    }
  }
  else if (cmode==MapRenderer::MAPREND_MULTIGRAD &&
           m_pColMapObj!=NULL && m_pGrad!=NULL) {
    for (size_t i=0; i<nverts; ++i) {
      const CachedVert &cv = m_meshCache[i];
      Vector4D vv(cv.x, cv.y, cv.z);
      vv.w() = 1.0;
      m_xform.xform4D(vv);
      const double par = m_pColMapObj->getValueAt(vv);
      ColorPtr pcol = m_pGrad->getColor(par);
      vcols[i] = pcol.isnull() ? basecol : pcol->getDevCode(nSceneID);
    }
  }
  else {
    // SIMPLE mode (or unresolved coloring setup): uniform base color.
    // The trig shader has no uniform-color path, so every vertex carries
    // the resolved devcode.
    std::fill(vcols.begin(), vcols.end(), basecol);
  }
}

void MapSurfRenderer::buildGpuMesh(DisplayContext *pdc)
{
  // The count-only border caps belong to the mesh being replaced. Drop them
  // on every rebuild, also when the new mesh has none (cap_mode switched to
  // display the caps, the cap turned off, ...): a stale one would be counted
  // on top of the displayed caps and break the parity of the clip caps.
  m_countCapPrim.invalidate();

  const int nverts = (int) m_nDustVerts;
  if (nverts<=0) {
    m_trigGpuPrim.invalidate();
    return;
  }
  const int nfaces = nverts/3;

  std::vector<quint32> vcols;
  resolveVertexColors(vcols);

  m_trigGpuPrim.setPolygonMode(DisplayContext::POLY_FILL);
  m_trigGpuPrim.alloc(pdc, nverts, nfaces);
  for (int i=0; i<nverts; ++i) {
    const CachedVert &cv = m_meshCache[i];
    m_trigGpuPrim.setVertex(i, Vector4D(cv.x, cv.y, cv.z));
    m_trigGpuPrim.setNormal(i, Vector4D(cv.nx, cv.ny, cv.nz));
    m_trigGpuPrim.setColor(i, vcols[i]);
  }
  // identity triangle soup (the MC emits unshared vertex triples)
  for (int i=0; i<nfaces; ++i)
    m_trigGpuPrim.setFace(i, i*3, i*3+1, i*3+2);
  m_trigGpuPrim.setUpdated(true);

  // the border caps of the slab cap's count (drawn into the stencil only)
  const int ncv = (int) (m_countCapPos.size()/3);
  if (ncv>0 && m_countCapPrim.init(pdc)) {
    m_countCapPrim.setPolygonMode(DisplayContext::POLY_FILL);
    m_countCapPrim.alloc(pdc, ncv, ncv/3);
    for (int i=0; i<ncv; ++i) {
      m_countCapPrim.setVertex(i, Vector4D(m_countCapPos[i*3], m_countCapPos[i*3+1],
                                           m_countCapPos[i*3+2]));
      m_countCapPrim.setNormal(i, Vector4D(0.0, 0.0, 1.0));
      m_countCapPrim.setColor(i, 0xFFFFFFFF);
    }
    for (int i=0; i<ncv/3; ++i)
      m_countCapPrim.setFace(i, i*3, i*3+1, i*3+2);
    m_countCapPrim.setEdgeLineType(DisplayContext::ELT_NONE);
    m_countCapPrim.setUpdated(true);
  }

  // benchmark timing (uncomment when profiling):
  // LOG_DPRINTLN("MapSurfRend> gpu fill %.2f ms (%d verts)", fill_ms, nverts);
}

bool MapSurfRenderer::updateGpuColors()
{
  const int nverts = (int) m_nDustVerts;
  if (nverts<=0 || m_trigGpuPrim.getVertexSize()!=nverts)
    return false;

  std::vector<quint32> vcols;
  resolveVertexColors(vcols);

  for (int i=0; i<nverts; ++i)
    m_trigGpuPrim.setColor(i, vcols[i]);
  m_trigGpuPrim.setUpdated(true);

  // benchmark timing (uncomment when profiling):
  // LOG_DPRINTLN("MapSurfRend> gpu recolor %.2f ms (%d verts)", recol_ms,
  //              nverts);
  return true;
}

void MapSurfRenderer::setupXformMat()
{
  m_xform = calcXformMat(m_pCMap);
}

Matrix4D MapSurfRenderer::calcXformMat(ScalarObject *pMap) const
{
  DensityMap *pXtal = dynamic_cast<DensityMap *>(pMap);

  // Apply the object's xform matrix first, to be consistent with
  // setupXformMat(pdl) used in the display-list path.
  Matrix4D xf = pMap->getXformMatrix();

  // map origin (MRC ORIGIN for DensityMap; zero for crystallographic maps)
  {
    const Vector4D vorig = pMap->getOrigin();
    if (pXtal==NULL || !vorig.isZero3D())
      xf.matprod( Matrix4D::makeTransMat(vorig) );
  }

  //  setup frac-->orth matrix
  if (pXtal!=NULL) {
    Matrix3D orthmat = pXtal->getXtalInfo().getOrthMat();
    xf.matprod( Matrix4D(orthmat) );
  }

  {  
    Vector4D vtmp;
    if (pXtal!=NULL)
      vtmp = Vector4D(1.0/double(pXtal->getColInterval()),
                      1.0/double(pXtal->getRowInterval()),
                      1.0/double(pXtal->getSecInterval()));
    else
      vtmp = Vector4D(pMap->getColGridSize(),
                      pMap->getRowGridSize(),
                      pMap->getSecGridSize());

    //pdl->scale(vtmp);
    xf.matprod( Matrix4D::makeScaleMat(vtmp) );

    vtmp = Vector4D(m_nStCol, m_nStRow, m_nStSec);
    // pdl->translate(vtmp);
    xf.matprod( Matrix4D::makeTransMat(vtmp) );
  }
  return xf;
}

void MapSurfRenderer::collectOccluderBounds(std::vector<qlib::Vector4D> &out) const
{
  // Only the filled surface occludes: line / dot modes are drawn unlit and
  // discarded in the probe bake.
  if (m_nDrawMode!=MSRDRAW_FILL || !m_bMeshCacheValid || m_meshBox.isEmpty())
    return;
  // m_pCMap is cleared after each draw; the map comes from the client.
  ScalarObject *pMap = getScalarObj();
  if (pMap==NULL)
    return;
  // Cell-grid box -> world, as drawn: renderer xform * map xform.
  Matrix4D xf = getXformMatrix();
  xf.matprod(calcXformMat(pMap));
  appendBoxCorners(m_meshBox.vstart, m_meshBox.vend, xf, out);
}

qsys::ObjectPtr MapSurfRenderer::generateSurfObj()
{
  ScalarObject *pMap = getScalarObj();
  m_pCMap = pMap;
  m_bGenSurfMode = true;

  // generate map-range information
  makerange();

  setupXformMat();

  surface::MolSurfObj *pSurfObj = new surface::MolSurfObj();
  m_msverts.clear();
  renderImpl(NULL);
  int nverts = m_msverts.size();
  int nfaces = nverts/3;
  // an empty region (box outside the map, no crossing) gives an empty
  // surface object; MolSurfObj rejects a zero-sized allocation
  if (nverts>0) {
    pSurfObj->setVertSize(nverts);
    for (int i=0; i<nverts; ++i)
      pSurfObj->setVertex(i, m_msverts[i]);
    pSurfObj->setFaceSize(nfaces);
    for (int i=0; i<nfaces; ++i)
      pSurfObj->setFace(i, i*3, i*3+1, i*3+2);
  }
  m_msverts.clear();

  m_bGenSurfMode = false;

  qsys::ObjectPtr rval = qsys::ObjectPtr(pSurfObj);
  return rval;
}

void MapSurfRenderer::setVertexColor(DisplayContext *pdl, const Vector4D &pos)
{
  if (m_bGenSurfMode)
    return;

  Vector4D vv(pos);
  vv.w() = 1.0;
  m_xform.xform4D(vv);

  if (getColorMode()==MapRenderer::MAPREND_MOLFANC) {
    ColorPtr pcol;
    // no atom near enough (or no colour): the solid color
    pdl->color(getColorMol(vv, pcol) && !pcol.isnull() ? pcol : MapRenderer::getColor());
    return;
  }

  // MULTIGRAD mode
  if (m_pColMapObj==NULL)
    return;

  double par = m_pColMapObj->getValueAt(vv);
  ColorPtr pcol = m_pGrad->getColor(par);
  pdl->color(pcol);
}

bool MapSurfRenderer::getColorMol(const Vector4D &v, gfx::ColorPtr &rcol)
{
  if (m_pColMol.isnull())
    return false;
  if (m_pAtomPosMap==NULL)
    return false;

  int aid = limitColorAid(m_pAtomPosMap->searchNearestAtom(v), v);
  if (aid<0) {
    MB_DPRINTLN("nearest atom is not found at (%f,%f,%f)", v.x(), v.y(), v.z());
    return false;
  }

  MolAtomPtr pa = m_pColMol->getAtom(aid);
  if (pa.isnull())
    return false;

  rcol = molstr::ColSchmHolder::getColor(pa);
  return true;
}

int MapSurfRenderer::limitColorAid(int aid, const Vector4D &v) const
{
  if (aid<0 || !(m_dColMolRange > 0.0) || m_pColMol.isnull())
    return aid;
  MolAtomPtr pa = m_pColMol->getAtom(aid);
  if (pa.isnull())
    return -1;
  const Vector4D d = pa->getPos() - v;
  const double r2 = d.x()*d.x() + d.y()*d.y() + d.z()*d.z();
  return r2 <= m_dColMolRange*m_dColMolRange ? aid : -1;
}

void MapSurfRenderer::setColorMolRange(double d)
{
  if (!(d >= 0.0)) {
    MB_THROW(qlib::IllegalArgumentException,
             LString::format("colormol_range must not be negative; %g given", d));
  }
  if (d == m_dColMolRange)
    return;
  m_dColMolRange = d;
  // the nearest atoms stay; which of them colour a vertex changes
  m_bAidValid = false;
  invalidateDisplayCache();
}

void MapSurfRenderer::invalidateAtomPosMap()
{
  m_clipCap.invalidateGrid();
  m_planeCap.invalidateGrid();
  if (m_pAtomPosMap!=NULL) {
    delete m_pAtomPosMap;
    m_pAtomPosMap = NULL;
  }
}

void MapSurfRenderer::makeAtomPosMap()
{
  if (m_pColMol.isnull())
    return;

  // Cached across renders; NULL means "rebuild needed" (see
  // invalidateAtomPosMap callers for the invalidation conditions).
  if (m_pAtomPosMap!=NULL)
    return;

  m_pAtomPosMap = MB_NEW molstr::AtomPosMap2();
  m_pAtomPosMap->setTarget(m_pColMol);
  m_pAtomPosMap->generate(m_pMolSel);
  // Force the lazy CGAL tree build here (not on the first query), so the
  // build happens at a defined point and later queries are read-only.
  m_pAtomPosMap->ensureBuilt();

  // benchmark timing (uncomment when profiling):
  // LOG_DPRINTLN("MapSurfRend> AtomPosMap build %.2f ms", build_ms);
}

/// Resolve mol name, set m_nTgtMolID, listen the MolCoord events,
/// and return the MolCoord object
MolCoordPtr MapSurfRenderer::resolveMolIDImpl(const qlib::LString &name)
{
  qsys::ScenePtr pScene = getScene();
  if (pScene.isnull())
    return MolCoordPtr();

  MolCoordPtr pMol = pScene->getObjectByNameAs<molstr::MolCoord>(name);
  if (pMol.isnull()) {
    return pMol;
  }

  m_nTgtMolID = pMol->getUID();

  // target (possibly a different mol) resolved --> cached atom map is stale
  invalidateAtomPosMap();

  // event handling: attach to the new object
  pMol->addListener(this);

  MB_DPRINTLN("MapSurfRend.resolveMolID> resolved (%s), OK.", name.c_str());
  return pMol;
}

void MapSurfRenderer::setTgtObjName(const qlib::LString &name)
{
  // detach from oldobj
  if (m_nTgtMolID!=qlib::invalid_uid) {
    qsys::ObjectPtr pObj = SceneManager::getObjectS(m_nTgtMolID);
    if (!pObj.isnull()) {
      pObj->removeListener(this);
    }
    m_nTgtMolID = qlib::invalid_uid;
  }
  invalidateAtomPosMap();

  // get object by name
  if (name.isEmpty())
    return;

  m_sTgtMolName = name;

  if (getScene().isnull())
    return; // Scene is not loaded (when called in the scene-file loading)

  MolCoordPtr pMol = resolveMolIDImpl(name);
  if (pMol.isnull()) {
    LOG_DPRINTLN("MapSurfRend> \"%s\" is not a MolCoord object.", name.c_str());
    return;
  }

  invalidateDisplayCache();
}

qlib::LString MapSurfRenderer::getTgtObjName() const
{
  if (m_nTgtMolID==qlib::invalid_uid)
    return LString();
  qsys::ObjectPtr pObj = SceneManager::getObjectS(m_nTgtMolID);
  if (pObj.isnull())
    return LString();
  return pObj->getName();
}

void MapSurfRenderer::propChanged(qlib::LPropEvent &ev)
{
  LString name = ev.getName();
  LString pname = ev.getParentName();

  if (name.equals("coloring")||
      pname.equals("coloring")||
      pname.startsWith("coloring.")) {
    invalidateDisplayCache();
  }
  else if (name.equals("target")||
           name.equals("sel")) {
    invalidateDisplayCache();
  }

  super_t::propChanged(ev);
}

void MapSurfRenderer::objectChanged(qsys::ObjectEvent &ev)
{
  // Atom positions/topology of the MOLFANC target mol changed --> the
  // cached nearest-atom map is stale (the isosurface geometry itself does
  // not depend on the mol, so only the map is dropped here; the display
  // cache invalidation is handled by the base class as before).
  if (ev.getType()==qsys::ObjectEvent::OBE_CHANGED &&
      ev.getTarget()==m_nTgtMolID &&
      (ev.getDescr().equals("atomsMoved") ||
       ev.getDescr().equals("topologyChanged"))) {
    invalidateAtomPosMap();
    m_bAidValid = false;
  }

  // The client map object's data or xform changed --> the mesh cache is
  // stale (the base class handles the display-cache invalidation).
  if (ev.getTarget()==getClientObjID()) {
    if (ev.getType()==qsys::ObjectEvent::OBE_CHANGED) {
      invalidateMeshCache();
    }
    else if (ev.getType()==qsys::ObjectEvent::OBE_PROPCHG) {
      qlib::LPropEvent *pPE = ev.getPropEvent();
      if (pPE!=NULL && pPE->getName().equals("xformMat"))
        invalidateMeshCache();
    }
  }

  if (getColorMode()==MapRenderer::MAPREND_MOLFANC &&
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

void MapSurfRenderer::sceneChanged(qsys::SceneEvent &ev)
{
  if (ev.getType()==qsys::SceneEvent::SCE_SCENE_ONLOADED) {
    // resolve target mol name, if required
    if (!m_sTgtMolName.isEmpty())
      resolveMolIDImpl(m_sTgtMolName);
  }
  else if (ev.getType()==qsys::SceneEvent::SCE_OBJ_ADDED &&
           ev.getTarget()==getClientObjID()) {
    // resolve target mol name, if required
    if (!m_sTgtMolName.isEmpty())
      resolveMolIDImpl(m_sTgtMolName);
  }
  else if (ev.getType()==qsys::SceneEvent::SCE_REND_ADDED &&
           ev.getTarget()==getUID()) {
    // resolve target mol name, if required
    if (!m_sTgtMolName.isEmpty())
      resolveMolIDImpl(m_sTgtMolName);
  }

  super_t::sceneChanged(ev);
}

