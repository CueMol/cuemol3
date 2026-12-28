// -*-Mode: C++;-*-
//
// Structure factors -> density map (MTZ2MapReader, MmcifMapReader, MapFFT).
// The expected density is the Fourier synthesis written out in the test:
//
//   rho(x) = 1/V sum_h 2 F(h) cos(2 pi h.x - phi(h))
//
// one term per Friedel pair, x in fractional coordinates. The MTZ images are
// built in memory in the layout the CCP4 programs write: an 80-byte header,
// the reflections as rows of float32, then 80-character records.
//

#include <gtest/gtest.h>
#include <common.h>
#include <qlib/LExceptions.hpp>
#include <qlib/StringStream.hpp>
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <limits>
#include <string>
#include <vector>
#include "xtal/DensityMap.hpp"
#include "xtal/MTZ2MapReader.hpp"
#include "xtal/MmcifMapReader.hpp"

using qlib::LString;
using qlib::StrInStream;
using xtal::DensityMap;
using xtal::MmcifMapReader;
using xtal::MTZ2MapReader;

namespace {

struct Cell
{
    double a, b, c, alpha, beta, gamma;
};

struct Refl
{
    int h, k, l;
    double f, phi;  // phi in degrees
};

struct Column
{
    const char *name;
    char type;
    std::vector<float> values;  // one per reflection
};

struct MtzSpec
{
    Cell cell;
    int nsg;
    const char *syminf;  // the SYMINF record
    double dmin;         // high resolution limit of the RESO record
    std::vector<Refl> refls;
    std::vector<Column> columns;  // after H K L
};

const char *const kSyminfP1 = "SYMINF   1  1 P     1                 'P 1' PG1";
const char *const kSyminfP212121 =
    "SYMINF   4  4 P    19          'P 21 21 21' PG222";
const char *const kSyminfP31 = "SYMINF   3  3 P   144                'P 31' PG3";

const double kDmax = 20.0;  // low resolution limit written to every image

std::string makeMtz(const MtzSpec &sp)
{
    std::string body;
    auto putF = [&](float v) { body.append(reinterpret_cast<const char *>(&v), 4); };
    for (size_t i = 0; i < sp.refls.size(); ++i) {
        putF(float(sp.refls[i].h));
        putF(float(sp.refls[i].k));
        putF(float(sp.refls[i].l));
        for (const Column &col : sp.columns) putF(col.values[i]);
    }

    std::string buf = "MTZ ";
    // 1-based word position of the first footer record
    const uint32_t nhdrst = uint32_t(20 + body.size() / 4 + 1);
    buf.append(reinterpret_cast<const char *>(&nhdrst), 4);
    const char machine[4] = {0x44, 0x41, 0, 0};  // little endian IEEE
    buf.append(machine, 4);
    buf.resize(80, '\0');
    buf += body;

    auto record = [&](std::string s) {
        s.resize(80, ' ');
        buf += s;
    };
    char s[128];
    record("VERS MTZ:V1.1");
    record("TITLE test");
    std::snprintf(s, sizeof(s), "NCOL %8d %12d %8d", int(3 + sp.columns.size()),
                  int(sp.refls.size()), 0);
    record(s);
    record(sp.syminf);
    std::snprintf(s, sizeof(s), "RESO %.10f   %.10f", 1.0 / (kDmax * kDmax),
                  1.0 / (sp.dmin * sp.dmin));
    record(s);
    auto column = [&](const char *name, char type) {
        std::snprintf(s, sizeof(s), "COLUMN %-30s %c %17.4f %17.4f %4d", name, type, 0.0,
                      1.0, 1);
        record(s);
    };
    column("H", 'H');
    column("K", 'H');
    column("L", 'H');
    for (const Column &col : sp.columns) column(col.name, col.type);
    record("NDIF        1");
    std::snprintf(s, sizeof(s), "DCELL %8d %10.4f%10.4f%10.4f%10.4f%10.4f%10.4f", 1,
                  sp.cell.a, sp.cell.b, sp.cell.c, sp.cell.alpha, sp.cell.beta,
                  sp.cell.gamma);
    record(s);
    record("END");
    return buf;
}

/// Put `with` in place of the 80-character record that starts with `key`
void replaceRecord(std::string &image, const std::string &key, std::string with)
{
    for (size_t pos = 80; pos + 80 <= image.size(); pos += 4) {
        if (image.compare(pos, key.size(), key) != 0) continue;
        with.resize(80, ' ');
        image.replace(pos, 80, with);
        return;
    }
    FAIL() << "no record " << key;
}

/// FWT / PHWT columns of the reflections
std::vector<Column> mapCoeffColumns(const std::vector<Refl> &refls)
{
    Column f = {"FWT", 'F', {}}, p = {"PHWT", 'P', {}};
    for (const Refl &r : refls) {
        f.values.push_back(float(r.f));
        p.values.push_back(float(r.phi));
    }
    return {f, p};
}

/// The object owns the map; the raw pointer is for the tests' convenience
struct MapHolder
{
    DensityMap *pMap;
    qsys::ObjectPtr pObj;
    MapHolder() : pMap(MB_NEW DensityMap()), pObj(pMap) {}
};

void readMap(qsys::ObjReader &reader, const std::string &image, const MapHolder &m)
{
    reader.attach(m.pObj);
    StrInStream ins(image.data(), int(image.size()));
    EXPECT_TRUE(reader.read(ins));
    reader.detach();
}

double sample(const DensityMap *pMap, int i, int j, int k)
{
    // the float samples: atFloat() has the 8-bit display precision
    return pMap->getFloatMap().at(i, j, k);
}

/// 2 F cos(2 pi h.x - phi) summed over the reflections
double synthesis(const std::vector<Refl> &refls, double x, double y, double z)
{
    double rho = 0.0;
    for (const Refl &r : refls)
        rho += 2.0 * r.f *
               std::cos(2.0 * M_PI * (r.h * x + r.k * y + r.l * z) - r.phi * M_PI / 180.0);
    return rho;
}

const Cell kCell = {13.0, 11.0, 17.0, 90.0, 90.0, 90.0};

// Indices of either sign, an l = 0 reflection (both Friedel mates lie in the
// stored half of the transform) and an axial one.
const std::vector<Refl> kRefls = {
    {1, 2, 3, 100.0, 40.0},
    {2, -1, -3, 60.0, -75.0},
    {-1, 3, 0, 80.0, 130.0},
    {0, 0, 2, 50.0, 200.0},
};

}  // namespace

// Every sample is the Fourier synthesis at (i/na, j/nb, k/nc), in e/A^3 for
// an orthogonal cell. A reflection without a value (NaN) adds nothing.
TEST(StructureFactorMap, MtzMapIsTheFourierSynthesis)
{
    std::vector<Refl> refls = kRefls;
    const double nan = std::numeric_limits<double>::quiet_NaN();
    refls.push_back({4, 0, 0, nan, nan});

    MapHolder m;
    MTZ2MapReader reader;
    readMap(reader, makeMtz({kCell, 1, kSyminfP1, 3.0, refls, mapCoeffColumns(refls)}), m);
    const DensityMap *pMap = m.pMap;
    ASSERT_TRUE(pMap->hasFloatMap());

    const int na = pMap->getColNo(), nb = pMap->getRowNo(), nc = pMap->getSecNo();
    // the map covers one unit cell from the origin
    EXPECT_EQ(pMap->getStartCol(), 0);
    EXPECT_EQ(pMap->getStartRow(), 0);
    EXPECT_EQ(pMap->getStartSec(), 0);
    EXPECT_EQ(pMap->getColInterval(), na);
    EXPECT_EQ(pMap->getRowInterval(), nb);
    EXPECT_EQ(pMap->getSecInterval(), nc);
    EXPECT_NEAR(pMap->getXtalInfo().b(), 11.0, 1e-4);

    const double vol = kCell.a * kCell.b * kCell.c;
    for (int k = 0; k < nc; ++k)
        for (int j = 0; j < nb; ++j)
            for (int i = 0; i < na; ++i)
                ASSERT_NEAR(sample(pMap, i, j, k),
                            synthesis(kRefls, double(i) / na, double(j) / nb,
                                      double(k) / nc) / vol,
                            1e-5)
                    << "at " << i << "," << j << "," << k;
}

// The points per axis are the whole number of resolution * gridsize steps in
// the cell edge, raised to the next number with the factors 2, 3 and 5 only
// (and even along c). The resolution is the RESO limit of the file unless set.
TEST(StructureFactorMap, GridFollowsResolutionAndGridSize)
{
    const std::string image =
        makeMtz({kCell, 1, kSyminfP1, 3.0, kRefls, mapCoeffColumns(kRefls)});
    const struct
    {
        double resolution, gridsize;  // < 0: left as they are
        int na, nb, nc;
    } rows[] = {
        // spacing 3 * 0.33 = 0.99: 13.1, 11.1, 17.2 points -> 13, 11, 17
        {-1.0, -1.0, 15, 12, 18},
        // spacing 2 * 0.25 = 0.5: 26, 22, 34 points
        {2.0, 0.25, 27, 24, 36},
    };
    for (const auto &row : rows) {
        MapHolder m;
        MTZ2MapReader reader;
        if (row.resolution > 0.0) {
            ASSERT_TRUE(reader.setPropReal("resolution", row.resolution));
            ASSERT_TRUE(reader.setPropReal("gridsize", row.gridsize));
        }
        readMap(reader, image, m);
        EXPECT_EQ(m.pMap->getColNo(), row.na);
        EXPECT_EQ(m.pMap->getRowNo(), row.nb);
        EXPECT_EQ(m.pMap->getSecNo(), row.nc);
    }
}

// The file holds one reflection of the asymmetric unit; the map has the
// whole symmetry: it is the sum of the P1 synthesis over the operators, and
// symmetry-related grid points have the same value. P31 has operators whose
// matrix is not its own inverse transpose, so that the reciprocal-space
// operator differs from the real-space one.
TEST(StructureFactorMap, SpaceGroupSymmetryIsExpanded)
{
    struct Op
    {
        int r[3][3];
        double t[3];
    };
    const struct
    {
        const char *name;
        Cell cell;
        int nsg;
        const char *syminf;
        std::vector<Op> ops;
    } rows[] = {
        {"P212121",
         {12.0, 11.0, 17.0, 90.0, 90.0, 90.0},
         19,
         kSyminfP212121,
         {{{{1, 0, 0}, {0, 1, 0}, {0, 0, 1}}, {0, 0, 0}},
          {{{-1, 0, 0}, {0, -1, 0}, {0, 0, 1}}, {0.5, 0, 0.5}},
          {{{-1, 0, 0}, {0, 1, 0}, {0, 0, -1}}, {0, 0.5, 0.5}},
          {{{1, 0, 0}, {0, -1, 0}, {0, 0, -1}}, {0.5, 0.5, 0}}}},
        {"P31",
         {12.0, 12.0, 17.0, 90.0, 90.0, 120.0},
         144,
         kSyminfP31,
         {{{{1, 0, 0}, {0, 1, 0}, {0, 0, 1}}, {0, 0, 0}},
          {{{0, -1, 0}, {1, -1, 0}, {0, 0, 1}}, {0, 0, 1.0 / 3.0}},
          {{{-1, 1, 0}, {-1, 0, 0}, {0, 0, 1}}, {0, 0, 2.0 / 3.0}}}},
    };
    const std::vector<Refl> refls = {{1, 2, 3, 100.0, 40.0}};

    for (const auto &row : rows) {
        SCOPED_TRACE(row.name);
        MapHolder m;
        MTZ2MapReader reader;
        readMap(reader,
                makeMtz({row.cell, row.nsg, row.syminf, 3.0, refls, mapCoeffColumns(refls)}),
                m);
        const DensityMap *pMap = m.pMap;
        EXPECT_EQ(pMap->getXtalInfo().getSG(), row.nsg);
        const int n[3] = {pMap->getColNo(), pMap->getRowNo(), pMap->getSecNo()};
        // the translations of both groups are whole grid steps
        ASSERT_EQ(n[0], 12);
        ASSERT_EQ(n[1], 12);
        ASSERT_EQ(n[2], 18);

        const double cosg = std::cos(row.cell.gamma * M_PI / 180.0);
        const double vol =
            row.cell.a * row.cell.b * row.cell.c * std::sqrt(1.0 - cosg * cosg);
        for (int k = 0; k < n[2]; ++k)
            for (int j = 0; j < n[1]; ++j)
                for (int i = 0; i < n[0]; ++i) {
                    const int g[3] = {i, j, k};
                    const double rho = sample(pMap, i, j, k);
                    double sum = 0.0;
                    for (const Op &op : row.ops) {
                        double x[3];
                        int ig[3];
                        for (int a = 0; a < 3; ++a) {
                            x[a] = op.t[a];
                            ig[a] = int(std::lround(op.t[a] * n[a]));
                            for (int b = 0; b < 3; ++b) {
                                x[a] += op.r[a][b] * double(g[b]) / n[b];
                                ig[a] += op.r[a][b] * g[b];  // n[0] == n[1]
                            }
                            ig[a] = ((ig[a] % n[a]) + n[a]) % n[a];
                        }
                        sum += synthesis(refls, x[0], x[1], x[2]);
                        ASSERT_NEAR(sample(pMap, ig[0], ig[1], ig[2]), rho, 1e-5)
                            << "at " << i << "," << j << "," << k;
                    }
                    ASSERT_NEAR(rho, sum / vol, 1e-5)
                        << "at " << i << "," << j << "," << k;
                }
    }
}

// The cell of the CELL record serves a file without DCELL, and a file with
// neither is refused. Without RESO the range is reported as 0 and the grid
// follows the largest indices.
TEST(StructureFactorMap, MtzWithoutTheUsualRecords)
{
    const std::string full =
        makeMtz({kCell, 1, kSyminfP1, 3.0, kRefls, mapCoeffColumns(kRefls)});
    {
        std::string image = full;
        replaceRecord(image, "DCELL", "CELL    14.0000   11.0000   17.0000   90.0000   90.0000   90.0000");
        MapHolder m;
        MTZ2MapReader reader;
        readMap(reader, image, m);
        EXPECT_NEAR(m.pMap->getXtalInfo().a(), 14.0, 1e-4);
        EXPECT_NEAR(m.pMap->getXtalInfo().gamma(), 90.0, 1e-4);
    }
    {
        std::string image = full;
        replaceRecord(image, "DCELL", "");
        MapHolder m;
        MTZ2MapReader reader;
        reader.attach(m.pObj);
        StrInStream ins(image.data(), int(image.size()));
        EXPECT_THROW(reader.read(ins), qlib::FileFormatException);
        reader.detach();
    }
    {
        std::string image = full;
        replaceRecord(image, "RESO", "");
        MapHolder m;
        MTZ2MapReader reader;
        readMap(reader, image, m);
        double v = -1.0;
        ASSERT_TRUE(reader.getPropReal("min_res", v));
        EXPECT_EQ(v, 0.0);
        ASSERT_TRUE(reader.getPropReal("max_res", v));
        EXPECT_EQ(v, 0.0);
        EXPECT_EQ(m.pMap->getRowNo(), 9);  // as in the mmCIF test below
    }
}

// Which columns are mapped: those named by the clmn_* properties (weight
// applied to the amplitude, no phases = all zero), else the map coefficients
// of PHENIX, REFMAC and SIGMAA in this order; observed amplitudes are never
// taken by a guess. One reflection, with a different amplitude and phase in
// each column, tells the columns apart.
TEST(StructureFactorMap, ColumnSelection)
{
    const Column c2fofc = {"2FOFCWT", 'F', {10.0f}}, cph2fofc = {"PH2FOFCWT", 'P', {10.0f}};
    const Column cfwt = {"FWT", 'F', {20.0f}}, cphwt = {"PHWT", 'P', {50.0f}};
    const Column cfp = {"FP", 'F', {40.0f}}, cphic = {"PHIC", 'P', {100.0f}};
    const Column cfom = {"FOM", 'W', {0.25f}};
    const struct
    {
        const char *what;
        std::vector<Column> columns;
        const char *f, *phi, *wt;  // clmn_* properties
        double expF, expPhi;       // expF < 0: no column to map
    } rows[] = {
        {"phenix first", {cfp, cfwt, cphwt, c2fofc, cph2fofc}, "", "", "", 10.0, 10.0},
        {"refmac", {cfp, cphic, cfwt, cphwt}, "", "", "", 20.0, 50.0},
        {"sigmaa", {cfp, cphic, cfwt}, "", "", "", 20.0, 100.0},
        {"observed only", {cfp, cphic, cfom}, "", "", "", -1.0, 0.0},
        {"named", {cfp, cphic, cfom, cfwt, cphwt}, "FP", "PHIC", "FOM", 10.0, 100.0},
        {"named, no phases", {cfp, cphic, cfom, cfwt, cphwt}, "FP", "", "", 40.0, 0.0},
    };
    for (const auto &row : rows) {
        SCOPED_TRACE(row.what);
        const std::string image =
            makeMtz({kCell, 1, kSyminfP1, 3.0, {{1, 2, 3, 0.0, 0.0}}, row.columns});
        MapHolder m;
        MTZ2MapReader reader;
        ASSERT_TRUE(reader.setPropStr("clmn_F", row.f));
        ASSERT_TRUE(reader.setPropStr("clmn_PHI", row.phi));
        ASSERT_TRUE(reader.setPropStr("clmn_WT", row.wt));
        if (row.expF < 0.0) {
            reader.attach(m.pObj);
            StrInStream ins(image.data(), int(image.size()));
            EXPECT_THROW(reader.read(ins), qlib::FileFormatException);
            reader.detach();
            continue;
        }
        readMap(reader, image, m);
        const std::vector<Refl> exp = {{1, 2, 3, row.expF, row.expPhi}};
        const double vol = kCell.a * kCell.b * kCell.c;
        // two points 60 degrees of the wave apart fix amplitude and phase
        ASSERT_EQ(m.pMap->getRowNo(), 12);
        EXPECT_NEAR(sample(m.pMap, 0, 0, 0), synthesis(exp, 0, 0, 0) / vol, 1e-6);
        EXPECT_NEAR(sample(m.pMap, 0, 1, 0), synthesis(exp, 0, 1.0 / 12.0, 0) / vol, 1e-6);
    }
}

// What the MTZ options of the file-open dialog read: a JSON array with
// "name" and "type" for each column, and the resolution range, which the
// same call leaves in the reader.
TEST(StructureFactorMap, ColumnInfoForTheOpenDialog)
{
    const std::string image =
        makeMtz({kCell, 1, kSyminfP1, 2.5, kRefls, mapCoeffColumns(kRefls)});
    const std::filesystem::path path =
        std::filesystem::temp_directory_path() / "cuemol_mtz_column_info_test.mtz";
    {
        std::ofstream ofs(path, std::ios::binary);
        ofs.write(image.data(), std::streamsize(image.size()));
    }

    MTZ2MapReader reader;
    reader.setPath(LString(path.string().c_str()));
    const std::string json = reader.getColumnInfoJSON().c_str();
    std::error_code ec;
    std::filesystem::remove(path, ec);

    // nid is the position in the file; the array is ordered by name
    EXPECT_EQ(json,
              "[{\"nid\":3, \"name\": \"FWT\", \"type\": \"F\"},"
              "{\"nid\":0, \"name\": \"H\", \"type\": \"H\"},"
              "{\"nid\":1, \"name\": \"K\", \"type\": \"H\"},"
              "{\"nid\":2, \"name\": \"L\", \"type\": \"H\"},"
              "{\"nid\":4, \"name\": \"PHWT\", \"type\": \"P\"}]");

    double v = 0.0;
    ASSERT_TRUE(reader.getPropReal("min_res", v));
    EXPECT_NEAR(v, kDmax, 1e-4);
    ASSERT_TRUE(reader.getPropReal("max_res", v));
    EXPECT_NEAR(v, 2.5, 1e-4);
    ASSERT_TRUE(reader.getPropReal("resolution", v));
    EXPECT_NEAR(v, 2.5, 1e-4);
}

// The same reflections as mmCIF and as MTZ give the same map. The items of
// the loop are found by name, and a reflection without a value ("?") is
// left out.
TEST(StructureFactorMap, MmcifGivesTheMapOfTheEquivalentMtz)
{
    std::string cif =
        "data_test\n"
        "#\n"
        "_cell.length_a      13.000\n"
        "_cell.length_b      11.000\n"
        "_cell.length_c      17.000\n"
        "_cell.angle_alpha   90.000\n"
        "_cell.angle_beta    90.000\n"
        "_cell.angle_gamma   90.000\n"
        "#\n"
        "_symmetry.entry_id                 test\n"
        "_symmetry.space_group_name_H-M     'P 21 21 21'\n"
        "_symmetry.Int_Tables_number        19\n"
        "#\n"
        "loop_\n"
        "_refln.status\n"
        "_refln.pdbx_PHWT\n"
        "_refln.pdbx_FWT\n"
        "_refln.index_l\n"
        "_refln.index_k\n"
        "_refln.index_h\n";
    char s[128];
    for (const Refl &r : kRefls) {
        std::snprintf(s, sizeof(s), "o %.2f %.2f %d %d %d\n", r.phi, r.f, r.l, r.k, r.h);
        cif += s;
    }
    cif += "x ? ? 0 0 4\n#\n";

    MapHolder mtz, mm, mmAuto;
    MTZ2MapReader mtzReader;
    readMap(mtzReader,
            makeMtz({kCell, 19, kSyminfP212121, 3.0, kRefls, mapCoeffColumns(kRefls)}), mtz);
    MmcifMapReader cifReader;
    cifReader.setResoln(3.0);
    readMap(cifReader, cif, mm);

    EXPECT_EQ(mm.pMap->getXtalInfo().getSG(), 19);
    EXPECT_NEAR(mm.pMap->getXtalInfo().c(), 17.0, 1e-6);
    const int na = mtz.pMap->getColNo(), nb = mtz.pMap->getRowNo(), nc = mtz.pMap->getSecNo();
    ASSERT_EQ(mm.pMap->getColNo(), na);
    ASSERT_EQ(mm.pMap->getRowNo(), nb);
    ASSERT_EQ(mm.pMap->getSecNo(), nc);
    EXPECT_GT(mtz.pMap->getMaxDensity(), 0.0);
    for (int k = 0; k < nc; ++k)
        for (int j = 0; j < nb; ++j)
            for (int i = 0; i < na; ++i)
                ASSERT_NEAR(sample(mm.pMap, i, j, k), sample(mtz.pMap, i, j, k), 1e-6)
                    << "at " << i << "," << j << "," << k;

    // The number of the space group is optional: its name says the same.
    std::string named = cif;
    const std::string number = "_symmetry.Int_Tables_number        19\n";
    named.erase(named.find(number), number.size());
    MapHolder mmNamed;
    MmcifMapReader namedReader;
    readMap(namedReader, named, mmNamed);
    EXPECT_EQ(mmNamed.pMap->getXtalInfo().getSG(), 19);

    // mmCIF has no resolution record: by default the spacing is a third of
    // the finest index period, here b/3 / 3 = 1.222 A (10.6, 9, 13.9 points)
    MmcifMapReader autoReader;
    readMap(autoReader, cif, mmAuto);
    EXPECT_EQ(mmAuto.pMap->getColNo(), 10);
    EXPECT_EQ(mmAuto.pMap->getRowNo(), 9);
    EXPECT_EQ(mmAuto.pMap->getSecNo(), 16);
}
