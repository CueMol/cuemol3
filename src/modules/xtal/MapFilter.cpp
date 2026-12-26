// -*-Mode: C++;-*-
//
//  Reciprocal-space B-factor filter (Gaussian blur / sharpen) of a map
//

#include <common.h>

#include "MapFilter.hpp"

#include <qlib/parallel.hpp>

#include <atomic>
#include <cfloat>
#include <cmath>
#include <cstring>

#ifdef HAVE_FFTW3_H
#include <fftw3.h>
#endif

using namespace xtal;

namespace {
  /// Upper bound of the weight exponent: exp(60) ~ 1e26 keeps a weighted
  /// float32 coefficient finite for any realistic amplitude, where the
  /// float32 exp() itself would return +Inf above ~88.7.
  const double kMaxExponent = 60.0;

  /// Upper bound of one padded axis (a box of this edge is far beyond the
  /// allocation limit, so it only keeps the size arithmetic in range)
  const int kMaxAxis = 16384;

  /// Signed frequency index of the FFT bin i of a length-n transform
  inline int signedIndex(int i, int n)
  {
    return (i <= n / 2) ? i : i - n;
  }
}

MapFilter::MapFilter()
     : m_bValid(false), m_dPadBfactor(0.0),
       m_pSpec(NULL), m_pWork(NULL), m_pReal(NULL), m_pPlanInv(NULL),
       m_nApplyCount(0)
{
  m_nfft[0] = m_nfft[1] = m_nfft[2] = 0;
}

MapFilter::~MapFilter()
{
  release();
}

void MapFilter::release()
{
#ifdef HAVE_FFTW3_H
  if (m_pPlanInv != NULL)
    fftwf_destroy_plan((fftwf_plan) m_pPlanInv);
  if (m_pSpec != NULL) fftwf_free(m_pSpec);
  if (m_pWork != NULL) fftwf_free(m_pWork);
  if (m_pReal != NULL) fftwf_free(m_pReal);
#endif
  m_pPlanInv = NULL;
  m_pSpec = m_pWork = m_pReal = NULL;
  m_bValid = false;
}

double MapFilter::sigmaOfBfactor(double bfactor)
{
  // exp(-B s^2 / 4) is the transform of a Gaussian with
  // sigma^2 = B / (8 pi^2)
  return std::sqrt(std::fabs(bfactor) / (8.0 * M_PI * M_PI));
}

int MapFilter::goodSize(int n)
{
  if (n < 2)
    return 2;
  for (int m = n;; ++m) {
    int r = m;
    while (r % 2 == 0) r /= 2;
    while (r % 3 == 0) r /= 3;
    while (r % 5 == 0) r /= 5;
    if (r == 1)
      return m;
  }
}

void MapFilter::calcPaddedSize(const Geom &geom, double bfactor, int nfft[3])
{
  if (geom.periodic) {
    // one whole period: the cyclic transform is exact as it is
    for (int a = 0; a < 3; ++a)
      nfft[a] = geom.n[a];
    return;
  }

  // 5 sigma of the widest blur the padding has to hold apart
  const double pad = 5.0 * sigmaOfBfactor(bfactor);
  const double edge[3] = {geom.cell.a(), geom.cell.b(), geom.cell.c()};
  for (int a = 0; a < 3; ++a) {
    const double grid = (geom.nint[a] > 0) ? edge[a] / double(geom.nint[a]) : 1.0;
    // in double first: an absurd B must end as "too large", not as an
    // integer overflow (setSource refuses the size before allocating)
    const double nd = double(geom.n[a]) + ((grid > 0.0) ? std::ceil(pad / grid) : 0.0);
    nfft[a] = (nd > double(kMaxAxis)) ? kMaxAxis : goodSize(int(nd));
  }
}

bool MapFilter::isReady(const Geom &geom, double bfactor) const
{
  if (!m_bValid)
    return false;
  for (int a = 0; a < 3; ++a) {
    if (geom.n[a] != m_geom.n[a] || geom.nint[a] != m_geom.nint[a])
      return false;
  }
  if (geom.periodic != m_geom.periodic)
    return false;
  if (geom.cell.a() != m_geom.cell.a() || geom.cell.b() != m_geom.cell.b() ||
      geom.cell.c() != m_geom.cell.c() || geom.cell.alpha() != m_geom.cell.alpha() ||
      geom.cell.beta() != m_geom.cell.beta() || geom.cell.gamma() != m_geom.cell.gamma())
    return false;
  // a wider blur than the padding was sized for needs a wider padding
  if (!geom.periodic && std::fabs(bfactor) > m_dPadBfactor)
    return false;
  return true;
}

void MapFilter::setSource(const qlib::ChunkedArray3D<float> &src, const Geom &geom,
                          double bfactor)
{
#ifndef HAVE_FFTW3_H
  MB_THROW(qlib::RuntimeException, "MapFilter: FFTW is not available in this build");
#else
  release();

  const double padB = qlib::max(std::fabs(bfactor), double(kPadBfactor));
  int nfft[3];
  calcPaddedSize(geom, padB, nfft);

  const size_t nc = size_t(nfft[0]), nr = size_t(nfft[1]), ns = size_t(nfft[2]);
  const size_t nch = nc / 2 + 1;
  const size_t nrealBytes = sizeof(float) * nc * nr * ns;
  const size_t nspecBytes = sizeof(float) * 2 * nch * nr * ns;

  // Check before allocating: the allocator aborts instead of failing.
  if (nrealBytes > kMaxAllocBytes || nspecBytes > kMaxAllocBytes) {
    MB_THROW(qlib::RuntimeException,
             LString::format("MapFilter: the map is too large to filter "
                             "(FFT grid %d x %d x %d needs a %.1f GiB work array)",
                             nfft[0], nfft[1], nfft[2],
                             double(qlib::max(nrealBytes, nspecBytes)) / double(size_t(1) << 30)));
    return;
  }

  m_pReal = (float *) fftwf_malloc(nrealBytes);
  m_pSpec = (float *) fftwf_malloc(nspecBytes);
  m_pWork = (float *) fftwf_malloc(nspecBytes);
  if (m_pReal == NULL || m_pSpec == NULL || m_pWork == NULL) {
    release();
    MB_THROW(qlib::RuntimeException, "MapFilter: cannot allocate the FFT work arrays");
    return;
  }

  m_geom = geom;
  m_dPadBfactor = padB;
  for (int a = 0; a < 3; ++a)
    m_nfft[a] = nfft[a];

  // Plans first (FFTW_ESTIMATE does not touch the arrays). FFTW arrays are
  // row-major with the last dimension fastest: (sec, row, col).
  fftwf_plan pfwd = fftwf_plan_dft_r2c_3d(nfft[2], nfft[1], nfft[0], m_pReal,
                                          (fftwf_complex *) m_pSpec, FFTW_ESTIMATE);
  m_pPlanInv = fftwf_plan_dft_c2r_3d(nfft[2], nfft[1], nfft[0],
                                     (fftwf_complex *) m_pWork, m_pReal, FFTW_ESTIMATE);
  if (pfwd == NULL || m_pPlanInv == NULL) {
    if (pfwd != NULL) fftwf_destroy_plan(pfwd);
    release();
    MB_THROW(qlib::RuntimeException, "MapFilter: cannot create the FFT plan");
    return;
  }

  // Samples into the (zero-padded) real array
  const int sc = geom.n[0], sr = geom.n[1], ss = geom.n[2];
  qlib::parallel_for(0, ns, [&](size_t k) {
    float *plane = m_pReal + nc * nr * k;
    if (int(k) >= ss) {
      std::memset(plane, 0, sizeof(float) * nc * nr);
      return;
    }
    for (size_t j = 0; j < nr; ++j) {
      float *dst = plane + nc * j;
      if (int(j) >= sr) {
        std::memset(dst, 0, sizeof(float) * nc);
        continue;
      }
      std::memcpy(dst, src.row(int(j), int(k)), sizeof(float) * size_t(sc));
      if (nc > size_t(sc))
        std::memset(dst + sc, 0, sizeof(float) * (nc - size_t(sc)));
    }
  });

  fftwf_execute(pfwd);
  fftwf_destroy_plan(pfwd);

  m_bValid = true;
#endif
}

void MapFilter::apply(double bfactor, double dmin)
{
#ifndef HAVE_FFTW3_H
  MB_THROW(qlib::RuntimeException, "MapFilter: FFTW is not available in this build");
#else
  if (!m_bValid) {
    MB_THROW(qlib::RuntimeException, "MapFilter: no source is set");
    return;
  }

  const size_t nc = size_t(m_nfft[0]), nr = size_t(m_nfft[1]), ns = size_t(m_nfft[2]);
  const size_t nch = nc / 2 + 1;

  // A Fourier component of the transformed box is the fractional Miller
  // index (ih * nint / nfft) of the unit cell: the box is a zero-padded
  // and/or partial sampling of the cell, not the cell itself.
  const double hscl = double(m_geom.nint[0]) / double(m_nfft[0]);
  const double kscl = double(m_geom.nint[1]) / double(m_nfft[1]);
  const double lscl = double(m_geom.nint[2]) / double(m_nfft[2]);

  // reciprocal metric tensor: s^2 = h^T G h
  const symm::CrystalInfo &ci = m_geom.cell;
  const double g00 = ci.invressq(1, 0, 0);
  const double g11 = ci.invressq(0, 1, 0);
  const double g22 = ci.invressq(0, 0, 1);
  const double g01 = 0.5 * (ci.invressq(1, 1, 0) - g00 - g11);
  const double g02 = 0.5 * (ci.invressq(1, 0, 1) - g00 - g22);
  const double g12 = 0.5 * (ci.invressq(0, 1, 1) - g11 - g22);

  const double s2max = (dmin > 0.0) ? 1.0 / (dmin * dmin) : DBL_MAX;
  // c2r is unnormalized: fold 1/N into the weight
  const double norm = 1.0 / (double(nc) * double(nr) * double(ns));
  const double bq = -0.25 * bfactor;

  std::atomic<bool> bClamped(false);

  qlib::parallel_for(0, ns, [&](size_t ik) {
    const double l = double(signedIndex(int(ik), int(ns))) * lscl;
    bool clamped = false;
    for (size_t ij = 0; ij < nr; ++ij) {
      const double k = double(signedIndex(int(ij), int(nr))) * kscl;
      const double ckl = g11 * k * k + g22 * l * l + 2.0 * g12 * k * l;
      const double ch = 2.0 * (g01 * k + g02 * l);
      const float *ps = m_pSpec + 2 * nch * (ij + nr * ik);
      float *pw = m_pWork + 2 * nch * (ij + nr * ik);
      for (size_t ih = 0; ih < nch; ++ih) {
        const double h = double(ih) * hscl;
        const double s2 = g00 * h * h + ch * h + ckl;
        // Outside the resolution limit: write zero without evaluating the
        // weight (0 * Inf would be NaN, and one NaN coefficient turns
        // every voxel of the inverse transform into NaN).
        if (s2 > s2max) {
          pw[2 * ih] = 0.0f;
          pw[2 * ih + 1] = 0.0f;
          continue;
        }
        double ex = bq * s2;
        if (ex > kMaxExponent) {
          ex = kMaxExponent;
          clamped = true;
        }
        const double w = std::exp(ex) * norm;
        double re = double(ps[2 * ih]) * w;
        double im = double(ps[2 * ih + 1]) * w;
        if (!(std::fabs(re) <= double(FLT_MAX)) || !(std::fabs(im) <= double(FLT_MAX))) {
          re = im = 0.0;
          clamped = true;
        }
        pw[2 * ih] = float(re);
        pw[2 * ih + 1] = float(im);
      }
    }
    if (clamped)
      bClamped.store(true);
  });

  if (bClamped.load())
    LOG_DPRINTLN("MapFilter> warning: the sharpening weight was limited "
                 "(B=%.1f is too strong for this grid; set a resolution limit)",
                 bfactor);

  fftwf_execute((fftwf_plan) m_pPlanInv);
  ++m_nApplyCount;
#endif
}
