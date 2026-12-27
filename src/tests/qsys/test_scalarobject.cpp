#include <gtest/gtest.h>
#include <common.h>
#include "qsys/ScalarObject.hpp"
#include <qlib/Vector4D.hpp>

using qlib::Vector4D;

namespace {

// Concrete ScalarObject: a 4x4x4 grid whose value is the column index, so
// each of the values 0, 1, 2 and 3 occurs 16 times.
class ColumnScalarObject : public qsys::ScalarObject {
public:
    // Grid dimensions
    int getColNo() const override { return 4; }
    int getRowNo() const override { return 4; }
    int getSecNo() const override { return 4; }
    int getStartCol() const override { return 0; }
    int getStartRow() const override { return 0; }
    int getStartSec() const override { return 0; }
    double getColGridSize() const override { return 1.0; }
    double getRowGridSize() const override { return 1.0; }
    double getSecGridSize() const override { return 1.0; }

    // Density stats; the range leaves half a unit around the samples
    double getMinDensity() const override { return -0.5; }
    double getMaxDensity() const override { return 3.5; }
    double getMeanDensity() const override { return 1.5; }
    double getRmsdDensity() const override { return 1.0; }
    double getLevelBase() const override { return 0.0; }
    double getLevelStep() const override { return 0.1; }

    // Geometry
    Vector4D getCenter() const override { return Vector4D(2.0, 2.0, 2.0); }
    Vector4D getOrigin() const override { return Vector4D(0.0, 0.0, 0.0); }

    // Value access
    double getValueAt(const Vector4D &) const override { return 1.0; }
    bool isInRange(const Vector4D &) const override { return true; }
    bool isInBoundary(int i, int j, int k) const override
    {
        return i >= 0 && i < 4 && j >= 0 && j < 4 && k >= 0 && k < 4;
    }
    unsigned char atByte(int, int, int) const override { return 128; }
    double atFloat(int i, int, int) const override { return double(i); }
    Vector4D convToOrth(const Vector4D &idx) const override { return idx; }
};

}  // namespace

// The histogram is counted once in fine bins (rmsd/1000 wide) and rebinned
// for each request: every sample must land in the requested bin that covers
// its value, whatever the bin count asked for.
TEST(ScalarObjectTest, HistogramCountsTheSamplesInTheRequestedBins)
{
    ColumnScalarObject obj;

    EXPECT_EQ(obj.getHistogramJSON(-0.5, 3.5, 4),
              "{\"min\":-0.500000,\n\"max\":3.500000,\n\"nbin\":4,\n\"nmax\":16.000000,\n"
              "\"sig\":1.000000,\n"
              "\"histo\":[16.000000,16.000000,16.000000,16.000000]}\n");

    // a second request rebins the same base histogram
    EXPECT_EQ(obj.getHistogramJSON(-0.5, 3.5, 2),
              "{\"min\":-0.500000,\n\"max\":3.500000,\n\"nbin\":2,\n\"nmax\":32.000000,\n"
              "\"sig\":1.000000,\n"
              "\"histo\":[32.000000,32.000000]}\n");
}

namespace {

// The same grid with the density range equal to the range of the samples,
// as a real map reports it.
class TightRangeScalarObject : public ColumnScalarObject {
public:
    double getMinDensity() const override { return 0.0; }
    double getMaxDensity() const override { return 3.0; }
};

}  // namespace

// A sample equal to the maximum is on the upper edge of the last bin and
// is counted there. (The voxels holding the maximum used to be left out.)
TEST(ScalarObjectTest, HistogramCountsTheSamplesAtTheMaximum)
{
    TightRangeScalarObject obj;
    const qlib::LString json = obj.getHistogramJSON(0.0, 3.0, 3);
    EXPECT_NE(json.indexOf("\"histo\":[16.000000,16.000000,32.000000]"), -1) << json.c_str();
}
