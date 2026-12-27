#include <gtest/gtest.h>
#include <common.h>
#include "qlib/LByteArray.hpp"
#include "qlib/LExceptions.hpp"
#include "qlib/LTypes.hpp"

#include <climits>
#include <functional>

using qlib::LByteArray;
using tc = qlib::type_consts;

// init() counts elements, not bytes, and an element holds the whole range of
// its type. (getAt() hands out an int, so uint32 is good up to INT_MAX.)
TEST(LByteArray, ElementsOfEachTypeRoundTrip)
{
    struct IntRow {
        const char *name;
        int type, size, lo, hi;
    };
    const IntRow ints[] = {
        {"UINT8", tc::QTC_UINT8, 1, 0, 255},
        {"INT8", tc::QTC_INT8, 1, -128, 127},
        {"UINT16", tc::QTC_UINT16, 2, 0, 65535},
        {"INT16", tc::QTC_INT16, 2, -32768, 32767},
        {"UINT32", tc::QTC_UINT32, 4, 0, INT_MAX},
        {"INT32", tc::QTC_INT32, 4, INT_MIN, INT_MAX},
    };
    for (const IntRow &row : ints) {
        SCOPED_TRACE(row.name);
        LByteArray arr;
        arr.init(row.type, 10);
        ASSERT_EQ(arr.getSize(), 10 * row.size);
        EXPECT_EQ(arr.getElemCount(), 10);
        arr.setAt(8, row.lo);
        arr.setAt(9, row.hi);
        EXPECT_EQ(arr.getAt(8), row.lo);
        EXPECT_EQ(arr.getAt(9), row.hi);
    }

    struct FloatRow {
        const char *name;
        int type, size;
        double want;
    };
    const FloatRow floats[] = {
        {"FLOAT32", tc::QTC_FLOAT32, 4, double(3.14f)},
        {"FLOAT64", tc::QTC_FLOAT64, 8, 3.14},
    };
    for (const FloatRow &row : floats) {
        SCOPED_TRACE(row.name);
        LByteArray arr;
        arr.init(row.type, 10);
        ASSERT_EQ(arr.getSize(), 10 * row.size);
        arr.setAtF(8, -2.5);
        arr.setAtF(9, 3.14);
        EXPECT_EQ(arr.getAtF(8), -2.5);
        EXPECT_EQ(arr.getAtF(9), row.want);
    }
}

// Every accessor checks its index, and takes only arrays of its own kind of
// element: getValue/setValue (single bytes) and getAt/setAt integers,
// getAtF/setAtF floating-point numbers.
TEST(LByteArray, AccessorsCheckTheIndexAndTheKindOfElement)
{
    struct Row {
        const char *name;
        int type, otherKind;
        std::function<void(LByteArray &, int)> access;
    };
    const Row rows[] = {
        {"getValue", tc::QTC_UINT8, tc::QTC_FLOAT32, [](LByteArray &a, int i) { a.getValue(i); }},
        {"setValue", tc::QTC_UINT8, tc::QTC_FLOAT32, [](LByteArray &a, int i) { a.setValue(i, 42); }},
        {"getAt", tc::QTC_INT32, tc::QTC_FLOAT32, [](LByteArray &a, int i) { a.getAt(i); }},
        {"setAt", tc::QTC_INT32, tc::QTC_FLOAT32, [](LByteArray &a, int i) { a.setAt(i, 42); }},
        {"getAtF", tc::QTC_FLOAT32, tc::QTC_INT32, [](LByteArray &a, int i) { a.getAtF(i); }},
        {"setAtF", tc::QTC_FLOAT32, tc::QTC_INT32, [](LByteArray &a, int i) { a.setAtF(i, 1.5); }},
    };
    for (const Row &row : rows) {
        SCOPED_TRACE(row.name);
        LByteArray arr;
        arr.init(row.type, 10);
        EXPECT_NO_THROW(row.access(arr, 9));
        EXPECT_THROW(row.access(arr, 10), qlib::IndexOutOfBoundsException);
        EXPECT_THROW(row.access(arr, -1), qlib::IndexOutOfBoundsException);

        arr.init(row.otherKind, 10);
        EXPECT_THROW(row.access(arr, 0), qlib::RuntimeException);
    }
}

// getAt/setAt are script-visible: an index whose byte offset wraps around in
// int used to pass the bounds check and read far outside the array.
TEST(LByteArray, HugeIndexIsRejectedNotWrapped)
{
    LByteArray arr(16);
    arr.setElemType(qlib::type_consts::QTC_INT32);

    arr.setAt(3, 7);
    EXPECT_EQ(arr.getAt(3), 7);

    // 0x40000000 * 4 == 0 in 32-bit int
    EXPECT_THROW(arr.getAt(0x40000000), qlib::IndexOutOfBoundsException);
    EXPECT_THROW(arr.setAt(0x40000000, 1), qlib::IndexOutOfBoundsException);
    EXPECT_THROW(arr.getAt(4), qlib::IndexOutOfBoundsException);
    EXPECT_THROW(arr.getAt(-1), qlib::IndexOutOfBoundsException);
}

TEST(LByteArray, HugeFloatIndexIsRejected)
{
    LByteArray arr(16);
    arr.setElemType(qlib::type_consts::QTC_FLOAT32);

    arr.setAtF(1, 2.5);
    EXPECT_DOUBLE_EQ(arr.getAtF(1), 2.5);

    EXPECT_THROW(arr.getAtF(0x40000000), qlib::IndexOutOfBoundsException);
    EXPECT_THROW(arr.setAtF(0x40000000, 1.0), qlib::IndexOutOfBoundsException);
}

// An element has to lie wholly inside the bytes: 10 bytes read as 32-bit
// integers hold two of them, and the third would run past the end.
TEST(LByteArray, ElementCutByTheEndOfTheBytesIsOutOfRange)
{
    LByteArray arr;
    arr.init(tc::QTC_UINT8, 10);
    arr.setElemType(tc::QTC_INT32);
    EXPECT_NO_THROW(arr.getAt(1));
    EXPECT_THROW(arr.getAt(2), qlib::IndexOutOfBoundsException);
    EXPECT_THROW(arr.setAt(2, 1), qlib::IndexOutOfBoundsException);
}
