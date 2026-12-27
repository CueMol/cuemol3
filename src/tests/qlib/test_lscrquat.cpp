// The quaternion as scripts see it (class name "Quat"): components x, y, z
// and the scalar part a. The rotation maths is in test_lquat.cpp.
#include <gtest/gtest.h>
#include <common.h>
#include "qlib/LScrQuat.hpp"

#include <cmath>

using qlib::LScrQuat;

namespace {

LScrQuat quat(double x, double y, double z, double a)
{
    LScrQuat q;
    q.setX(x);
    q.setY(y);
    q.setZ(z);
    q.setA(a);
    return q;
}

void expectQuat(const LScrQuat &q, double x, double y, double z, double a)
{
    EXPECT_DOUBLE_EQ(q.getX(), x);
    EXPECT_DOUBLE_EQ(q.getY(), y);
    EXPECT_DOUBLE_EQ(q.getZ(), z);
    EXPECT_DOUBLE_EQ(q.getA(), a);
}

}  // namespace

// p.mul(q) is the Hamilton product pq: with p = (v, a) and q = (w, b) the
// vector part is a w + b v + v x w and the scalar part a b - v.w. Swapping the
// operands turns the cross product round.
TEST(LScrQuat, MulIsTheHamiltonProductInOperandOrder)
{
    const LScrQuat p = quat(1, 2, 3, 4);
    const LScrQuat q = quat(1, 1, 1, 1);
    expectQuat(p.mul(q), 4, 8, 6, -2);
    expectQuat(q.mul(p), 6, 4, 8, -2);
}

// Unlike a vector, a quaternion is always written with four components.
TEST(LScrQuat, TextFormAlwaysHasFourComponents)
{
    EXPECT_STREQ(quat(0, 0, 0, 0).toString().c_str(), "(0,0,0,0)");
    EXPECT_STREQ(quat(1, 2, 3, 4).toString().c_str(), "(1,2,3,4)");
}

TEST(LScrQuat, EqualsComparesTheScalarPartToo)
{
    EXPECT_TRUE(quat(1, 2, 3, 4).equals(quat(1, 2, 3, 4)));
    EXPECT_FALSE(quat(1, 2, 3, 4).equals(quat(1, 2, 3, 5)));
}

TEST(LScrQuat, NormalizeSelfWorksInPlace)
{
    LScrQuat q = quat(1, 2, 3, 4);
    q.normalizeSelf();
    const double len = std::sqrt(30.0);
    expectQuat(q, 1 / len, 2 / len, 3 / len, 4 / len);
}

// The constructor takes the scalar part first, as LQuat does.
TEST(LScrQuat, ConstructorTakesTheScalarPartFirst)
{
    const LScrQuat q(1.0, 2.0, 3.0, 4.0);
    EXPECT_TRUE(q.equals(quat(2.0, 3.0, 4.0, 1.0)));
}
