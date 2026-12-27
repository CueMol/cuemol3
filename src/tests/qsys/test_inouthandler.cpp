#include <gtest/gtest.h>
#include <common.h>
#include "qsys/InOutHandler.hpp"

using qlib::LString;

namespace {

class MinimalIOHandler : public qsys::InOutHandler {
public:
    const char *getName() const override { return "minimal"; }
    const char *getTypeDescr() const override { return "Minimal handler"; }
    const char *getFileExt() const override { return "*.min"; }
    int getCatID() const override { return IOH_CAT_OBJREADER; }
};

}  // namespace

// A handler reading several files (e.g. a topology and a trajectory) keeps
// one path per sub-stream name; the unnamed one is the main file.
TEST(InOutHandlerTest, MainAndSubPathIndependent)
{
    MinimalIOHandler h;
    h.setPath("/main.dat");
    h.setPath("aux", "/aux.dat");
    EXPECT_EQ(h.getPath(), LString("/main.dat"));
    EXPECT_EQ(h.getPath("aux"), LString("/aux.dat"));
    EXPECT_TRUE(h.getPath("other").isEmpty());
}
