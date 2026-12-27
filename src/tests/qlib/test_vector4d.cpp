#include <gtest/gtest.h>
#include <common.h>
#include "qlib/LScrVector4D.hpp"
#include "qlib/Vector4D.hpp"
#include "qlib/LExceptions.hpp"
#include <cmath>

using qlib::LScrVector4D;
using qlib::Vector4D;

// The three-argument constructor leaves w at zero. dot() and length() run
// over all four components, so w must be zero for a 3D result.
TEST(Vector4DTest, ArithmeticOnAllFourComponents)
{
    const Vector4D a(1.0, 2.0, 3.0, 4.0);
    const Vector4D b(5.0, -6.0, 7.0, 0.5);

    const Vector4D sum = a + b;
    EXPECT_TRUE(sum.equals(Vector4D(6.0, -4.0, 10.0, 4.5)));
    const Vector4D diff = a - b;
    EXPECT_TRUE(diff.equals(Vector4D(-4.0, 8.0, -4.0, 3.5)));

    EXPECT_DOUBLE_EQ(a.dot(b), 5.0 - 12.0 + 21.0 + 2.0);
    EXPECT_DOUBLE_EQ(Vector4D(1.0, 2.0, 2.0, 4.0).length(), 5.0);

    const Vector4D v3(2.0, -3.0, 6.0);
    EXPECT_DOUBLE_EQ(v3.w(), 0.0);
    EXPECT_DOUBLE_EQ(v3.length(), 7.0);
    EXPECT_TRUE(v3.normalize().equals(Vector4D(2.0 / 7.0, -3.0 / 7.0, 6.0 / 7.0)));

    // the script-visible forms
    const LScrVector4D s(a);
    EXPECT_TRUE(s.scale(2.0).equals(Vector4D(2.0, 4.0, 6.0, 8.0)));
    EXPECT_TRUE(s.divideScr(2.0).equals(Vector4D(0.5, 1.0, 1.5, 2.0)));
    const double len = std::sqrt(30.0);
    EXPECT_TRUE(s.normalizeScr().equals(Vector4D(1.0 / len, 2.0 / len, 3.0 / len, 4.0 / len)));
}

// set() with three values leaves w as it is.
TEST(Vector4DTest, SetOfThreeComponentsKeepsW)
{
    Vector4D v(1.0, 2.0, 3.0, 4.0);
    v.set(10.0, 20.0, 30.0);
    EXPECT_TRUE(v.equals(Vector4D(10.0, 20.0, 30.0, 4.0)));
}

// equals() and isZero() look at all four components, each within 1e-8.
TEST(Vector4DTest, EqualsAndIsZeroCompareFourComponentsWithinATolerance)
{
    const Vector4D v(1.0, 2.0, 3.0, 4.0);
    EXPECT_TRUE(v.equals(Vector4D(1.0, 2.0, 3.0, 4.0 + 1e-10)));
    EXPECT_FALSE(v.equals(Vector4D(1.0, 2.0, 3.0, 5.0)));

    EXPECT_TRUE(Vector4D(1e-10, 2e-10, 3e-10, 4e-10).isZero());
    EXPECT_FALSE(Vector4D(1e-6, 0.0, 0.0, 0.0).isZero());
    EXPECT_FALSE(Vector4D(0.0, 0.0, 0.0, 1.0).isZero());
}

TEST(Vector4DTest, Cross)
{
    const Vector4D a(1.0, 2.0, 3.0);
    const Vector4D b(-4.0, 5.0, 6.0);
    const Vector4D c = a.cross(b);
    EXPECT_DOUBLE_EQ(c.x(), -3.0);
    EXPECT_DOUBLE_EQ(c.y(), -18.0);
    EXPECT_DOUBLE_EQ(c.z(), 13.0);
    // anticommutative
    EXPECT_TRUE(b.cross(a).equals(Vector4D(3.0, 18.0, -13.0)));
    // w takes no part, and is zero in the result
    EXPECT_TRUE(Vector4D(1.0, 2.0, 3.0, 4.0).cross(Vector4D(1.0, 1.0, 1.0, 1.0))
                    .equals(Vector4D(-1.0, 2.0, -1.0, 0.0)));
}

TEST(Vector4DTest, IsZero3D)
{
    EXPECT_TRUE(Vector4D().isZero3D());
    EXPECT_FALSE(Vector4D(1.0, 0.0, 0.0).isZero3D());
    // w != 0 but xyz == 0 => still zero3D
    EXPECT_TRUE(Vector4D(0.0, 0.0, 0.0, 5.0).isZero3D());
}

// The angle between two vectors in radians, whatever their lengths; the
// member and the static form agree.
TEST(Vector4DTest, Angle)
{
    const Vector4D a(2.0, 0.0, 0.0);
    const Vector4D b(3.0, 3.0, 0.0);
    EXPECT_NEAR(a.angle(b), M_PI / 4.0, 1e-10);
    EXPECT_NEAR(Vector4D::angle(b, a), M_PI / 4.0, 1e-10);
    EXPECT_NEAR(Vector4D::angle(a, Vector4D(0.0, 0.0, -5.0)), M_PI / 2.0, 1e-10);
    EXPECT_NEAR(Vector4D::angle(a, a), 0.0, 1e-10);
}

TEST(Vector4DTest, TorsionZero)
{
    // Cis configuration: atoms on same side => torsion = 0
    // i=(-1,1,0), j=(0,0,0), k=(1,0,0), l=(2,1,0)
    Vector4D i(-1.0, 1.0, 0.0);
    Vector4D j(0.0, 0.0, 0.0);
    Vector4D k(1.0, 0.0, 0.0);
    Vector4D l(2.0, 1.0, 0.0);
    EXPECT_NEAR(Vector4D::torsion(i, j, k, l), 0.0, 1e-10);
}

TEST(Vector4DTest, TorsionPi)
{
    // Trans configuration: atoms on opposite sides => torsion = pi
    // i=(-1,1,0), j=(0,0,0), k=(1,0,0), l=(2,-1,0)
    Vector4D i(-1.0, 1.0, 0.0);
    Vector4D j(0.0, 0.0, 0.0);
    Vector4D k(1.0, 0.0, 0.0);
    Vector4D l(2.0, -1.0, 0.0);
    EXPECT_NEAR(std::abs(Vector4D::torsion(i, j, k, l)), M_PI, 1e-10);
}

// The sign follows the usual chemical convention: looking from j to k, the
// torsion is positive when the far bond k-l is clockwise from the near bond
// j-i.
TEST(Vector4DTest, TorsionSign)
{
    const Vector4D i(1.0, 0.0, -1.0);
    const Vector4D j(0.0, 0.0, 0.0);
    const Vector4D k(0.0, 0.0, 1.0);
    EXPECT_NEAR(Vector4D::torsion(i, j, k, Vector4D(0.0, 1.0, 2.0)), M_PI / 2.0, 1e-10);
    EXPECT_NEAR(Vector4D::torsion(i, j, k, Vector4D(0.0, -1.0, 2.0)), -M_PI / 2.0, 1e-10);
    EXPECT_NEAR(Vector4D::torsion(i, j, k, Vector4D(1.0, 1.0, 2.0)), M_PI / 4.0, 1e-10);
}

TEST(Vector4DTest, TorsionDegenerateThrows)
{
    // Identical consecutive points => torsion throws
    Vector4D p(0.0, 0.0, 0.0);
    Vector4D q(1.0, 0.0, 0.0);
    EXPECT_THROW(Vector4D::torsion(p, p, q, q), qlib::RuntimeException);
}

// The four points may meet at right angles; only a straight i-j-k or
// j-k-l has no dihedral. (The guard used to refuse a right angle and let
// a straight line through.)
TEST(Vector4DTest, TorsionAcceptsRightAnglesAndRefusesStraightLines)
{
    const Vector4D j(0.0, 0.0, 0.0);
    const Vector4D k(0.0, 0.0, 1.0);
    EXPECT_NEAR(Vector4D::torsion(Vector4D(1.0, 0.0, 0.0), j, k, Vector4D(0.0, 1.0, 1.0)),
                M_PI / 2.0, 1e-10);

    EXPECT_THROW(Vector4D::torsion(Vector4D(0.0, 0.0, -1.0), j, k, Vector4D(0.0, 1.0, 1.0)),
                 qlib::RuntimeException);
    EXPECT_THROW(Vector4D::torsion(Vector4D(1.0, 0.0, 0.0), j, k, Vector4D(0.0, 0.0, 2.0)),
                 qlib::RuntimeException);
}
