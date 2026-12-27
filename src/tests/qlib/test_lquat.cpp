#include <gtest/gtest.h>
#include <common.h>
#include "qlib/LQuat.hpp"
#include "qlib/Matrix3D.hpp"
#include "qlib/Utils.hpp"
#include <cmath>

using qlib::LQuat;
using qlib::Vector4D;
using qlib::Matrix4D;
using qlib::Matrix3D;

namespace {

void expectQuatNear(const LQuat &q, const LQuat &want, double tol = 1e-10)
{
    EXPECT_NEAR(q.a(), want.a(), tol);
    EXPECT_NEAR(q.Vx(), want.Vx(), tol);
    EXPECT_NEAR(q.Vy(), want.Vy(), tol);
    EXPECT_NEAR(q.Vz(), want.Vz(), tol);
}

void expectMatNear(const Matrix4D &m, const Matrix4D &want, double tol = 1e-10)
{
    for (int i = 1; i <= 4; ++i)
        for (int j = 1; j <= 4; ++j)
            EXPECT_NEAR(m.getAt(i, j), want.getAt(i, j), tol) << "(" << i << "," << j << ")";
}

}  // namespace

// LQuat(axis, phi) takes the HALF angle of the rotation: the vector part is
// sin(phi) * axis and the scalar part cos(phi). LQuat(a, x, y, z) takes the
// scalar part first.
TEST(LQuat, AxisAngleConstructorTakesTheHalfAngle)
{
    const Vector4D axis(1.0 / 3.0, 2.0 / 3.0, -2.0 / 3.0);
    const LQuat q(axis, 0.3);
    expectQuatNear(q, LQuat(std::cos(0.3), std::sin(0.3) / 3.0, std::sin(0.3) * 2.0 / 3.0,
                            -std::sin(0.3) * 2.0 / 3.0));
    EXPECT_NEAR(q.sqlen(), 1.0, 1e-12);
}

TEST(LQuat, LengthAndScaling)
{
    const LQuat q(1.0, 2.0, -3.0, 4.0);
    EXPECT_DOUBLE_EQ(q.sqlen(), 30.0);
    expectQuatNear(q.scale(2.0), LQuat(2.0, 4.0, -6.0, 8.0));
    expectQuatNear(q.divide(2.0), LQuat(0.5, 1.0, -1.5, 2.0));

    const double len = std::sqrt(30.0);
    expectQuatNear(q.normalize(), LQuat(1.0 / len, 2.0 / len, -3.0 / len, 4.0 / len));
}

// conj() negates the vector part; inv() is the inverse under mul() also for
// a quaternion that is not of unit length.
TEST(LQuat, ConjAndInv)
{
    const LQuat q(1.0, 2.0, -3.0, 4.0);
    expectQuatNear(q.conj(), LQuat(1.0, -2.0, 3.0, -4.0));
    expectQuatNear(q.mul(q.inv()), LQuat(1.0, 0.0, 0.0, 0.0));
    expectQuatNear(q.inv().mul(q), LQuat(1.0, 0.0, 0.0, 0.0));
}

// rotateX/Y/Z take degrees. The rotation matrix of a quaternion turns
// clockwise about its axis (the transpose of the usual convention): a
// quarter turn about X takes +Y to -Z, about Y takes +X to +Z, and about Z
// takes +X to -Y.
TEST(LQuat, RotateXYZTurnClockwiseByDegrees)
{
    const LQuat ident(1.0, 0.0, 0.0, 0.0);
    struct Row {
        LQuat q;
        Vector4D from, to;
    };
    const Row rows[] = {
        {ident.rotateX(90.0), Vector4D(0.0, 1.0, 0.0), Vector4D(0.0, 0.0, -1.0)},
        {ident.rotateY(90.0), Vector4D(1.0, 0.0, 0.0), Vector4D(0.0, 0.0, 1.0)},
        {ident.rotateZ(90.0), Vector4D(1.0, 0.0, 0.0), Vector4D(0.0, -1.0, 0.0)},
    };
    int n = 0;
    for (const Row &row : rows) {
        Vector4D v = row.from;
        row.q.toRotMatrix().xform3D(v);
        EXPECT_TRUE(v.equals(row.to, 1e-10)) << "row " << n;
        ++n;
    }
}

// The matrix of a product is the product of the matrices in the opposite
// order: p.mul(q) applies p first, then q.
TEST(LQuat, MulOfTwoDifferentRotations)
{
    // a quarter turn about Z, and a turn about a skew axis
    const LQuat p(Vector4D(0.0, 0.0, 1.0), M_PI / 4.0);
    const LQuat q(Vector4D(1.0 / 3.0, 2.0 / 3.0, 2.0 / 3.0), 0.35);
    expectMatNear(p.mul(q).toRotMatrix(), q.toRotMatrix() * p.toRotMatrix());
    expectMatNear((p * q).toRotMatrix(), q.toRotMatrix() * p.toRotMatrix());
}

TEST(LQuat, RotMatrixRoundTrip)
{
    const Vector4D axis(1.0 / 3.0, -2.0 / 3.0, 2.0 / 3.0);
    const LQuat q(axis, 0.4);
    const Matrix4D m = q.toRotMatrix();

    // a rotation: undone by the matrix of the conjugate, and the axis stays
    // where it is
    expectMatNear(m * q.conj().toRotMatrix(), Matrix4D());
    Vector4D v = axis;
    m.xform3D(v);
    EXPECT_TRUE(v.equals(axis, 1e-10));

    expectQuatNear(LQuat::makeFromRotMat(m.getMatrix3D()), q);
}

// slerp() runs from the first quaternion (t = 0) to the second (t = 1) at a
// constant angular rate: halfway between no rotation and a quarter turn is
// an eighth of a turn about the same axis.
TEST(LQuat, SlerpMidpointIsHalfTheRotation)
{
    const Vector4D axis(0.0, 0.0, 1.0);
    const LQuat q(axis, 0.0);
    const LQuat r(axis, M_PI / 4.0);

    expectQuatNear(LQuat::slerp(q, r, 0.0), q);
    expectQuatNear(LQuat::slerp(q, r, 1.0), r);
    expectQuatNear(LQuat::slerp(q, r, 0.5), LQuat(axis, M_PI / 8.0));
    expectQuatNear(LQuat::slerp(r, r, 0.5), r);
}

// fromEuler() takes roll, pitch and yaw in degrees; toEuler() gives them
// back in radians.
TEST(LQuat, EulerRoundTrip)
{
    const LQuat q = LQuat::makeFromEuler(30.0, -20.0, 40.0);
    EXPECT_NEAR(q.sqlen(), 1.0, 1e-12);

    double roll, pitch, yaw;
    q.toEuler(roll, pitch, yaw);
    EXPECT_NEAR(roll, qlib::toRadian(30.0), 1e-10);
    EXPECT_NEAR(pitch, qlib::toRadian(-20.0), 1e-10);
    EXPECT_NEAR(yaw, qlib::toRadian(40.0), 1e-10);

    // a single angle is the half-angle quaternion about its axis
    expectQuatNear(LQuat::makeFromEuler(30.0, 0.0, 0.0), LQuat(Vector4D(1.0, 0.0, 0.0), qlib::toRadian(15.0)));
    expectQuatNear(LQuat::makeFromEuler(0.0, 0.0, 40.0), LQuat(Vector4D(0.0, 0.0, 1.0), qlib::toRadian(20.0)));
}
