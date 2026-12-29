// -*-Mode: C++;-*-
//
// Density object class
//
// $Id: DensityMap.cpp,v 1.4 2010/09/11 17:54:46 rishitani Exp $

#include <common.h>
#include "DensityMap.hpp"
#include "QdfDenMapWriter.hpp"
#include "MapFilter.hpp"

#include <qlib/Box3D.hpp>
#include <qlib/parallel.hpp>
#include <qsys/View.hpp>
#include <algorithm>
#include <cmath>

using namespace xtal;
using symm::CrystalInfo;

// default constructor
DensityMap::DensityMap()
{
  m_nColInt = m_nRowInt = m_nSecInt = 0;
  m_nCols = m_nRows = m_nSecs = 0;
  m_nStartCol = m_nStartRow = m_nStartSec = 0;

  m_dMinMap = m_dMaxMap = m_dMeanMap = m_dRmsdMap = 0.0;
  m_dLevelBase = m_dLevelStep = 0.0;

  m_nMapType = MAPTYPE_AUTO;
  m_nDetectedType = MAPTYPE_XTAL;

  m_dFilterBfac = m_dFilterDmin = 0.0;
  m_dAppliedBfac = m_dAppliedDmin = 0.0;
  m_bFilterDefer = false;
  m_dDataRes = 0.0;
  m_pFilter = NULL;

//  m_bUseMolBndry = false;
}

LString DensityMap::getMapTypeResolvedStr() const
{
  return (getEffectiveMapType() == MAPTYPE_EM) ? LString("em") : LString("xtal");
}

DensityMap::~DensityMap()
{
  delete m_pFilter;
}

///////////////////////////////////////////////
// setup density map

// construct by float array
void DensityMap::setMapFloatArray(const float *array,
				  int ncol, int nrow, int nsect,
                                  int axcol, int axrow, int axsect,
                                  bool bKeepFloat /*= false*/)
{
  if (bKeepFloat) {
    // Float source: the rotated samples are kept, and the statistics and
    // the 8-bit samples are derived from them (endFloatMap).
    int nc = ncol, nr = nrow, ns = nsect;
    rotate(nc, nr, ns, axcol, axrow, axsect);
    beginFloatMap(nc, nr, ns);
    for (int k=0; k<nsect; k++)
      for (int j=0; j<nrow; j++)
        for (int i=0; i<ncol; i++) {
          int ii=i, jj=j, kk=k;
          rotate(ii, jj, kk, axcol, axrow, axsect);
          m_fmap.at(ii, jj, kk) = array[size_t(i) + (size_t(j) + size_t(k)*nrow)*ncol];
        }
    endFloatMap();
    return;
  }

  m_fmap.clear();
  const size_t ntotal = size_t(ncol)*size_t(nrow)*size_t(nsect);
  m_nCols = ncol;
  m_nRows = nrow;
  m_nSecs = nsect;

  // calculate a statistics of the map
  double
    rhomax=MAP_FLOAT_MIN, rhomin=MAP_FLOAT_MAX,
    rhomean=0.0, sqmean=0.0,
    rhodev=0.0;

  for (size_t i=0; i<ntotal; i++) {
    double rho = (double)array[i];
    rhomean += rho/float(ntotal);
    sqmean += rho*rho/float(ntotal);
    if (rho>rhomax)
      rhomax = rho;
    if (rho<rhomin)
      rhomin = rho;
  }

  rhodev = sqrt(sqmean-rhomean*rhomean);

  LOG_DPRINT("DensityMap.load> calculated stats:\n");
  LOG_DPRINT("  map minimum density  : %f\n", rhomin);
  LOG_DPRINT("  map maximum density  : %f\n", rhomax);
  LOG_DPRINT("  map mean density     : %f\n", rhomean);
  LOG_DPRINT("  map density r.m.s.d. : %f\n", rhodev);

  // map truncation
  MapQuant q;
  q.step = (double)(rhomax - rhomin)/256.0;
  if (!(q.step > 0.0))
    q.step = 1.0;  // uniform map: (rho-base)/step must stay finite
  q.base = rhomin;

  MB_DPRINT("truncating to 8bit map base: %f, step: %f\n", q.base, q.step);

  rotate(m_nCols,m_nRows,m_nSecs,axcol,axrow,axsect);
  beginByteMap(m_nCols, m_nRows, m_nSecs, q);

  for (int k=0; k<nsect; k++)
    for (int j=0; j<nrow; j++)
      for (int i=0; i<ncol; i++) {
	double rho = (double)array[size_t(i) + (size_t(j) + size_t(k)*nrow)*ncol];
	rho = (rho-m_dLevelBase)/m_dLevelStep;
	if (rho<0) rho = 0.0;
	if (rho>255) rho = 255.0;
	int ii=i,jj=j,kk=k;
	rotate(ii,jj,kk,axcol,axrow,axsect);
        m_map.at(ii,jj,kk) = (quint8)rho;
      }

  endByteMap(rhomin, rhomax, rhomean, rhodev);

  MB_DPRINTLN("OK.");
}

/** construct by uchar array
    array must be sorted by the Fast-Medium-Slow order
 */
void DensityMap::setMapByteArray(const unsigned char*array,
                                 int ncol, int nrow, int nsect,
                                 double rhomin, double rhomax, double mean, double sigma)
{
  MB_DPRINTLN("load density map ...");
  MB_DPRINTLN("   minimum: %f", rhomin);
  MB_DPRINTLN("   maximum: %f", rhomax);
  MB_DPRINTLN("   mean   : %f", mean);
  MB_DPRINTLN("   r.m.s.d: %f", sigma);

  // calc map trunc params
  MapQuant q;
  q.step = (double)(rhomax - rhomin)/256.0;
  if (!(q.step > 0.0))
    q.step = 1.0;  // uniform map: (rho-base)/step must stay finite
  q.base = rhomin;

  beginByteMap(ncol, nrow, nsect, q);
  const size_t nslice = m_map.sliceSize();
  for (int k=0; k<nsect; ++k)
    std::copy(array + size_t(k)*nslice, array + size_t(k+1)*nslice, m_map.slice(k));

  endByteMap(rhomin, rhomax, mean, sigma);
}

void DensityMap::beginByteMap(int ncol, int nrow, int nsec, const MapQuant &q)
{
  m_nCols = ncol;
  m_nRows = nrow;
  m_nSecs = nsec;
  m_dLevelBase = q.base;
  m_dLevelStep = q.step;
  m_byteHist.clear();
  invalidateHistogram();
  // a rebuild of the same block (filter change) keeps the storage
  if (m_map.cols()!=ncol || m_map.rows()!=nrow || m_map.secs()!=nsec)
    m_map.resize(ncol, nrow, nsec);
}

void DensityMap::endByteMap(double rhomin, double rhomax, double mean, double rmsd)
{
  m_dMinMap = rhomin;
  m_dMaxMap = rhomax;
  m_dMeanMap = mean;
  m_dRmsdMap = rmsd;
  m_byteHist.clear();
  invalidateHistogram();
}

void DensityMap::ensureByteHistogram() const
{
  if (!m_byteHist.empty())
    return;

  // Per-chunk partial histograms in parallel, then merged (the samples
  // are only read, and the partials are disjoint).
  const int nchunk = m_map.chunkCount();
  std::vector< std::vector<qint64> > parts(nchunk, std::vector<qint64>(256, 0));
  qlib::parallel_for(0, (size_t) nchunk, [&](size_t c) {
    const quint8 *p = m_map.chunkData((int) c);
    const size_t n = size_t(m_map.chunkSecs((int) c)) * m_map.sliceSize();
    std::vector<qint64> &h = parts[c];
    for (size_t i=0; i<n; ++i)
      h[p[i]]++;
  });

  m_byteHist.assign(256, 0);
  for (int c=0; c<nchunk; ++c)
    for (int b=0; b<256; ++b)
      m_byteHist[b] += parts[c][b];
}

bool DensityMap::getBaseHistogram(std::vector<qint64> &hist, double &hmin,
                                  double &binsz) const
{
  if (m_map.empty() || m_dLevelStep<=0.0)
    return false;
  ensureByteHistogram();
  hist = m_byteHist;
  hmin = m_dLevelBase;
  binsz = m_dLevelStep;
  return true;
}

namespace {
  inline int wrapIdx(int x, int n)
  {
    const int r = x % n;
    return (r < 0) ? r + n : r;
  }

  /// Shared body of the byte / float block extraction: one output section
  /// per task, rows copied with the map's row pointers; Conv maps a stored
  /// byte to the output value.
  template <class T, class Conv>
  void extractBlockImpl(const qlib::ChunkedArray3D<quint8> &map,
                        const qsys::ScalarObject::MapBlockSpec &spec, bool pbc,
                        T fill, T *out, Conv conv)
  {
    const int nc = map.cols(), nr = map.rows(), ns = map.secs();
    const int s = (spec.step < 1) ? 1 : spec.step;
    const size_t nrowOut = size_t(spec.size[0]);
    const size_t nsliceOut = nrowOut * size_t(spec.size[1]);
    const bool bEmpty = (nc <= 0 || nr <= 0 || ns <= 0);

    qlib::parallel_for(0, (size_t) spec.size[2], [&](size_t ko) {
      T *plane = out + ko * nsliceOut;
      const int k = spec.start[2] + int(ko) * s;
      if (bEmpty || (!pbc && (k < 0 || k >= ns))) {
        std::fill(plane, plane + nsliceOut, fill);
        return;
      }
      const int kk = pbc ? wrapIdx(k, ns) : k;
      for (int jo = 0; jo < spec.size[1]; ++jo) {
        T *o = plane + size_t(jo) * nrowOut;
        const int j = spec.start[1] + jo * s;
        if (!pbc && (j < 0 || j >= nr)) {
          std::fill(o, o + nrowOut, fill);
          continue;
        }
        const quint8 *row = map.row(pbc ? wrapIdx(j, nr) : j, kk);
        const int i0 = spec.start[0];
        const int i1 = i0 + (spec.size[0] - 1) * s;
        if (!pbc && i0 >= 0 && i1 < nc) {
          // whole row inside: no per-sample test
          for (int io = 0; io < spec.size[0]; ++io)
            o[io] = conv(row[i0 + io * s]);
        }
        else {
          for (int io = 0; io < spec.size[0]; ++io) {
            const int i = i0 + io * s;
            if (pbc)
              o[io] = conv(row[wrapIdx(i, nc)]);
            else
              o[io] = (i < 0 || i >= nc) ? fill : conv(row[i]);
          }
        }
      }
    });
  }
}

void DensityMap::extractBlock(const MapBlockSpec &spec, bool pbc, float fill,
                              float *out) const
{
  // the same value lattice atFloat() returns (double math, then float)
  float lut[256];
  for (int b = 0; b < 256; ++b)
    lut[b] = float(double(b) * m_dLevelStep + m_dLevelBase);
  extractBlockImpl<float>(m_map, spec, pbc, fill, out,
                          [&](quint8 b) { return lut[b]; });
}

void DensityMap::extractBlockBytes(const MapBlockSpec &spec, bool pbc,
                                   unsigned char fill, unsigned char *out) const
{
  extractBlockImpl<unsigned char>(m_map, spec, pbc, fill, out,
                                  [](quint8 b) { return b; });
}

double DensityMap::getLevelAtTopFraction(double frac) const
{
  if (m_map.empty())
    return 0.0;
  ensureByteHistogram();

  const qint64 ntotal = (qint64) m_map.size();
  if (frac<=0.0)
    return m_dMaxMap;
  if (frac>=1.0)
    return m_dMinMap;
  // the epsilon keeps a fraction produced by getTopFractionAtLevel()
  // (count/ntotal) from rounding up to one sample more
  const qint64 target = (qint64) ceil(double(ntotal) * frac - 1e-6);

  // walk down from the top bin until the cumulative count reaches the
  // requested fraction of the samples
  qint64 acc = 0;
  for (int b=255; b>=0; --b) {
    acc += m_byteHist[b];
    if (acc>=target)
      return double(b)*m_dLevelStep + m_dLevelBase;
  }
  return m_dMinMap;
}

double DensityMap::getTopFractionAtLevel(double level) const
{
  if (m_map.empty())
    return 0.0;
  ensureByteHistogram();

  const qint64 ntotal = (qint64) m_map.size();
  if (ntotal<=0)
    return 0.0;
  if (!(m_dLevelStep>0.0))
    return (level<=m_dLevelBase) ? 1.0 : 0.0;

  // snap down to the bin; the epsilon keeps a level produced by
  // getLevelAtTopFraction() (b*step+base) in bin b despite rounding
  const double lvtmp = floor((level - m_dLevelBase) / m_dLevelStep + 1e-6);
  if (lvtmp>255.0)
    return 0.0;
  const int b0 = (lvtmp<0.0) ? 0 : int(lvtmp);

  qint64 acc = 0;
  for (int b=255; b>=b0; --b)
    acc += m_byteHist[b];
  return double(acc) / double(ntotal);
}

double DensityMap::getVoxelVolume() const
{
  const double nint = double(m_nColInt) * double(m_nRowInt) * double(m_nSecInt);
  if (!(nint>0.0))
    return 0.0;
  return m_xtalInfo.getVolume() / nint;
}

double DensityMap::getLevelForEnclosedVolume(double volume) const
{
  const double total = getVoxelVolume() * double(m_map.size());
  if (!(total>0.0))
    return m_dMaxMap;
  return getLevelAtTopFraction(volume / total);
}

double DensityMap::getEnclosedVolumeAtLevel(double level) const
{
  return getTopFractionAtLevel(level) * getVoxelVolume() * double(m_map.size());
}


// setup column, row, section params
void DensityMap::setMapParams(int stacol, int starow, int stasect,
			      int intcol, int introw, int intsect)
{
  m_nStartCol = stacol;
  m_nStartRow = starow;
  m_nStartSec = stasect;

  m_nColInt = intcol;
  m_nRowInt = introw;
  m_nSecInt = intsect;
}

// setup crystal system's parameters
void DensityMap::setXtalParams(double a, double b, double c,
                               double alpha, double beta, double gamma, int nsg /* = 1 (P1) */)
{
  m_xtalInfo.setCellDimension(a,b,c,alpha,beta,gamma);
  m_xtalInfo.setSG(nsg);

  CrystalInfo *pci = new CrystalInfo(a,b,c,alpha,beta,gamma,nsg);
  this->setExtData(qsys::ObjExtDataPtr(pci));
}

Vector4D DensityMap::getCenter() const
{
/*
  Vector4D fcen;
  fcen.x() = (double(m_nStartCol)+double(m_nCols)/2.0)/double(m_nColInt);
  fcen.y() = (double(m_nStartRow)+double(m_nRows)/2.0)/double(m_nRowInt);
  fcen.z() = (double(m_nStartSec)+double(m_nSecs)/2.0)/double(m_nSecInt);
  
  m_xtalInfo.fracToOrth(fcen);
  return fcen;
*/
  // Block center in map-local grid index (convToOrth adds the start
  // indices), so the start must not be halved along with the size.
  Vector4D tv(double(m_nCols)/2.0,
              double(m_nRows)/2.0,
              double(m_nSecs)/2.0);
  tv = convToOrth(tv);
  return tv;
}

/*
void DensityMap::dump()
{
  LOG_DPRINT("DensityMap dump...\n");
  LOG_DPRINT("  map size  : (%d,%d,%d)\n", 
             m_pByteMap->shape()[0],
             m_pByteMap->shape()[1],
             m_pByteMap->shape()[2]);
             //m_pByteMap->getColumns(),
             //m_pByteMap->getRows(),
             //m_pByteMap->getSections());
  LOG_DPRINT("  map start : (%d,%d,%d)\n",
            m_nStartCol, m_nStartRow, m_nStartSec);
  LOG_DPRINT("  map intrv : (%d,%d,%d)\n",
             m_nColInt, m_nRowInt, m_nSecInt);
  LOG_DPRINT("  unit cell a=%.2fA, b=%.2fA, c=%.2fA,\n",
             m_xtalInfo.a(), m_xtalInfo.b(), m_xtalInfo.c());
  LOG_DPRINT("    alpha=%.2fdeg, beta=%.2fdeg, gamma=%.2fdeg,\n",
             m_xtalInfo.alpha(), m_xtalInfo.beta(), m_xtalInfo.gamma());
  LOG_DPRINT("  map minimum density  : %f\n", m_dMinMap);
  LOG_DPRINT("  map maximum density  : %f\n", m_dMaxMap);
  LOG_DPRINT("  map mean density     : %f\n", m_dMeanMap);
  LOG_DPRINT("  map density r.m.s.d. : %f\n", m_dRmsdMap);
}
*/

double DensityMap::getValueAt(const Vector4D &pos) const
{
  Vector4D tv(pos);

  const Matrix4D &xfm = getXformMatrix();
  if (!xfm.isIdent()) {
    // apply inv of xformMat
    qlib::Matrix3D rmat = xfm.getMatrix3D();
    rmat = rmat.invert();
    Vector4D tr = xfm.getTransPart();
    tv -= tr;
    tv = rmat.mulvec(tv);
  }

  // map origin (MRC ORIGIN; zero for crystallographic maps)
  tv -= m_vOrigin;

  m_xtalInfo.orthToFrac(tv);
  
  tv.x() *= double(getColInterval());
  tv.y() *= double(getRowInterval());
  tv.z() *= double(getSecInterval());

  tv.x() -= double(m_nStartCol);
  tv.y() -= double(m_nStartRow);
  tv.z() -= double(m_nStartSec);

  //if (tv.x()<0.0 || tv.x()>m_pByteMap->getColumns() ||
  //tv.y()<0.0 || tv.y()>m_pByteMap->getRows() ||
  //tv.z()<0.0 || tv.z()>m_pByteMap->getSections())

  const int i = int(tv.x());
  const int j = int(tv.y());
  const int k = int(tv.z());

  if (!isInBoundary(i,j,k)) return 0.0;
  return atFloat( i,j,k );
}

bool DensityMap::isInRange(const Vector4D &pos) const
{
  Vector4D tv(pos);

  const Matrix4D &xfm = getXformMatrix();
  if (!xfm.isIdent()) {
    // apply inv of xformMat
    qlib::Matrix3D rmat = xfm.getMatrix3D();
    rmat = rmat.invert();
    Vector4D tr = xfm.getTransPart();
    tv -= tr;
    tv = rmat.mulvec(tv);
  }

  // map origin (MRC ORIGIN; zero for crystallographic maps)
  tv -= m_vOrigin;

  m_xtalInfo.orthToFrac(tv);
  
  tv.x() *= double(getColInterval());
  tv.y() *= double(getRowInterval());
  tv.z() *= double(getSecInterval());

  tv.x() -= double(m_nStartCol);
  tv.y() -= double(m_nStartRow);
  tv.z() -= double(m_nStartSec);

  //if (tv.x()<0.0 || tv.x()>m_pByteMap->getColumns() ||
  //tv.y()<0.0 || tv.y()>m_pByteMap->getRows() ||
  //tv.z()<0.0 || tv.z()>m_pByteMap->getSections())

  const int i = int(tv.x());
  const int j = int(tv.y());
  const int k = int(tv.z());
  
  return isInBoundary(i,j,k);
}

Vector4D DensityMap::convToOrth(const Vector4D &index) const
{
  Vector4D tv = index;

  tv.x() += double(m_nStartCol);
  tv.y() += double(m_nStartRow);
  tv.z() += double(m_nStartSec);

  // interval == 1/(grid spacing)
  tv.x() /= double(getColInterval());
  tv.y() /= double(getRowInterval());
  tv.z() /= double(getSecInterval());

  // tv is now fractional coord.
  // conv frac-->orth
  m_xtalInfo.fracToOrth(tv);

  // tv is now in orthogonal coord.
  // map origin (MRC ORIGIN; zero for crystallographic maps)
  tv += m_vOrigin;

  const Matrix4D &xfm = getXformMatrix();
  if (!xfm.isIdent()) {
    // Apply xformMat
    tv.w() = 1.0;
    tv = xfm.mulvec(tv);
  }

  return tv;
}

//////////////////////////////////////////////////////////

double DensityMap::getRmsdDensity() const
{
  return m_dRmsdMap;
}

double DensityMap::getLevelBase() const
{
  return m_dLevelBase;
}

double DensityMap::getLevelStep() const
{
  return m_dLevelStep;
}

double DensityMap::getQuantStep() const
{
  // Samples are stored 8-bit quantized: every value atFloat() can
  // return is m_dLevelBase + n * m_dLevelStep, so the level step is
  // also the spacing of the data value lattice.
  return m_dLevelStep;
}

bool DensityMap::isInBoundary(int i, int j, int k) const
{
  if (i<0 || m_map.cols()<=i)
    return false;
  if (j<0 || m_map.rows()<=j)
    return false;
  if (k<0 || m_map.secs()<=k)
    return false;

  return true;
}

unsigned char DensityMap::atByte(int i, int j, int k) const
{
  return m_map.at(i,j,k);
}

double DensityMap::atFloat(int i, int j, int k) const
{
  unsigned char b = atByte(i,j,k);
  return double(b)*m_dLevelStep + m_dLevelBase;
}

/*
unsigned char DensityMap::getAtWithBndry(int nx, int ny, int nz) const
{
  Vector4D tv(nx, ny, nz);

  tv.x() += double(m_nStartCol);
  tv.y() += double(m_nStartRow);
  tv.z() += double(m_nStartSec);

  // interval == 1/(grid spacing)
  tv.x() /= double(getColInterval());
  tv.y() /= double(getRowInterval());
  tv.z() /= double(getSecInterval());

  // tv is now fractional coord.
  // conv frac-->orth
  m_xtalInfo.fracToOrth(tv);

  // tv is now in orthogonal coord.

  //if (!m_boundary.collChk(tv, m_dBndryRng)) {
  //return 0;
  //}

  //return (*m_pByteMap)[nx][ny][nz];
  return m_pByteMap->at(nx,ny,nz);
}
*/

Vector4D DensityMap::getOrigin() const
{
  return m_vOrigin;
}

double DensityMap::getColGridSize() const
{
  return (getXtalInfo().a()) / double(m_nColInt);
}

double DensityMap::getRowGridSize() const
{
  return (getXtalInfo().b()) / double(m_nRowInt);
}

double DensityMap::getSecGridSize() const
{
  return (getXtalInfo().c()) / double(m_nSecInt);
}

//////////

LString DensityMap::getDataChunkReaderName(int nQdfVer) const
{
  return LString("qdfmap");
}

void DensityMap::writeDataChunkTo(qlib::LDom2OutStream &oos) const
{
  QdfDenMapWriter writer;
  writer.setVersion(oos.getQdfVer());
  writer.setEncType(oos.getQdfEncType());

  DensityMap *pthis = const_cast<DensityMap *>(this);
  writer.attach(qsys::ObjectPtr(pthis));
  writer.write(oos);
  writer.detach();
}


#if 0
LString DensityMap::getHistogramJSON(double min, double max, int nbins)
{
  double dbinw = (max-min)/double(nbins);
  //int nbins = int( (m_dMaxMap-m_dMinMap)/dbinw );
  MB_DPRINTLN("DenMap.hist> nbins=%d", nbins);

  int ni = m_pByteMap->getColumns();
  int nj = m_pByteMap->getRows();
  int nk = m_pByteMap->getSections();

  std::vector<int> histo(nbins);
  for (int i=0; i<nbins; ++i)
    histo[i] = 0;
  
  for (int i=0; i<ni; ++i)
    for (int j=0; j<nj; ++j)
      for (int k=0; k<nk; ++k) {
        double rho = atFloat(i,j,k);
        int ind = (int) ::floor( (rho-min)/dbinw );
        if (ind<0 || ind>=nbins) {
          //MB_DPRINTLN("ERROR!! invalid density value at (%d,%d,%d)=%f", i,j,k,rho);
        }
        else {
          histo[ind]++;
        }
      }
        
  int nmax = 0;
  for (int i=0; i<nbins; ++i)
    nmax = qlib::max(histo[i], nmax);

  LString rval = "{";
  rval += LString::format("\"min\":%f,\n", m_dMinMap/m_dRmsdMap);
  rval += LString::format("\"max\":%f,\n", m_dMaxMap/m_dRmsdMap);
  rval += LString::format("\"nbin\":%d,\n", nbins);
  rval += LString::format("\"nmax\":%d,\n", nmax);
  rval += LString::format("\"sig\":%f,\n", m_dRmsdMap);
  rval += "\"histo\":[";
  for (int i=0; i<nbins; ++i) {
    MB_DPRINTLN("%d %d", i, histo[i]);
    if (i>0)
      rval += ",";
    rval += LString::format("%d", histo[i]);
  }
  rval += "]}\n";
  
  return rval;
}
#endif

using qlib::Vector4D;
using qlib::Matrix4D;
using qlib::Matrix3D;
using qlib::Box3D;

namespace {
  /// The box of the map's data block, in scene coordinates (orth) and in the
  /// view's rotated frame (rot: makeRotMat(q).mulvec(p), the convention of
  /// MolCoord::fitView). The data block, not the unit cell: an MRC/CCP4 map's
  /// start indices may put the data anywhere in or beyond the cell (an EMDB
  /// map often starts at -n/2, so the particle sits around the origin, half a
  /// cell away from the cell's centre).
  void dataBoxes(const DensityMap &map, const Matrix4D &rmat, Box3D &orth, Box3D &rot)
  {
    const double nc = map.getColNo(), nr = map.getRowNo(), ns = map.getSecNo();
    for (int i=0; i<8; ++i) {
      // convToOrth adds the start indices, the grid spacing, the origin
      // and the object's xform.
      Vector4D p = map.convToOrth(Vector4D((i&1) ? nc : 0, (i&2) ? nr : 0, (i&4) ? ns : 0));
      p.w() = 1.0;
      orth.merge(p);
      rot.merge(rmat.mulvec(p));
    }
  }
}

LString DensityMap::getFitBoxJSON(const qsys::ViewPtr &pView) const
{
  const Matrix4D rmat = Matrix4D::makeRotMat(pView->getRotQuat());
  Box3D orth, bbox;
  dataBoxes(*this, rmat, orth, bbox);

  return LString::format(
      "{\"min\":[%.17g,%.17g,%.17g],\"max\":[%.17g,%.17g,%.17g]}",
      bbox.vstart.x(), bbox.vstart.y(), bbox.vstart.z(),
      bbox.vend.x(), bbox.vend.y(), bbox.vend.z());
}

LString DensityMap::getLevelFitBoxJSON(const qsys::ViewPtr &pView, double level) const
{
  if (m_map.empty())
    return LString();

  // The grid holds 8-bit values (atFloat(b) = b*step + base): compare bytes.
  int bmin = 0;
  if (m_dLevelStep > 0.0) {
    const double b = std::ceil((level - m_dLevelBase) / m_dLevelStep - 1e-9);
    if (b > 255.0)
      return LString();
    bmin = b < 0.0 ? 0 : int(b);
  }
  else if (level > m_dLevelBase) {
    return LString();
  }

  const int nc = m_map.cols(), nr = m_map.rows(), ns = m_map.secs();
  int lo[3] = {nc, nr, ns}, hi[3] = {-1, -1, -1};
  for (int k=0; k<ns; ++k) {
    const quint8 *p = m_map.slice(k);
    for (int j=0; j<nr; ++j) {
      const quint8 *row = p + size_t(j) * size_t(nc);
      for (int i=0; i<nc; ++i) {
        if (row[i] < bmin)
          continue;
        if (i < lo[0]) lo[0] = i;
        if (i > hi[0]) hi[0] = i;
        if (j < lo[1]) lo[1] = j;
        if (j > hi[1]) hi[1] = j;
        if (k < lo[2]) lo[2] = k;
        if (k > hi[2]) hi[2] = k;
      }
    }
  }
  if (hi[0] < 0)
    return LString();

  const Matrix4D rmat = Matrix4D::makeRotMat(pView->getRotQuat());
  Box3D bbox;
  for (int c=0; c<8; ++c) {
    Vector4D p = convToOrth(Vector4D((c&1) ? hi[0] : lo[0], (c&2) ? hi[1] : lo[1], (c&4) ? hi[2] : lo[2]));
    p.w() = 1.0;
    bbox.merge(rmat.mulvec(p));
  }
  return LString::format(
      "{\"min\":[%.17g,%.17g,%.17g],\"max\":[%.17g,%.17g,%.17g]}",
      bbox.vstart.x(), bbox.vstart.y(), bbox.vstart.z(),
      bbox.vend.x(), bbox.vend.y(), bbox.vend.z());
}

void DensityMap::fitView(const qsys::ViewPtr &pView, bool dummy) const
{
  const Matrix4D ecmat = Matrix4D::makeRotMat(pView->getRotQuat());

  Box3D bbox, ecbbox;
  dataBoxes(*this, ecmat, bbox, ecbbox);

  MB_DPRINTLN("map bbox start: (%f,%f,%f)", bbox.vstart.x(), bbox.vstart.y(), bbox.vstart.z());
  MB_DPRINTLN("map bbox   end: (%f,%f,%f)", bbox.vend.x(), bbox.vend.y(), bbox.vend.z());

  /*{
    // inflate box by 20%
    Vector4D dv = (bbox.vend - bbox.vstart).scale(0.2);
    bbox.vend += dv;
    bbox.vstart -= dv;
  }*/

  pView->setViewCenter( bbox.center() );

  Vector4D ecboxst = ecbbox.vstart - ecbbox.center();
  Vector4D ecboxen = ecbbox.vend - ecbbox.center();
  
  int cx = pView->getWidth();
  int cy = pView->getHeight();
  double fasp = double(cx)/double(cy);

  double mx = qlib::abs(ecboxen.x()-ecboxst.x());
  double my = qlib::abs(ecboxen.y()-ecboxst.y());
  double masp = mx / my;

  MB_DPRINTLN("mx: %f", mx);
  MB_DPRINTLN("my: %f", my);
  MB_DPRINTLN("fasp: %f", fasp);
  MB_DPRINTLN("masp: %f", masp);

  double zoom;
  if (fasp>1.0) {
    if (masp>fasp) {
      zoom = mx/fasp;
    }
    else {
      zoom = my;
    }
  }
  else {
    if (masp>fasp) {
      zoom = mx/fasp;
    }
    else {
      zoom = my;
    }
  }

  // MB_DPRINTLN("Zoom: %f", zoom);
  pView->setZoom(qlib::max(qsys::View::FIT_MIN_ZOOM, zoom));

  double sd = qlib::abs(ecboxen.z()-ecboxst.z());

  // The camera has to stand in front of the whole box (as View::fitToBox).
  // Before the slab test below: the slab may already be deeper than the box
  // with the camera still too close.
  if (sd > pView->getViewDist()*2)
    pView->setViewDist(sd/2);

  if (pView->getSlabDepth()>sd)
    return;
  pView->setSlabDepth(sd);

}


//////////////////////////////////////////////////////////
// Float32 source samples and the reciprocal-space filter

namespace {
  /// Partial statistics of one section
  struct SecStats {
    double vmin, vmax, sum, sqsum;
    SecStats() : vmin(1.0e300), vmax(-1.0e300), sum(0.0), sqsum(0.0) {}
  };
}

bool DensityMap::wantsFloatMap(bool bKeep, double dMaxVoxels, double nvoxels) const
{
  // A filter restored from a scene file needs the float samples whatever
  // the size policy says.
  if (m_dFilterBfac != 0.0)
    return true;
  if (!bKeep)
    return false;
  return !(dMaxVoxels > 0.0) || nvoxels <= dMaxVoxels;
}

void DensityMap::beginFloatMap(int ncol, int nrow, int nsec)
{
  m_nCols = ncol;
  m_nRows = nrow;
  m_nSecs = nsec;
  m_fmap.resize(ncol, nrow, nsec);
  if (m_pFilter != NULL)
    m_pFilter->release();
}

void DensityMap::endFloatMap()
{
  const qlib::ChunkedArray3D<float> &fmap = m_fmap;
  rebuildByteMap([&fmap](int j, int k) { return fmap.row(j, k); });
  m_dAppliedBfac = 0.0;
  m_dAppliedDmin = 0.0;
}

template <class RowFn>
void DensityMap::rebuildByteMap(const RowFn &rowfn)
{
  const int nc = m_nCols, nr = m_nRows, ns = m_nSecs;

  // statistics (per-section partials, merged in section order so that the
  // result does not depend on the thread schedule)
  std::vector<SecStats> parts(ns);
  qlib::parallel_for(0, (size_t) ns, [&](size_t k) {
    SecStats st;
    for (int j=0; j<nr; ++j) {
      const float *prow = rowfn(j, int(k));
      for (int i=0; i<nc; ++i) {
        const double d = prow[i];
        st.sum += d;
        st.sqsum += d*d;
        if (d < st.vmin) st.vmin = d;
        if (d > st.vmax) st.vmax = d;
      }
    }
    parts[k] = st;
  });

  double vmin = 1.0e300, vmax = -1.0e300, sum = 0.0, sqsum = 0.0;
  for (int k=0; k<ns; ++k) {
    vmin = qlib::min(vmin, parts[k].vmin);
    vmax = qlib::max(vmax, parts[k].vmax);
    sum += parts[k].sum;
    sqsum += parts[k].sqsum;
  }
  const double ntotal = double(nc)*double(nr)*double(ns);
  const double mean = (ntotal > 0.0) ? sum/ntotal : 0.0;
  const double var = (ntotal > 0.0) ? sqsum/ntotal - mean*mean : 0.0;
  const double rmsd = (var > 0.0) ? sqrt(var) : 0.0;
  if (!(vmin <= vmax))
    vmin = vmax = 0.0;

  // the quantization of setMapFloatArray()
  MapQuant q;
  q.base = vmin;
  q.step = (vmax - vmin)/256.0;
  if (!(q.step > 0.0))
    q.step = 1.0;

  beginByteMap(nc, nr, ns, q);
  qlib::parallel_for(0, (size_t) ns, [&](size_t k) {
    quint8 *dst = m_map.slice(int(k));
    for (int j=0; j<nr; ++j) {
      const float *prow = rowfn(j, int(k));
      quint8 *drow = dst + size_t(j)*size_t(nc);
      for (int i=0; i<nc; ++i) {
        double rho = (double(prow[i]) - q.base)/q.step;
        if (rho < 0) rho = 0.0;
        if (rho > 255) rho = 255.0;
        drow[i] = (quint8) rho;
      }
    }
  });
  endByteMap(vmin, vmax, mean, rmsd);
}

double DensityMap::getFilterDminAuto() const
{
  if (m_dDataRes > 0.0)
    return m_dDataRes;
  if (m_nColInt<=0 || m_nRowInt<=0 || m_nSecInt<=0)
    return 0.0;
  // Nyquist limit of the grid (the finest axis)
  const double g = qlib::min(getColGridSize(), qlib::min(getRowGridSize(), getSecGridSize()));
  return 2.0*g;
}

double DensityMap::resolveFilterDmin(double bfac) const
{
  // The limit only guards a sharpening filter: cutting a blurred map
  // would add ripples for nothing.
  if (!(bfac < 0.0))
    return 0.0;
  return (m_dFilterDmin > 0.0) ? m_dFilterDmin : getFilterDminAuto();
}

void DensityMap::setFilterBfactor(double v)
{
  if (v != 0.0 && !m_map.empty() && m_fmap.empty()) {
    MB_THROW(qlib::RuntimeException,
             "The map does not keep its float samples; the filter is not available "
             "(reload the map with keep_float)");
    return;
  }
  const double prev = m_dFilterBfac;
  m_dFilterBfac = v;
  try {
    updateFilter();
  }
  catch (...) {
    m_dFilterBfac = prev;
    throw;
  }
}

void DensityMap::setFilterDmin(double v)
{
  const double prev = m_dFilterDmin;
  m_dFilterDmin = v;
  try {
    updateFilter();
  }
  catch (...) {
    m_dFilterDmin = prev;
    throw;
  }
}

void DensityMap::setMapType(int n)
{
  const bool bWasPeriodic = isPeriodic();
  m_nMapType = n;
  if (bWasPeriodic == isPeriodic())
    return;
  // The periodic / zero-padded premise of the cached spectrum changed
  if (m_pFilter != NULL)
    m_pFilter->release();
  if (m_dFilterBfac != 0.0 && !m_fmap.empty() && !m_bFilterDefer)
    applyFilter();
}

void DensityMap::beginFilterUpdate()
{
  m_bFilterDefer = true;
}

void DensityMap::endFilterUpdate()
{
  // Clear the flag first: a throw below must not leave the map deferred
  // (the setters would stop calculating for good).
  m_bFilterDefer = false;
  updateFilter();
  // A filter committed to "off" no longer needs the spectrum
  if (m_dFilterBfac == 0.0)
    releaseFilterCache();
}

void DensityMap::releaseFilterCache()
{
  if (m_pFilter != NULL)
    m_pFilter->release();
}

int DensityMap::getFilterApplyCount() const
{
  return (m_pFilter != NULL) ? m_pFilter->getApplyCount() : 0;
}

void DensityMap::updateFilter()
{
  // Not loaded yet (scene files restore the properties before the reader
  // runs): keep the values; readerDetached() applies them.
  if (m_map.empty() || m_fmap.empty())
    return;
  if (m_bFilterDefer)
    return;
  if (m_dFilterBfac == m_dAppliedBfac &&
      resolveFilterDmin(m_dFilterBfac) == m_dAppliedDmin)
    return;
  applyFilter();
}

void DensityMap::applyFilter()
{
  const double bfac = m_dFilterBfac;
  const double dmin = resolveFilterDmin(bfac);

  if (bfac == 0.0) {
    const qlib::ChunkedArray3D<float> &fmap = m_fmap;
    rebuildByteMap([&fmap](int j, int k) { return fmap.row(j, k); });
  }
  else {
    MapFilter::Geom geom;
    geom.n[0] = m_nCols; geom.n[1] = m_nRows; geom.n[2] = m_nSecs;
    geom.nint[0] = m_nColInt; geom.nint[1] = m_nRowInt; geom.nint[2] = m_nSecInt;
    geom.periodic = isPeriodic() &&
      m_nCols==m_nColInt && m_nRows==m_nRowInt && m_nSecs==m_nSecInt;
    geom.cell = m_xtalInfo;

    if (m_pFilter == NULL)
      m_pFilter = MB_NEW MapFilter();
    if (!m_pFilter->isReady(geom, bfac))
      m_pFilter->setSource(m_fmap, geom, bfac);
    m_pFilter->apply(bfac, dmin);

    const MapFilter *pf = m_pFilter;
    rebuildByteMap([pf](int j, int k) { return pf->row(j, k); });
  }

  m_dAppliedBfac = bfac;
  m_dAppliedDmin = dmin;

  // The samples changed: renderers rebuild, and listeners (the GUI)
  // refetch the statistics.
  qsys::ObjectEvent obe;
  obe.setType(qsys::ObjectEvent::OBE_CHANGED);
  obe.setTarget(getUID());
  obe.setDescr("mapDataChanged");
  fireObjectEvent(obe);
}

void DensityMap::readerDetached()
{
  qsys::ScalarObject::readerDetached();

  // A filter restored before the data was read. Applied here, not when the
  // samples are stored: some readers set the cell and the grid intervals
  // after the samples, and the filter needs both.
  if (m_dFilterBfac == 0.0 || m_map.empty())
    return;
  if (m_fmap.empty()) {
    LOG_DPRINTLN("DensityMap> warning: filter_bfactor=%.1f is set but the map has no "
                 "float samples; shown unfiltered", m_dFilterBfac);
    return;
  }
  try {
    updateFilter();
  }
  catch (const qlib::LException &e) {
    LOG_DPRINTLN("DensityMap> warning: cannot apply the filter: %s", e.getMsg().c_str());
  }
}
