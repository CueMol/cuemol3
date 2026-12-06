// -*-Mode: C++;-*-
//
// Generate/Render the map contour mesh of ScalarObject
//

#include <common.h>

#include "MapMeshRenderer.hpp"
#include "DensityMap.hpp"
#include "MapLod.hpp"

#include <algorithm>
#include <vector>
#include <gfx/DisplayContext.hpp>

#include <qsys/ScrEventManager.hpp>
#include <qsys/ViewEvent.hpp>
#include <qsys/View.hpp>

#define SCALE 0x1000

using namespace xtal;
using qlib::Matrix4D;
using qlib::Matrix3D;
using qsys::ScrEventManager;

// default constructor
MapMeshRenderer::MapMeshRenderer()
     : super_t()
{
  m_pXCrsLst = NULL;
  m_pYCrsLst = NULL;
  m_pZCrsLst = NULL;

  m_nBufSize = 100;
  m_lw = 1.0;
  m_bPBC = false;
  m_bAutoUpdate = true;
  m_bDragUpdate = false;
  // contour lines are drawn per cell: a smaller budget than the isosurface
  m_nLodBudget = 2;
  m_nStep = 1;
  m_nActCol = m_nActRow = m_nActSec = 0;
  m_nStCol = m_nStRow = m_nStSec = 0;
  m_dDustSize = 0.0;
  m_nDustMetric = DUST_SIZE;
  m_bSegCacheValid = false;
  m_nDustSegs = 0;

  //resetAllProps();

  // default work area size 100x100x100
  setCrossArraySize(m_nBufSize,m_nBufSize,m_nBufSize);

}

// destructor
MapMeshRenderer::~MapMeshRenderer()
{
  if (m_pXCrsLst!=NULL)
    delete m_pXCrsLst;

  if (m_pYCrsLst!=NULL)
    delete m_pYCrsLst;

  if (m_pZCrsLst!=NULL)
    delete m_pZCrsLst;

  //if (m_pdl!=NULL)
  //delete m_pdl;

  // for safety, remove from event manager is needed here...
  ScrEventManager *pSEM = ScrEventManager::getInstance();
  pSEM->removeViewListener(this);
}

/////////////////////////////////

const char *MapMeshRenderer::getTypeName() const
{
  return "contour";
}

/////////////////////////////////

void MapMeshRenderer::setBufSize(int nsize)
{
  if (nsize<=10)
    nsize = 10;
  m_nBufSize = nsize;
  setCrossArraySize(m_nBufSize,m_nBufSize,m_nBufSize);
/*
  if (getClientObj().isnull())
    return; // not initialized (-> don't get maxext/change the extent)
  
  double dmax = getMaxExtent();
  double dext = getExtent();
  if (dmax<dext) {
    setExtent(dmax);
  }
 */
}

bool MapMeshRenderer::setCrossArraySize(int ncol, int nrow, int nsec)
{
  if (m_pXCrsLst!=NULL)
    delete m_pXCrsLst;

  if (m_pYCrsLst!=NULL)
    delete m_pYCrsLst;

  if (m_pZCrsLst!=NULL)
    delete m_pZCrsLst;

  m_nColCrs = ncol; m_nRowCrs = nrow; m_nSecCrs = nsec;

  m_pXCrsLst = new qlib::ByteMap(ncol, nrow, nsec);
  m_pYCrsLst = new qlib::ByteMap(ncol, nrow, nsec);
  m_pZCrsLst = new qlib::ByteMap(ncol, nrow, nsec);

  if (m_pXCrsLst==NULL||
      m_pYCrsLst==NULL||
      m_pZCrsLst==NULL)
    return false;

  return true;
}

unsigned char MapMeshRenderer::getContSec(unsigned int s0,
                                          unsigned int s1,
                                          unsigned int lv)
{
  double crs;
  bool flag = false;
  if ( s0!=s1 ) {
    if (s0<lv && lv<s1) { // s0 < lv < s1
      crs = double(lv-s0)/double(s1-s0);
      flag = true;
    }
    else if (s1<lv && lv<s0) { // s1 < lv < s0
      crs = double(s0-lv)/double(s0-s1);
      flag = true;
    }
    else if((lv==s0 || lv==s1) &&
            (lv>=s0 && lv>=s1)) {
      if (lv==s0)
        crs = m_delta/double(s0-s1);
      else
        crs = double(lv-s0)/(double(s1-s0)+m_delta);
      flag = true;
    }
  }

  if (flag==false)
    return 0;

  //MB_DPRINT("(%d %d)/%d contour sec %f\n",s0, s1, lv, crs);
  crs *= 254.0f;
  if (crs<=0)
    return 1;
  else if (crs>=254)
    return 255;

  unsigned char bcrs = (unsigned char)crs;
  bcrs++;
  return bcrs;
}

bool MapMeshRenderer::generate(ScalarObject *pMap, DensityMap *pXtal)
{
  Vector4D cent = getCenter();
  const double extent = getExtent();

  if (pMap==NULL)
    return false;

  // check and setup mol boundary data
  setupMolBndry();

  // calculate the contour level
  const double level = resolveLevel(pMap);
  double lvtmp = floor( (level-pMap->getLevelBase()) / pMap->getLevelStep() * SCALE );
  unsigned int lv = (unsigned int)lvtmp;
  if (lvtmp<0) lv = 0;
  if (lvtmp>0xFF*SCALE) lv = 0xFF*SCALE;
  
  m_delta = pMap->getRmsdDensity()*0.01;

  // Full region mode: the whole block at the budget-derived stride
  if (getEffectiveRegionMode()==REGION_FULL)
    return generateFull(pMap, pXtal, lv);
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

  m_nMapColNo = pMap->getColNo();
  m_nMapRowNo = pMap->getRowNo();
  m_nMapSecNo = pMap->getSecNo();

  Vector4D vwi;
  vwi.x() = vmax.x() - vmin.x();
  vwi.y() = vmax.y() - vmin.y();
  vwi.z() = vmax.z() - vmin.z();
  if (vwi.x() >= m_nColCrs) {
    int dif = int(vwi.x() - m_nColCrs);
    if (dif%2==0)
      dif /= 2;
    else
      dif = dif/2+1;
    vmin.x() += dif;
    vmax.x() -= dif;
  }

  if (vwi.y() >= m_nRowCrs) {
    int dif = int(vwi.y() - m_nRowCrs);
    if (dif%2==0)
      dif /= 2;
    else
      dif = dif/2+1;
    vmin.y() += dif;
    vmax.y() -= dif;
  }

  if (vwi.z() >= m_nSecCrs) {
    int dif = int(vwi.z() - m_nSecCrs);
    if (dif%2==0)
      dif /= 2;
    else
      dif = dif/2+1;
    vmin.z() += dif;
    vmax.z() -= dif;
  }

  int ncol = int(vmax.x() - vmin.x());
  int nrow = int(vmax.y() - vmin.y());
  int nsec = int(vmax.z() - vmin.z());

  int stcol = int(vmin.x())-pMap->getStartCol();
  int strow = int(vmin.y())-pMap->getStartRow();
  int stsec = int(vmin.z())-pMap->getStartSec();

  MB_DPRINT("ncol_cross: %d\n", m_nColCrs);
  MB_DPRINT("nrow_cross: %d\n", m_nRowCrs);
  MB_DPRINT("nsec_cross: %d\n", m_nSecCrs);

  MB_DPRINT("ncol: %d\n", ncol);
  MB_DPRINT("nrow: %d\n", nrow);
  MB_DPRINT("nsec: %d\n", nsec);

  // MB_DPRINT("col: %f - %f\n",vmin.x(),vmax.x());
  // MB_DPRINT("row: %f - %f\n",vmin.y(),vmax.y());
  // MB_DPRINT("sec: %f - %f\n",vmin.z(),vmax.z());

  // MB_DPRINT("stcol: %d\n",stcol);
  // MB_DPRINT("strow: %d\n",strow);
  // MB_DPRINT("stsec: %d\n",stsec);

	int i,j,k;
  //
  // generate X(column) direction contour section
  //

  MB_DPRINTLN("Xdir contour gen start");

  unsigned char crs;
  unsigned int s0,s1;
  for (k=0; k<nsec; k++)
    for (j=0; j<nrow; j++)
      for (i=0; i<ncol-1; i++){
        s0 = getMap(pMap, stcol+i,  strow+j,stsec+k)*SCALE;
        s1 = getMap(pMap, stcol+i+1,strow+j,stsec+k)*SCALE;
        crs = getContSec(s0, s1, lv);

        if (crs!=0) {
          if (!inMolBndry(pMap, stcol+i,  strow+j,stsec+k) ||
              !inMolBndry(pMap, stcol+i+1,strow+j,stsec+k))
            crs=0;
        }

        m_pXCrsLst->at(i,j,k) = crs;
      }

  /////////////////////////////////////////////

  MB_DPRINTLN("Ydir contour gen start");

  for (k=0; k<nsec; k++)
    for (i=0; i<ncol; i++)
      for (j=0; j<nrow-1; j++) {
        s0 = getMap(pMap, stcol+i,strow+j,  stsec+k)*SCALE;
        s1 = getMap(pMap, stcol+i,strow+j+1,stsec+k)*SCALE;
        crs = getContSec(s0, s1, lv);

        if (crs!=0) {
          if (!inMolBndry(pMap, stcol+i,strow+j  ,stsec+k) ||
              !inMolBndry(pMap, stcol+i,strow+j+1,stsec+k))
            crs = 0;
        }

        m_pYCrsLst->at(i,j,k) = crs;
      }



  /////////////////////////////////////////////
  
  MB_DPRINTLN("Zdir contour gen start");
  
  for (j=0; j<nrow; j++)
    for (i=0; i<ncol; i++)
      for (k=0; k<nsec-1; k++){
        s0 = getMap(pMap, stcol+i,strow+j,stsec+k)*SCALE;
        s1 = getMap(pMap, stcol+i,strow+j,stsec+k+1)*SCALE;
        crs = getContSec(s0, s1, lv);

        if (crs!=0) {
          if (!inMolBndry(pMap, stcol+i,strow+j,stsec+k) ||
              !inMolBndry(pMap, stcol+i,strow+j,stsec+k+1))
            crs = 0;
        }

        m_pZCrsLst->at(i,j,k) = crs;
      }
  
  m_nActCol = ncol;
  m_nActRow = nrow;
  m_nActSec = nsec;
  
  m_nStCol = int(vmin.x());
  m_nStRow = int(vmin.y());
  m_nStSec = int(vmin.z());

  return true;
}

void MapMeshRenderer::ensureCrossArraySize(int ncol, int nrow, int nsec)
{
  if (m_pXCrsLst!=NULL && m_nColCrs>=ncol && m_nRowCrs>=nrow && m_nSecCrs>=nsec)
    return;
  setCrossArraySize(qlib::max(m_nColCrs, ncol),
                    qlib::max(m_nRowCrs, nrow),
                    qlib::max(m_nSecCrs, nsec));
}

bool MapMeshRenderer::generateFull(ScalarObject *pMap, DensityMap *pXtal, unsigned int lv)
{
  // No periodic wrap in full region mode; the range is the stored block
  // clipped to the padded view box / molecule boundary, sampled every
  // m_nStep nodes (aligned to the block start as the isosurface does), and
  // the crossing buffers grow to the sample count.
  m_bPBC = false;

  m_nMapColNo = pMap->getColNo();
  m_nMapRowNo = pMap->getRowNo();
  m_nMapSecNo = pMap->getSecNo();

  const int st[3] = {pMap->getStartCol(), pMap->getStartRow(), pMap->getStartSec()};
  const int n[3] = {pMap->getColNo(), pMap->getRowNo(), pMap->getSecNo()};
  if (n[0]<=0 || n[1]<=0 || n[2]<=0)
    return false;

  int lo[3], hi[3], s;
  computeFullRegion(pMap, lo, hi, s);

  const LodRange rc = lodAlignRange(lo[0], hi[0], st[0], n[0], s);
  const LodRange rr = lodAlignRange(lo[1], hi[1], st[1], n[1], s);
  const LodRange rs = lodAlignRange(lo[2], hi[2], st[2], n[2], s);

  // sample counts (nodes) per axis
  const int nn[3] = {rc.span/s + 1, rr.span/s + 1, rs.span/s + 1};
  ensureCrossArraySize(nn[0], nn[1], nn[2]);

  // strided samples of the block (map-local start indices)
  ScalarObject::MapBlockSpec sp;
  sp.start[0] = rc.start - st[0];
  sp.start[1] = rr.start - st[1];
  sp.start[2] = rs.start - st[2];
  sp.size[0] = nn[0];
  sp.size[1] = nn[1];
  sp.size[2] = nn[2];
  sp.step = s;
  std::vector<quint8> blk(size_t(nn[0])*size_t(nn[1])*size_t(nn[2]));
  pMap->extractBlockBytes(sp, false, 0, blk.data());

  auto sample = [&](int i, int j, int k) -> unsigned int {
    return blk[size_t(i) + (size_t(j) + size_t(k)*size_t(nn[1]))*size_t(nn[0])];
  };
  auto inside = [&](int i, int j, int k) -> bool {
    return inMolBndry(pMap, sp.start[0]+i*s, sp.start[1]+j*s, sp.start[2]+k*s);
  };

  unsigned char crs;
  unsigned int s0, s1;
  int i, j, k;

  for (k=0; k<nn[2]; k++)
    for (j=0; j<nn[1]; j++)
      for (i=0; i<nn[0]-1; i++) {
        s0 = sample(i, j, k)*SCALE;
        s1 = sample(i+1, j, k)*SCALE;
        crs = getContSec(s0, s1, lv);
        if (crs!=0 && (!inside(i, j, k) || !inside(i+1, j, k)))
          crs = 0;
        m_pXCrsLst->at(i,j,k) = crs;
      }

  for (k=0; k<nn[2]; k++)
    for (i=0; i<nn[0]; i++)
      for (j=0; j<nn[1]-1; j++) {
        s0 = sample(i, j, k)*SCALE;
        s1 = sample(i, j+1, k)*SCALE;
        crs = getContSec(s0, s1, lv);
        if (crs!=0 && (!inside(i, j, k) || !inside(i, j+1, k)))
          crs = 0;
        m_pYCrsLst->at(i,j,k) = crs;
      }

  for (j=0; j<nn[1]; j++)
    for (i=0; i<nn[0]; i++)
      for (k=0; k<nn[2]-1; k++) {
        s0 = sample(i, j, k)*SCALE;
        s1 = sample(i, j, k+1)*SCALE;
        crs = getContSec(s0, s1, lv);
        if (crs!=0 && (!inside(i, j, k) || !inside(i, j, k+1)))
          crs = 0;
        m_pZCrsLst->at(i,j,k) = crs;
      }

  m_nActCol = nn[0];
  m_nActRow = nn[1];
  m_nActSec = nn[2];
  m_nStCol = rc.start;
  m_nStRow = rr.start;
  m_nStSec = rs.start;
  m_nStep = s;

  const int clo[3] = {rc.start, rr.start, rs.start};
  const int chi[3] = {rc.start + rc.span, rr.start + rr.span, rs.start + rs.span};
  setCurRegion(clo, chi, s);

  MB_DPRINTLN("MapMesh> full region [%d,%d]x[%d,%d]x[%d,%d], %dx%dx%d samples, step %d",
              clo[0], chi[0], clo[1], chi[1], clo[2], chi[2], nn[0], nn[1], nn[2], s);
  return true;
}

void MapMeshRenderer::drawline(DisplayContext *pdl,
                               float x1, float y1, float z1,
                               float x2, float y2, float z2)
{
  if (getColorMode()==MapRenderer::MAPREND_MULTIGRAD) {
    // TO DO: impl
    pdl->vertex(x1, y1, z1);
    pdl->vertex(x2, y2, z2);
  }
  else {
    pdl->vertex(x1, y1, z1);
    pdl->vertex(x2, y2, z2);
  }
}

void MapMeshRenderer::preRender(DisplayContext *pdc)
{
  pdc->color(getColor());
  pdc->setLineWidth(m_lw);
  pdc->setLighting(false);
}

template <typename Sink>
void MapMeshRenderer::forEachSegment(Sink &&sink) const
{
  const int ncol = m_nActCol;
  const int nrow = m_nActRow;
  const int nsec = m_nActSec;

  // the crossing on the grid edge of axis ax that starts at node (i,j,k)
  struct EdgeRef { int ax, i, j, k; };

  const qlib::ByteMap *crsmap[3] = {m_pXCrsLst, m_pYCrsLst, m_pZCrsLst};

  // segments of a cell face by the mask of its crossed edges (bit n: edge
  // n, in the order around the face): -1 terminated end-point pairs
  static const int segtab[16][4] = {
    {-1, -1, -1, -1}, {-1, -1, -1, -1}, {-1, -1, -1, -1},
    {0, 1, -1, -1},  // 0 and 1
    {-1, -1, -1, -1},
    {0, 2, -1, -1},  // 0 and 2
    {1, 2, -1, -1},  // 1 and 2
    {-1, -1, -1, -1}, {-1, -1, -1, -1},
    {0, 3, -1, -1},  // 3 and 0
    {3, 1, -1, -1},  // 1 and 3
    {-1, -1, -1, -1},
    {2, 3, -1, -1},  // 2 and 3
    {-1, -1, -1, -1}, {-1, -1, -1, -1},
    {0, 1, 2, 3},    // saddle point
  };

  auto face = [&](const EdgeRef e[4]) {
    unsigned char s[4];
    int mask = 0;
    for (int n=0; n<4; ++n) {
      s[n] = crsmap[e[n].ax]->at(e[n].i, e[n].j, e[n].k);
      if (s[n]!=0)
        mask |= 1<<n;
    }
    const int *seg = segtab[mask];
    for (int m=0; m<4 && seg[m]>=0; m+=2) {
      float p[2][3];
      qlib::quint64 key[2];
      for (int n=0; n<2; ++n) {
        const EdgeRef &r = e[seg[m+n]];
        p[n][0] = float(r.i);
        p[n][1] = float(r.j);
        p[n][2] = float(r.k);
        p[n][r.ax] += float(s[seg[m+n]]-1)/254.0f;
        key[n] = dust::packKey(r.i, r.j, r.k, r.ax);
      }
      sink(p[0], p[1], key[0], key[1]);
    }
  };

  // X-Y plane contour lines
  for (int k=0; k<nsec-1; k++)
    for (int j=0; j<nrow-1; j++)
      for (int i=0; i<ncol-1; i++) {
        const EdgeRef e[4] = {{0,i,j,k}, {1,i+1,j,k}, {0,i,j+1,k}, {1,i,j,k}};
        face(e);
      }

  // Y-Z plane contour lines (X is the slow axis)
  for (int i=0; i<ncol-1; i++)
    for (int k=0; k<nsec-1; k++)
      for (int j=0; j<nrow-1; j++) {
        const EdgeRef e[4] = {{1,i,j,k}, {2,i,j+1,k}, {1,i,j,k+1}, {2,i,j,k}};
        face(e);
      }

  // Z-X plane contour lines (Y is the slow axis)
  for (int j=0; j<nrow-1; j++)
    for (int i=0; i<ncol-1; i++)
      for (int k=0; k<nsec-1; k++) {
        const EdgeRef e[4] = {{2,i,j,k}, {0,i,j,k+1}, {2,i+1,j,k}, {0,i,j,k}};
        face(e);
      }
}

Matrix4D MapMeshRenderer::calcXformMat(ScalarObject *pMap) const
{
  DensityMap *pXtal = dynamic_cast<DensityMap *>(pMap);

  Matrix4D xf = pMap->getXformMatrix();

  // map origin (MRC ORIGIN for DensityMap; zero for crystallographic maps)
  const Vector4D vorig = pMap->getOrigin();
  if (pXtal==NULL || !vorig.isZero3D())
    xf.matprod( Matrix4D::makeTransMat(vorig) );

  // frac-->orth matrix
  if (pXtal!=NULL) {
    Matrix3D orthmat = pXtal->getXtalInfo().getOrthMat();
    xf.matprod( Matrix4D(orthmat) );
  }

  Vector4D vtmp;
  if (pXtal!=NULL)
    vtmp = Vector4D(1.0/double(pXtal->getColInterval()),
                    1.0/double(pXtal->getRowInterval()),
                    1.0/double(pXtal->getSecInterval()));
  else
    vtmp = Vector4D(pMap->getColGridSize(),
                    pMap->getRowGridSize(),
                    pMap->getSecGridSize());
  xf.matprod( Matrix4D::makeScaleMat(vtmp) );

  xf.matprod( Matrix4D::makeTransMat(Vector4D(m_nStCol, m_nStRow, m_nStSec)) );

  // strided samples: one buffer cell spans m_nStep grid nodes
  if (m_nStep>1)
    xf.matprod( Matrix4D::makeScaleMat(Vector4D(m_nStep, m_nStep, m_nStep)) );

  return xf;
}

// generate display list
void MapMeshRenderer::render(DisplayContext *pdl)
{
  if (m_pXCrsLst==NULL ||
      m_pYCrsLst==NULL ||
      m_pZCrsLst==NULL)
    return;

  ScalarObject *pMap = getScalarObj();
  DensityMap *pXtal = dynamic_cast<DensityMap *>(pMap);

  // A valid segment cache means that only the dust cut has moved since the
  // last build: the crossings (and the range they cover) are still current.
  const bool bDust = isDustActive();
  if (!(bDust && m_bSegCacheValid)) {
    if (!generate(pMap, pXtal))
      return;
    if (bDust)
      buildSegCache(pMap);
  }

  pdl->pushMatrix();
  pdl->multMatrix(calcXformMat(pMap));

  pdl->startLines();
  if (bDust) {
    // the displayed prefix only (the rest are hidden dust pieces)
    const float *p = m_segCache.data();
    for (size_t i=0; i<m_nDustSegs; ++i, p+=6)
      drawline(pdl, p[0], p[1], p[2], p[3], p[4], p[5]);
  }
  else {
    forEachSegment([&](const float *p0, const float *p1, qlib::quint64, qlib::quint64) {
      drawline(pdl, p0[0], p0[1], p0[2], p1[0], p1[1], p1[2]);
    });
  }
  pdl->end();

  pdl->popMatrix();
}

void MapMeshRenderer::buildSegCache(ScalarObject *pMap)
{
  std::vector<float> pos;
  std::vector<qlib::quint64> keys;
  forEachSegment([&](const float *p0, const float *p1, qlib::quint64 k0, qlib::quint64 k1) {
    pos.insert(pos.end(), p0, p0+3);
    pos.insert(pos.end(), p1, p1+3);
    keys.push_back(k0);
    keys.push_back(k1);
  });

  // Label the connected pieces, and lay the cache out piece by piece,
  // largest first: the displayed part is then a prefix. Both metrics order
  // the pieces by size, so a metric change moves the cut only, too.
  std::vector<int> segComp;
  std::vector<dust::Comp> comps;
  dust::labelLineComponents(keys, pos, calcXformMat(pMap), segComp, comps);

  std::vector<int> order;
  dust::sortComps(comps, m_nDustMetric, order);

  std::vector<size_t> start(comps.size());
  m_dustComps.resize(comps.size());
  size_t off = 0;
  for (size_t r=0; r<order.size(); ++r) {
    m_dustComps[r] = comps[order[r]];
    start[order[r]] = off;
    off += comps[order[r]].nverts/2;
  }

  m_segCache.resize(pos.size());
  for (size_t i=0; i<segComp.size(); ++i) {
    const size_t dst = start[segComp[i]]++;
    std::copy(pos.begin()+i*6, pos.begin()+i*6+6, m_segCache.begin()+dst*6);
  }

  m_bSegCacheValid = true;
  applyDustCut();
}

void MapMeshRenderer::applyDustCut()
{
  std::vector<int> order(m_dustComps.size());
  for (size_t i=0; i<order.size(); ++i)
    order[i] = int(i);
  const int k = dust::keepCount(m_dustComps, order, m_nDustMetric, m_dDustSize);

  m_nDustSegs = 0;
  for (int i=0; i<k; ++i)
    m_nDustSegs += m_dustComps[i].nverts/2;
}

void MapMeshRenderer::invalidateDisplayCache()
{
  m_bSegCacheValid = false;
  std::vector<float>().swap(m_segCache);
  std::vector<dust::Comp>().swap(m_dustComps);
  m_nDustSegs = 0;
  super_t::invalidateDisplayCache();
}

void MapMeshRenderer::dustChanged()
{
  if (m_bSegCacheValid && isDustActive()) {
    // the pieces of the current mesh are known: only move the cut and
    // redraw from the cache
    applyDustCut();
    super_t::invalidateDisplayCache();
  }
  else {
    invalidateDisplayCache();
  }
}

void MapMeshRenderer::setDustSize(double d)
{
  if (d == m_dDustSize)
    return;
  m_dDustSize = d;
  dustChanged();
}

void MapMeshRenderer::setDustMetric(int n)
{
  if (n == m_nDustMetric)
    return;
  m_nDustMetric = n;
  // no effect on the mesh while dust is off
  if (isDustActive())
    dustChanged();
}

double MapMeshRenderer::getMaxExtent() const
{
  ScalarObject *pMap = qlib::ensureNotNull( getScalarObj() );

  const double xmax = m_nColCrs * pMap->getColGridSize() / 2.0;
  const double ymax = m_nRowCrs * pMap->getRowGridSize() / 2.0;
  const double zmax = m_nSecCrs * pMap->getSecGridSize() / 2.0;

  return qlib::min(xmax, qlib::min(ymax, zmax));
}

void MapMeshRenderer::setSceneID(qlib::uid_t nid)
{
  super_t::setSceneID(nid);
  if (nid!=qlib::invalid_uid) {
    ScrEventManager *pSEM = ScrEventManager::getInstance();
    pSEM->addViewListener(nid, this);
  }
}

qlib::uid_t MapMeshRenderer::detachObj()
{
  ScrEventManager *pSEM = ScrEventManager::getInstance();
  pSEM->removeViewListener(this);

  return super_t::detachObj();
}  

void MapMeshRenderer::viewChanged(qsys::ViewEvent &ev)
{
  const int nType = ev.getType();

  if (getEffectiveRegionMode()==REGION_FULL) {
    // Full region mode: the center follows the view without regenerating
    // and the visible box drives the debounced region refinement
    handleFullModeViewEvent(ev, m_bAutoUpdate, m_bDragUpdate);
    return;
  }

  // Box region mode: the historical center following
  if (nType!=qsys::ViewEvent::VWE_PROPCHG &&
      nType!=qsys::ViewEvent::VWE_PROPCHG_DRG)
    return;

  if (!m_bAutoUpdate && !m_bDragUpdate)
    return;

  if (!ev.getDescr().equals("center"))
    return;

  qsys::View *pView = ev.getTargetPtr();
  if (pView==NULL)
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

///////////////////////////////////////////////////
// Mol boundary mode routines

