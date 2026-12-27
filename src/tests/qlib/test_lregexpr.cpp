#include <gtest/gtest.h>
#include <common.h>
#include "qlib/LRegExpr.hpp"

using qlib::LRegExpr;
using qlib::LString;

// match() searches the subject for the pattern (it is not anchored). After a
// match substring 0 is the whole match and 1.. are the groups.
TEST(LRegExpr, MatchSearchesAndExposesTheGroups)
{
    LRegExpr re;
    re.setPattern("(\\d+)\\s+(\\w+)");
    EXPECT_FALSE(re.match("abc def"));

    ASSERT_TRUE(re.match("x: 123 abc!"));
    EXPECT_EQ(re.getSubstrCount(), 3);
    EXPECT_TRUE(re.getSubstr(0).equals("123 abc"));
    EXPECT_TRUE(re.getSubstr(1).equals("123"));
    EXPECT_TRUE(re.getSubstr(2).equals("abc"));
    EXPECT_THROW(re.getSubstr(3), qlib::SubstrNotFoundException);
}

// Only the last successful match has substrings: there are none before a
// match, and a failed match drops those of the match before it.
TEST(LRegExpr, SubstrOutsideTheLastSuccessfulMatchThrows)
{
    LRegExpr re;
    re.setPattern("(\\d+)");
    EXPECT_THROW(re.getSubstr(0), qlib::SubstrNotFoundException);

    ASSERT_TRUE(re.match("123"));
    EXPECT_THROW(re.getSubstr(-1), qlib::SubstrNotFoundException);
    EXPECT_THROW(re.getSubstr(2), qlib::SubstrNotFoundException);

    ASSERT_FALSE(re.match("abc"));
    EXPECT_THROW(re.getSubstr(0), qlib::SubstrNotFoundException);
}

TEST(LRegExpr, MatchIgnoreCase)
{
    LRegExpr re;
    re.setPattern("hello");
    EXPECT_FALSE(re.match("HELLO world"));
    EXPECT_TRUE(re.matchIgnoreCase("HELLO world"));
    // the case mode is per call, not sticky
    EXPECT_FALSE(re.match("HELLO world"));
}

TEST(LRegExpr, InvalidPattern)
{
    // setPattern() stores lazily; compilation (and exception) happens on match()
    LRegExpr re;
    re.setPattern("(unclosed");
    EXPECT_THROW(re.match("hello"), qlib::InvalidREPatternException);
}

// A new pattern replaces the compiled one; the string form of the object is
// its pattern.
TEST(LRegExpr, PatternUpdate)
{
    LRegExpr re;
    re.setPattern("(\\d+)");
    EXPECT_TRUE(re.match("123"));

    re.setPattern("[a-z]+");
    EXPECT_TRUE(re.getPattern().equals("[a-z]+"));
    EXPECT_TRUE(re.toString().equals("[a-z]+"));
    EXPECT_TRUE(re.match("abc"));
    EXPECT_FALSE(re.match("123"));
}

TEST(LRegExpr, NamedCapture)
{
    LRegExpr re;
    re.setPattern("(?P<year>\\d{4})-(?P<month>\\d{2})-(?P<day>\\d{2})");
    EXPECT_TRUE(re.match("2024-03-15"));
    EXPECT_TRUE(re.getNamedSubstr("year").equals("2024"));
    EXPECT_TRUE(re.getNamedSubstr("month").equals("03"));
    EXPECT_TRUE(re.getNamedSubstr("day").equals("15"));
    EXPECT_THROW(re.getNamedSubstr("hour"), qlib::SubstrNotFoundException);
}

// pcre reports a group that did not take part in the match with offset -1;
// substr(size_t(-1)) used to throw std::out_of_range past the LException
// handlers.
TEST(LRegExpr, UnmatchedOptionalGroupGivesEmptyString)
{
    LRegExpr re;
    re.setPattern("(a)?(b)");
    ASSERT_TRUE(re.match("b"));
    EXPECT_TRUE(re.getSubstr(0).equals("b"));
    EXPECT_TRUE(re.getSubstr(1).isEmpty());
    EXPECT_TRUE(re.getSubstr(2).equals("b"));

    ASSERT_TRUE(re.match("ab"));
    EXPECT_TRUE(re.getSubstr(1).equals("a"));
}
