#include <gtest/gtest.h>
#include <common.h>
#include "qlib/Matrix4D.hpp"
#include "qlib/LQuat.hpp"
#include <cmath>

using qlib::Matrix4D;
using qlib::Vector4D;
using qlib::LQuat;

TEST(Matrix4D, DefaultConstructor)
{
    Matrix4D m;
    for (int i = 1; i <= 4; ++i)
        for (int j = 1; j <= 4; ++j)
            EXPECT_DOUBLE_EQ(m.getAt(i, j), (i == j) ? 1.0 : 0.0);
}

TEST(Matrix4D, ElementAccess)
{
    Matrix4D m;
    m.setAt(2, 3, 3.14);
    EXPECT_DOUBLE_EQ(m.getAt(2, 3), 3.14);
    // Other elements unchanged
    EXPECT_DOUBLE_EQ(m.getAt(1, 1), 1.0);
    EXPECT_DOUBLE_EQ(m.getAt(2, 2), 1.0);
}

// A product applies its right factor first. With a rotation and a
// translation the two orders differ, so a swapped or transposed product
// cannot pass. (Rotation about +Z by 90 degrees takes (x, y) to (y, -x)
// in this library's convention; see MakeRotMat_AxisAngle below.)
TEST(Matrix4D, ProductAppliesTheRightFactorFirst)
{
    const Matrix4D rot = Matrix4D::makeRotMat(Vector4D(0.0, 0.0, 1.0), M_PI / 2.0);
    const Matrix4D trans = Matrix4D::makeTransMat(Vector4D(1.0, 2.0, 3.0));

    const Matrix4D rotAfterTrans = rot * trans;
    const Matrix4D transAfterRot = trans * rot;

    Vector4D v(0.0, 0.0, 0.0);
    rotAfterTrans.xform3D(v);  // translate, then rotate
    EXPECT_NEAR(v.x(), 2.0, 1e-10);
    EXPECT_NEAR(v.y(), -1.0, 1e-10);
    EXPECT_NEAR(v.z(), 3.0, 1e-10);

    Vector4D w(0.0, 0.0, 0.0);
    transAfterRot.xform3D(w);  // rotate, then translate
    EXPECT_NEAR(w.x(), 1.0, 1e-10);
    EXPECT_NEAR(w.y(), 2.0, 1e-10);
    EXPECT_NEAR(w.z(), 3.0, 1e-10);

    // mulvec is the same product with a column vector
    const Vector4D r = rotAfterTrans.mulvec(Vector4D(0.0, 0.0, 0.0, 1.0));
    EXPECT_NEAR(r.x(), 2.0, 1e-10);
    EXPECT_NEAR(r.y(), -1.0, 1e-10);
    EXPECT_NEAR(r.w(), 1.0, 1e-10);
}

TEST(Matrix4D, Xform3D)
{
    // Translation by (1,2,3) applied to origin
    Matrix4D m = Matrix4D::makeTransMat(Vector4D(1.0, 2.0, 3.0));
    Vector4D v(0.0, 0.0, 0.0);
    m.xform3D(v);
    EXPECT_DOUBLE_EQ(v.x(), 1.0);
    EXPECT_DOUBLE_EQ(v.y(), 2.0);
    EXPECT_DOUBLE_EQ(v.z(), 3.0);
}

TEST(Matrix4D, MakeRotMat_Quat)
{
    // 90-degree CW rotation around Z axis (code uses transpose convention)
    // LQuat(axis, pi/4) stored as sin*axis, cos -> CW by 90 deg
    // (1,0,0) -> (0,-1,0)
    LQuat q(Vector4D(0.0, 0.0, 1.0), M_PI / 4.0);
    Matrix4D m = Matrix4D::makeRotMat(q);
    Vector4D v(1.0, 0.0, 0.0);
    m.xform3D(v);
    EXPECT_NEAR(v.x(), 0.0, 1e-10);
    EXPECT_NEAR(v.y(), -1.0, 1e-10);
    EXPECT_NEAR(v.z(), 0.0, 1e-10);
}

TEST(Matrix4D, MakeRotMat_AxisAngle)
{
    // 90-degree CW rotation around Z axis: (1,0,0) -> (0,-1,0)
    Matrix4D m = Matrix4D::makeRotMat(Vector4D(0.0, 0.0, 1.0), M_PI / 2.0);
    Vector4D v(1.0, 0.0, 0.0);
    m.xform3D(v);
    EXPECT_NEAR(v.x(), 0.0, 1e-10);
    EXPECT_NEAR(v.y(), -1.0, 1e-10);
    EXPECT_NEAR(v.z(), 0.0, 1e-10);
}

TEST(Matrix4D, MakeTransMat)
{
    Matrix4D m = Matrix4D::makeTransMat(Vector4D(5.0, 6.0, 7.0));
    EXPECT_DOUBLE_EQ(m.getAt(1, 4), 5.0);
    EXPECT_DOUBLE_EQ(m.getAt(2, 4), 6.0);
    EXPECT_DOUBLE_EQ(m.getAt(3, 4), 7.0);
    // diagonal stays 1
    EXPECT_DOUBLE_EQ(m.getAt(1, 1), 1.0);
}

TEST(Matrix4D, MakeScaleMat)
{
    Matrix4D m = Matrix4D::makeScaleMat(Vector4D(2.0, 3.0, 4.0));
    EXPECT_DOUBLE_EQ(m.getAt(1, 1), 2.0);
    EXPECT_DOUBLE_EQ(m.getAt(2, 2), 3.0);
    EXPECT_DOUBLE_EQ(m.getAt(3, 3), 4.0);
    EXPECT_DOUBLE_EQ(m.getAt(4, 4), 1.0);
}

TEST(Matrix4D, Invert)
{
    // rotation, anisotropic scale and translation together
    const Matrix4D m = Matrix4D::makeTransMat(Vector4D(1.0, 2.0, 3.0)) *
                       Matrix4D::makeRotMat(Vector4D(1.0, 1.0, 1.0).normalize(), 1.0) *
                       Matrix4D::makeScaleMat(Vector4D(2.0, 3.0, 4.0));
    const Matrix4D prod = m * m.invert();
    for (int i = 1; i <= 4; ++i)
        for (int j = 1; j <= 4; ++j)
            EXPECT_NEAR(prod.getAt(i, j), (i == j) ? 1.0 : 0.0, 1e-10);
}

TEST(Matrix4D, GetSetTransPart)
{
    Matrix4D m;
    m.setTransPart(Vector4D(3.0, 4.0, 5.0));
    Vector4D t = m.getTransPart();
    EXPECT_DOUBLE_EQ(t.x(), 3.0);
    EXPECT_DOUBLE_EQ(t.y(), 4.0);
    EXPECT_DOUBLE_EQ(t.z(), 5.0);
}

TEST(Matrix4D, IsIdentAffine)
{
    Matrix4D m;
    EXPECT_TRUE(m.isIdentAffine());

    // Off-diagonal element breaks affine identity
    m.setAt(1, 2, 1.0);
    EXPECT_FALSE(m.isIdentAffine());
}

TEST(Matrix4D, Translate)
{
    Matrix4D m;
    m.translate(Vector4D(1.0, 2.0, 3.0));
    // Translation stored in column 4
    EXPECT_DOUBLE_EQ(m.getAt(1, 4), 1.0);
    EXPECT_DOUBLE_EQ(m.getAt(2, 4), 2.0);
    EXPECT_DOUBLE_EQ(m.getAt(3, 4), 3.0);
}

TEST(Matrix4D, Rotate)
{
    // 90-degree CW rotation around Z applied in-place: (1,0,0) -> (0,-1,0)
    Matrix4D m;
    LQuat q(Vector4D(0.0, 0.0, 1.0), M_PI / 4.0);
    m.rotate(q);
    Vector4D v(1.0, 0.0, 0.0);
    m.xform3D(v);
    EXPECT_NEAR(v.x(), 0.0, 1e-10);
    EXPECT_NEAR(v.y(), -1.0, 1e-10);
    EXPECT_NEAR(v.z(), 0.0, 1e-10);
}
