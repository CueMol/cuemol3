// -*-Mode: C++;-*-
//
//  Reciprocal-space B-factor filter (Gaussian blur / sharpen) of a map
//

#ifndef XTAL_MAP_FILTER_HPP_INCLUDED
#define XTAL_MAP_FILTER_HPP_INCLUDED

#include "xtal.hpp"

#include <qlib/ChunkedArray3D.hpp>
#include <modules/symm/CrystalInfo.hpp>

namespace xtal {

  ///
  ///  Filter engine behind DensityMap's filter_bfactor / filter_dmin.
  ///
  ///  setSource() transforms the float samples once (r2c) and keeps the
  ///  half-complex spectrum; apply() weights a copy of it by
  ///  exp(-B s^2 / 4) and transforms back (c2r), so one filter change costs
  ///  one inverse FFT. A non-periodic map is zero-padded first so that the
  ///  blur does not wrap around the box.
  ///
  ///  The class is the boundary a GPU implementation would replace: the
  ///  caller only sees setSource / apply / row.
  ///
  class XTAL_API MapFilter
  {
  public:
    /// The sampled box and its relation to the unit cell
    struct Geom {
      /// stored grid points (col, row, sec)
      int n[3];
      /// grid points per unit cell edge (col, row, sec)
      int nint[3];
      /// true when the stored block is one whole period of the cell
      bool periodic;
      /// unit cell
      symm::CrystalInfo cell;

      Geom() : periodic(false) {
        n[0] = n[1] = n[2] = 0;
        nint[0] = nint[1] = nint[2] = 0;
      }
    };

    /// Largest single allocation the engine asks for. The Electron
    /// allocator aborts the process (it does not return null) on a single
    /// allocation of about 2 GiB, so a larger request is refused first.
    static const size_t kMaxAllocBytes = (size_t(2) << 30) - (size_t(64) << 20);

    /// |B| (angstrom^2) the zero padding of a non-periodic map is sized
    /// for by default: the padding does not follow the current B, so that
    /// a slider drag never invalidates the cached spectrum.
    static constexpr double kPadBfactor = 200.0;

    MapFilter();
    ~MapFilter();

    /// True when the cached spectrum matches the geometry and is wide
    /// enough for the given B
    bool isReady(const Geom &geom, double bfactor) const;

    /// Transform the samples and cache the spectrum. Throws
    /// qlib::RuntimeException when a work array would exceed
    /// kMaxAllocBytes or FFTW is not available.
    void setSource(const qlib::ChunkedArray3D<float> &src, const Geom &geom,
                   double bfactor);

    /// Filter with exp(-bfactor * s^2 / 4); components beyond the
    /// resolution dmin (angstrom) are zeroed when dmin > 0. The result is
    /// read through row().
    void apply(double bfactor, double dmin);

    /// Row (col-fastest samples) of the last apply() result
    const float *row(int j, int k) const
    {
      return m_pReal + size_t(m_nfft[0]) * (size_t(j) + size_t(m_nfft[1]) * size_t(k));
    }

    /// Drop the cached spectrum and the work arrays
    void release();

    /// Number of apply() calls that ran an inverse FFT (for tests)
    int getApplyCount() const { return m_nApplyCount; }

    /// Standard deviation (angstrom) of the real-space Gaussian that
    /// exp(-B s^2 / 4) corresponds to
    static double sigmaOfBfactor(double bfactor);

    /// Smallest FFT-friendly size (2^a 3^b 5^c) not below n
    static int goodSize(int n);

  private:
    static void calcPaddedSize(const Geom &geom, double bfactor, int nfft[3]);

    Geom m_geom;
    bool m_bValid;

    /// padded (transformed) grid size (col, row, sec)
    int m_nfft[3];

    /// |B| the current padding is sized for
    double m_dPadBfactor;

    /// cached spectrum, weighted copy, and real-space array (fftwf_malloc)
    float *m_pSpec;
    float *m_pWork;
    float *m_pReal;

    /// fftwf_plan of the inverse transform (m_pWork -> m_pReal)
    void *m_pPlanInv;

    int m_nApplyCount;
  };

}

#endif
