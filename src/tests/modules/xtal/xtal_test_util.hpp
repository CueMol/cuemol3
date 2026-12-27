// -*-Mode: C++;-*-
//
// Shared builders of the xtal tests: an in-memory CCP4/MRC file image and
// a Gaussian blob density map.
//

#ifndef XTAL_TEST_UTIL_HPP_INCLUDED
#define XTAL_TEST_UTIL_HPP_INCLUDED

#include <common.h>
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <string>
#include <vector>
#include "xtal/DensityMap.hpp"

namespace xtaltest {

/// Header words and sample encoding of an MRC image built by makeMrc()
struct MrcSpec {
    int nc, nr, ns;
    int mode;
    int start[3];
    int ncell[3];
    float cell[3];
    float ang[3];
    int axis[3];        // mapc, mapr, maps (1-based)
    int ispg;
    int nversion;
    const char *exttyp;  // 4 characters, or NULL to leave the word zero
    float origin[3];
    bool bigEndian;
    bool headerStats;   // write true DMIN/DMAX/DMEAN
    float fakeMin, fakeMax;  // used when headerStats is false and fake != 0
    std::vector<std::string> labels;

    MrcSpec()
    {
        nc = 6; nr = 5; ns = 4;
        mode = 2;
        start[0] = start[1] = start[2] = 0;
        ncell[0] = 6; ncell[1] = 5; ncell[2] = 4;
        cell[0] = 6.0f; cell[1] = 5.0f; cell[2] = 4.0f;
        ang[0] = ang[1] = ang[2] = 90.0f;
        axis[0] = 1; axis[1] = 2; axis[2] = 3;
        ispg = 1;
        nversion = 0;
        exttyp = NULL;
        origin[0] = origin[1] = origin[2] = 0.0f;
        bigEndian = false;
        headerStats = true;
        fakeMin = fakeMax = 0.0f;
    }

    /// A cubic block of n nodes per axis at 1 A spacing
    static MrcSpec cube(int n)
    {
        MrcSpec sp;
        sp.nc = sp.nr = sp.ns = n;
        sp.ncell[0] = sp.ncell[1] = sp.ncell[2] = n;
        sp.cell[0] = sp.cell[1] = sp.cell[2] = float(n);
        return sp;
    }
};

/// Sample value at file position (i, j, k) (crs order)
inline float sampleAt(int i, int j, int k)
{
    return 0.5f * float((i * 7 + j * 3 + k * 11) % 23) - 4.0f;
}

inline void putBytes(std::string &buf, size_t off, const void *p, size_t n, bool swap)
{
    const unsigned char *src = (const unsigned char *) p;
    for (size_t i = 0; i < n; ++i)
        buf[off + i] = char(swap ? src[n - 1 - i] : src[i]);
}

/// Complete MRC image (1024-byte header, no symmetry records, then the
/// samples of sampleAt() in the requested mode and byte order)
inline std::string makeMrc(const MrcSpec &sp)
{
    std::string buf(1024, '\0');
    const bool swap = sp.bigEndian;  // host is little endian
    auto putI = [&](int word, int v) { putBytes(buf, (word - 1) * 4, &v, 4, swap); };
    auto putF = [&](int word, float v) { putBytes(buf, (word - 1) * 4, &v, 4, swap); };

    float vmin = 1e30f, vmax = -1e30f;
    double sum = 0.0;
    size_t ntot = 0;
    for (int k = 0; k < sp.ns; ++k)
        for (int j = 0; j < sp.nr; ++j)
            for (int i = 0; i < sp.nc; ++i) {
                const float v = sampleAt(i, j, k);
                vmin = std::min(vmin, v);
                vmax = std::max(vmax, v);
                sum += v;
                ++ntot;
            }

    putI(1, sp.nc); putI(2, sp.nr); putI(3, sp.ns);
    putI(4, sp.mode);
    putI(5, sp.start[0]); putI(6, sp.start[1]); putI(7, sp.start[2]);
    putI(8, sp.ncell[0]); putI(9, sp.ncell[1]); putI(10, sp.ncell[2]);
    putF(11, sp.cell[0]); putF(12, sp.cell[1]); putF(13, sp.cell[2]);
    putF(14, sp.ang[0]); putF(15, sp.ang[1]); putF(16, sp.ang[2]);
    putI(17, sp.axis[0]); putI(18, sp.axis[1]); putI(19, sp.axis[2]);
    if (sp.headerStats && ntot > 0) {
        putF(20, vmin); putF(21, vmax); putF(22, float(sum / double(ntot)));
    }
    else if (sp.fakeMin != 0.0f || sp.fakeMax != 0.0f) {
        putF(20, sp.fakeMin); putF(21, sp.fakeMax); putF(22, 0.5f * (sp.fakeMin + sp.fakeMax));
    }
    else {
        // DMIN > DMAX: invalid statistics
        putF(20, 1.0f); putF(21, -1.0f); putF(22, 0.0f);
    }
    putI(23, sp.ispg);
    putI(24, 0);  // NSYMBT
    if (sp.exttyp != NULL)
        std::memcpy(&buf[(27 - 1) * 4], sp.exttyp, 4);
    putI(28, sp.nversion);
    putF(50, sp.origin[0]); putF(51, sp.origin[1]); putF(52, sp.origin[2]);
    std::memcpy(&buf[208], "MAP ", 4);
    if (swap) { buf[212] = 0x11; buf[213] = 0x11; }
    else { buf[212] = 0x44; buf[213] = 0x44; }
    putF(55, 1.0f);  // RMS
    putI(56, int(sp.labels.size()));
    for (size_t i = 0; i < sp.labels.size() && i < 10; ++i) {
        std::string l = sp.labels[i];
        l.resize(80, ' ');
        std::memcpy(&buf[224 + i * 80], l.data(), 80);
    }

    // samples in crs order
    for (int k = 0; k < sp.ns; ++k)
        for (int j = 0; j < sp.nr; ++j)
            for (int i = 0; i < sp.nc; ++i) {
                const float v = sampleAt(i, j, k);
                std::string e;
                if (sp.mode == 2) {
                    e.assign(4, '\0');
                    putBytes(e, 0, &v, 4, swap);
                }
                else if (sp.mode == 1) {
                    const int16_t s = int16_t(std::lround(v * 100.0f));
                    e.assign(2, '\0');
                    putBytes(e, 0, &s, 2, swap);
                }
                else if (sp.mode == 6) {
                    const uint16_t s = uint16_t(std::lround((v + 4.0f) * 100.0f));
                    e.assign(2, '\0');
                    putBytes(e, 0, &s, 2, swap);
                }
                else if (sp.mode == 0) {
                    // mode 0 is unsigned unless the IMOD stamp says otherwise
                    const uint8_t s = uint8_t(std::lround((v + 4.0f) * 10.0f));
                    e.assign(1, char(s));
                }
                buf += e;
            }
    return buf;
}

/// Fill pMap with an n^3 block at 1 A spacing (cell n A, start 0) holding
/// a Gaussian blob centred on node (n/2, n/2, n/2): 60 at the centre,
/// falling to -40 far away. With n = 128 the 127^3 = 2.05 M cells are
/// above a 1 Mcell budget at stride 1 and below it at stride 2.
inline void setGaussianBlob(xtal::DensityMap *pMap, int n)
{
    const double c = n / 2.0;
    std::vector<float> data((size_t) n * n * n);
    for (int k = 0; k < n; ++k)
        for (int j = 0; j < n; ++j)
            for (int i = 0; i < n; ++i) {
                const double d = (i - c) * (i - c) + (j - c) * (j - c) + (k - c) * (k - c);
                data[(size_t)(k * n + j) * n + i] = float(100.0 * std::exp(-d / 200.0) - 40.0);
            }
    pMap->setMapFloatArray(data.data(), n, n, n, 0, 1, 2);
    pMap->setMapParams(0, 0, 0, n, n, n);
    pMap->setXtalParams(double(n), double(n), double(n), 90.0, 90.0, 90.0);
}

}  // namespace xtaltest

#endif
