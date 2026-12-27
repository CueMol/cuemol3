#include <gtest/gtest.h>
#include <common.h>
#include "qlib/LScrMatrix4D.hpp"
#include "qlib/LExceptions.hpp"

#include <memory>

using qlib::LScrMatrix4D;
using qlib::LScrVector4D;
using qlib::LString;
using qlib::Matrix4D;

namespace {

/// Element (i, j) of the matrix counting() makes: 1..16, row by row.
double count(int i, int j)
{
    return (i - 1) * 4 + j;
}

LScrMatrix4D counting()
{
    LScrMatrix4D m;
    for (int i = 1; i <= 4; ++i)
        for (int j = 1; j <= 4; ++j) m.setAt(i, j, count(i, j));
    return m;
}

}  // namespace

// The identity has its own text form, read in any case.
TEST(LScrMatrix4D, IdentityIsWrittenAndReadByName)
{
    LScrMatrix4D m;
    EXPECT_TRUE(m.toString().equals("(identity)"));

    std::unique_ptr<LScrMatrix4D> pM(LScrMatrix4D::fromStringS("(IDENTITY)"));
    ASSERT_NE(pM, nullptr);
    EXPECT_TRUE(pM->isIdent());
}

// Any other matrix is its 16 elements in column-major order (the second
// number is row 2 of column 1), each written with seven decimals.
TEST(LScrMatrix4D, TextFormIsSixteenElementsInColumnMajorOrder)
{
    std::unique_ptr<LScrMatrix4D> pM(
        LScrMatrix4D::fromStringS("(0.5,1,1.5,2,2.5,3,3.5,4,4.5,5,5.5,6,6.5,7,7.5,8)"));
    ASSERT_NE(pM, nullptr);
    for (int col = 1; col <= 4; ++col)
        for (int row = 1; row <= 4; ++row)
            EXPECT_DOUBLE_EQ(pM->getAt(row, col), 0.5 * ((col - 1) * 4 + row))
                << "row " << row << ", column " << col;

    const LString s = pM->toString();
    EXPECT_STREQ(s.c_str(),
                 "(0.5000000,1.0000000,1.5000000,2.0000000,2.5000000,3.0000000,3.5000000,4.0000000,"
                 "4.5000000,5.0000000,5.5000000,6.0000000,6.5000000,7.0000000,7.5000000,8.0000000)");

    std::unique_ptr<LScrMatrix4D> pBack(LScrMatrix4D::fromStringS(s));
    ASSERT_NE(pBack, nullptr);
    EXPECT_TRUE(pBack->equals(*pM));
}

TEST(LScrMatrix4D, FromStringRejectsMalformedText)
{
    // 15 elements
    EXPECT_THROW(LScrMatrix4D::fromStringS("(1,2,3,4,5,6,7,8,9,10,11,12,13,14,15)"),
                 qlib::RuntimeException);
    // an element that is not a number
    EXPECT_THROW(LScrMatrix4D::fromStringS("(1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,abc)"),
                 qlib::RuntimeException);
    // no parentheses
    EXPECT_THROW(LScrMatrix4D::fromStringS("1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16"),
                 qlib::RuntimeException);
}

// setAt/getAt/addAt are script-visible with 1-based row/column indices;
// the check used to accept anything up to 16 and wrote past the array.
TEST(LScrMatrix4D, IndicesAboveFourAreRejected)
{
    LScrMatrix4D m;
    m.setAt(4, 4, 2.5);
    EXPECT_DOUBLE_EQ(m.getAt(4, 4), 2.5);

    EXPECT_THROW(m.setAt(5, 1, 1.0), qlib::IndexOutOfBoundsException);
    EXPECT_THROW(m.setAt(16, 16, 1.0), qlib::IndexOutOfBoundsException);
    EXPECT_THROW(m.getAt(1, 5), qlib::IndexOutOfBoundsException);
    EXPECT_THROW(m.addAt(0, 1, 1.0), qlib::IndexOutOfBoundsException);
}

// diag3() returns the eigenvectors of the upper 3x3 block as columns and
// the eigenvalues in row 4, in ascending order. For [[2,1,0],[1,2,0],[0,0,5]]
// the eigenvalues are 1, 3 and 5.
TEST(LScrMatrix4D, Diag3GivesSortedEigenvaluesAndTheirVectors)
{
    LScrMatrix4D m;
    m.setAt(1, 1, 2.0);
    m.setAt(1, 2, 1.0);
    m.setAt(2, 1, 1.0);
    m.setAt(2, 2, 2.0);
    m.setAt(3, 3, 5.0);

    const LScrMatrix4D r = m.diag3();
    const double want[] = {1.0, 3.0, 5.0};
    for (int k = 1; k <= 3; ++k) {
        const double lambda = r.getAt(4, k);
        EXPECT_NEAR(lambda, want[k - 1], 1e-9);

        // column k is a unit eigenvector: M v = lambda v
        double norm2 = 0.0;
        for (int i = 1; i <= 3; ++i) {
            double mv = 0.0;
            for (int j = 1; j <= 3; ++j) mv += m.getAt(i, j) * r.getAt(j, k);
            EXPECT_NEAR(mv, lambda * r.getAt(i, k), 1e-9) << "row " << i << ", vector " << k;
            norm2 += r.getAt(i, k) * r.getAt(i, k);
        }
        EXPECT_NEAR(norm2, 1.0, 1e-9);
    }
}

// setRotate() takes the angle in degrees and turns about an axis through
// the given centre: a quarter turn about +Z through (1, 0, 0) takes
// (2, 0, 0) to (1, -1, 0), and leaves the centre where it is.
TEST(LScrMatrix4D, SetRotateTurnsAboutTheCentreInDegrees)
{
    LScrMatrix4D m;
    m.setRotate(qlib::LScrVector4D(1.0, 0.0, 0.0), qlib::LScrVector4D(0.0, 0.0, 1.0), 90.0);

    qlib::Vector4D p(2.0, 0.0, 0.0);
    m.xform3D(p);
    EXPECT_NEAR(p.x(), 1.0, 1e-10);
    EXPECT_NEAR(p.y(), -1.0, 1e-10);
    EXPECT_NEAR(p.z(), 0.0, 1e-10);

    qlib::Vector4D c(1.0, 0.0, 0.0);
    m.xform3D(c);
    EXPECT_NEAR(c.x(), 1.0, 1e-10);
    EXPECT_NEAR(c.y(), 0.0, 1e-10);
}

// Rows and columns are counted from 1. Setting one leaves the others alone.
TEST(LScrMatrix4D, RowAndColumnAccess)
{
    LScrMatrix4D m = counting();
    EXPECT_TRUE(m.row(2).equals(LScrVector4D(5.0, 6.0, 7.0, 8.0)));
    EXPECT_TRUE(m.col(3).equals(LScrVector4D(3.0, 7.0, 11.0, 15.0)));

    const LScrVector4D v(-1.0, -2.0, -3.0, -4.0);
    LScrMatrix4D r = counting();
    r.setRow(4, v);
    LScrMatrix4D c = counting();
    c.setCol(1, v);
    for (int i = 1; i <= 4; ++i) {
        for (int j = 1; j <= 4; ++j) {
            EXPECT_DOUBLE_EQ(r.getAt(i, j), i == 4 ? -j : count(i, j)) << i << "," << j;
            EXPECT_DOUBLE_EQ(c.getAt(i, j), j == 1 ? -i : count(i, j)) << i << "," << j;
        }
    }
}

// setTranslate() replaces the whole matrix by a pure translation.
TEST(LScrMatrix4D, SetTranslateReplacesTheMatrix)
{
    LScrMatrix4D m = counting();
    m.setTranslate(LScrVector4D(1.0, 2.0, 3.0));
    EXPECT_TRUE(m.equals(Matrix4D::makeTransMat(LScrVector4D(1.0, 2.0, 3.0))));
}

// addAt() accumulates on the element and returns the new value.
TEST(LScrMatrix4D, AddAtAccumulates)
{
    LScrMatrix4D m;
    EXPECT_DOUBLE_EQ(m.addAt(1, 1, 10.0), 11.0);
    m.addAt(2, 3, 42.5);
    EXPECT_DOUBLE_EQ(m.addAt(2, 3, 42.5), 85.0);
    EXPECT_DOUBLE_EQ(m.getAt(2, 3), 85.0);
}

TEST(LScrMatrix4D, ZeroIdentAndEqualsLookAtEveryElement)
{
    LScrMatrix4D m = counting();
    m.setZero();
    EXPECT_TRUE(m.isZero());
    EXPECT_FALSE(m.isIdent());
    m.setAt(4, 1, 1.0);
    EXPECT_FALSE(m.isZero());

    m.setIdent();
    EXPECT_TRUE(m.isIdent());
    EXPECT_FALSE(m.isZero());
    EXPECT_TRUE(m.equals(LScrMatrix4D()));
    m.setAt(4, 1, 1.0);
    EXPECT_FALSE(m.isIdent());
    EXPECT_FALSE(m.equals(LScrMatrix4D()));
}

TEST(LScrMatrix4D, ScaleDivideAddAndSubWorkElementByElement)
{
    const LScrMatrix4D a = counting();
    LScrMatrix4D b;
    for (int i = 1; i <= 4; ++i) b.setAt(i, i, 10.0 * i);

    const LScrMatrix4D scaled = a.scale(2.0);
    const LScrMatrix4D divided = a.divide(2.0);
    const LScrMatrix4D sum = a.add(b);
    const LScrMatrix4D diff = a.sub(b);
    for (int i = 1; i <= 4; ++i) {
        for (int j = 1; j <= 4; ++j) {
            const double x = count(i, j);
            const double y = (i == j) ? 10.0 * i : 0.0;
            EXPECT_DOUBLE_EQ(scaled.getAt(i, j), x * 2.0) << i << "," << j;
            EXPECT_DOUBLE_EQ(divided.getAt(i, j), x / 2.0) << i << "," << j;
            EXPECT_DOUBLE_EQ(sum.getAt(i, j), x + y) << i << "," << j;
            EXPECT_DOUBLE_EQ(diff.getAt(i, j), x - y) << i << "," << j;
        }
    }
}

// Rows and columns are numbered 1 to 4, as the elements are. (An index out
// of range used to read and write other elements, or past the matrix.)
TEST(LScrMatrix4D, RowAndColumnIndexIsChecked)
{
    LScrMatrix4D m;
    const LScrVector4D v(1.0, 2.0, 3.0, 4.0);
    for (int i : {0, 5, 16}) {
        SCOPED_TRACE(i);
        EXPECT_THROW(m.row(i), qlib::IndexOutOfBoundsException);
        EXPECT_THROW(m.col(i), qlib::IndexOutOfBoundsException);
        EXPECT_THROW(m.setRow(i, v), qlib::IndexOutOfBoundsException);
        EXPECT_THROW(m.setCol(i, v), qlib::IndexOutOfBoundsException);
    }
}
