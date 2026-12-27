#include <gtest/gtest.h>
#include <common.h>
#include "qlib/LScrTime.hpp"

using qlib::LScrTime;
using qlib::LString;

// Seconds and milliseconds are two views of the same value.
TEST(LScrTime, SecAndMilliSecReadTheSameValue)
{
    LScrTime t;
    t.setSecReal(123.456);
    EXPECT_NEAR(t.getSecReal(), 123.456, 1e-6);
    EXPECT_NEAR(t.getMilliSecReal(), 123456.0, 1e-3);

    t.setMilliSecReal(5000.0);
    EXPECT_NEAR(t.getSecReal(), 5.0, 1e-9);
}

// The text form is [[hour:]minute:]second[.millisecond] without leading
// fields that are zero; each row is written as, and read from, its text.
TEST(LScrTime, TextFormWritesAndReadsBack)
{
    struct Row {
        double msec;
        const char *text;
    };
    const Row rows[] = {
        {0.0, "0"},
        {123.0, "0.123"},
        {123000.0, "2:3"},
        {3661000.0, "1:1:1"},
        {123456789.0, "34:17:36.789"},
    };
    for (const Row &row : rows) {
        LScrTime t;
        t.setMilliSecReal(row.msec);
        EXPECT_STREQ(t.toString().c_str(), row.text);

        LScrTime parsed;
        parsed.setStrValue(row.text);
        EXPECT_NEAR(parsed.getMilliSecReal(), row.msec, 1e-6) << row.text;
        EXPECT_TRUE(parsed.equals(t)) << row.text;
    }
}

TEST(LScrTime, FromStringInvalidThrows)
{
    LScrTime t;
    EXPECT_THROW(t.setStrValue("1:2:3:4"), qlib::TimeFormatException);
    EXPECT_THROW(t.setStrValue("1.2.3"), qlib::TimeFormatException);
    EXPECT_THROW(t.setStrValue("1:x"), qlib::TimeFormatException);
    EXPECT_THROW(t.setStrValue("invalid"), qlib::TimeFormatException);
    EXPECT_THROW(t.setStrValue(""), qlib::TimeFormatException);
}

// The value is kept in nanoseconds; only the text form is cut (not rounded)
// to whole milliseconds.
TEST(LScrTime, FractionOfAMillisecondIsKeptButNotWritten)
{
    LScrTime t;
    t.setMilliSecReal(123.956);
    EXPECT_NEAR(t.getMilliSecReal(), 123.956, 1e-6);
    EXPECT_STREQ(t.toString().c_str(), "0.123");
}

// 100 years are 876600 hours, and more milliseconds than 32 bits hold.
TEST(LScrTime, HourOfAValueBeyondThe32BitMillisecondRange)
{
    LScrTime t;
    t.setSecReal(876600.0 * 3600.0);
    EXPECT_EQ(t.getHour(), 876600);
}

// With the flag each component is the remainder within the next larger unit
// (the hour has none); without it, the total count of that unit.
TEST(LScrTime, ComponentsWithinTheirUnitAndAsTotals)
{
    LScrTime t;
    t.setStrValue("34:17:36.789");

    EXPECT_EQ(t.getHour(), 34);
    EXPECT_EQ(t.getMinute(true), 17);
    EXPECT_EQ(t.getSecond(true), 36);
    EXPECT_EQ(t.getMilliSec(true), 789);

    EXPECT_EQ(t.getMinute(false), 34 * 60 + 17);
    EXPECT_EQ(t.getSecond(false), 123456);
    EXPECT_EQ(t.getMilliSec(false), 123456789);
}

TEST(LScrTime, Equals)
{
    LScrTime t1, t2;
    t1.setSecReal(123.456);
    t2.setMilliSecReal(123456.0);
    EXPECT_TRUE(t1.equals(t2));

    LScrTime t3;
    t3.setMilliSecReal(123457.0);
    EXPECT_FALSE(t1.equals(t3));
}
