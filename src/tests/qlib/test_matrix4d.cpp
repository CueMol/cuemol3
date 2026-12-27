#include <gtest/gtest.h>
#include <common.h>
#include "qlib/Matrix4D.hpp"
#include "qlib/LQuat.hpp"
#include <cmath>

using qlib::Matrix4D;
using qlib::Vector4D;
using qlib::LQuat;

// A product applies its right factor first. With a rotation and a
// translation the two orders differ, so a swapped or transposed product
// cannot pass. (Rotation about +Z by 90 degrees takes (x, y) to (y, -x)
// in this library's convention; see RotationAboutZIsClockwiseInEveryForm.)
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

// A translation lives in column 4. makeTransMat(), translate() on the
// identity and setTransPart() build the same matrix, and xform3D() adds it
// to a point.
TEST(Matrix4D, TranslationIsColumnFour)
{
    const Vector4D t(5.0, -6.0, 7.0);
    const Matrix4D m = Matrix4D::makeTransMat(t);
    EXPECT_DOUBLE_EQ(m.getAt(1, 4), 5.0);
    EXPECT_DOUBLE_EQ(m.getAt(2, 4), -6.0);
    EXPECT_DOUBLE_EQ(m.getAt(3, 4), 7.0);
    EXPECT_DOUBLE_EQ(m.getAt(4, 1), 0.0);
    EXPECT_TRUE(m.getTransPart().equals(t));

    Matrix4D viaTranslate;
    viaTranslate.translate(t);
    EXPECT_TRUE(viaTranslate.equals(m));

    Matrix4D viaSet;
    viaSet.setTransPart(t);
    EXPECT_TRUE(viaSet.equals(m));

    Vector4D v(1.0, 2.0, 3.0);
    m.xform3D(v);
    EXPECT_TRUE(v.equals(Vector4D(6.0, -4.0, 10.0)));
}

// A rotation turns clockwise about its axis (the transpose of the usual
// convention): a quarter turn about +Z takes +X to -Y. The axis-angle form
// takes the full angle; a quaternion built from an axis takes the half
// angle; rotate() applies a quaternion in place.
TEST(Matrix4D, RotationAboutZIsClockwiseInEveryForm)
{
    const Vector4D zaxis(0.0, 0.0, 1.0);
    const LQuat q(zaxis, M_PI / 4.0);
    Matrix4D inPlace;
    inPlace.rotate(q);

    const Matrix4D forms[] = {
        Matrix4D::makeRotMat(zaxis, M_PI / 2.0),
        Matrix4D::makeRotMat(q),
        inPlace,
    };
    int n = 0;
    for (const Matrix4D &m : forms) {
        Vector4D v(1.0, 0.0, 0.0);
        m.xform3D(v);
        EXPECT_TRUE(v.equals(Vector4D(0.0, -1.0, 0.0), 1e-10)) << "form " << n;
        ++n;
    }
}

TEST(Matrix4D, MakeScaleMat)
{
    Matrix4D m = Matrix4D::makeScaleMat(Vector4D(2.0, 3.0, 4.0));
    EXPECT_DOUBLE_EQ(m.getAt(4, 4), 1.0);

    Vector4D v(1.0, -1.0, 0.5);
    m.xform3D(v);
    EXPECT_TRUE(v.equals(Vector4D(2.0, -3.0, 2.0)));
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

TEST(Matrix4D, IsIdentAffine)
{
    Matrix4D m;
    EXPECT_TRUE(m.isIdentAffine());

    // Off-diagonal element breaks affine identity
    m.setAt(1, 2, 1.0);
    EXPECT_FALSE(m.isIdentAffine());
}
