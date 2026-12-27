// makeRelativePath / makeAbsolutePath decide what a scene file stores as
// the source of a linked file and how it is found again on load.
#include <gtest/gtest.h>
#include <common.h>
#include "qlib/LString.hpp"
#include "qlib/Utils.hpp"

#include <filesystem>

namespace fs = std::filesystem;
using qlib::LString;

namespace {

// An absolute directory on every platform; nothing is created in it.
fs::path root() { return fs::temp_directory_path() / "cm_path_utils"; }

LString str(const fs::path &p) { return LString(p.string().c_str()); }

fs::path path(const LString &s) { return fs::path(s.c_str()); }

}  // namespace

TEST(PathUtils, RelativeAndAbsoluteAreInverse)
{
    const fs::path base = root() / "scenes" / "work";

    struct Case
    {
        fs::path abs;
        const char *rel;
    };
    const Case cases[] = {
        {base / "mol.pdb", "mol.pdb"},                               // in the base directory
        {base / "maps" / "a.ccp4", "maps/a.ccp4"},                   // below it
        {root() / "scenes" / "other" / "b.pdb", "../other/b.pdb"},   // a sibling directory
        {root() / "data" / "c.pdb", "../../data/c.pdb"},             // two levels up
    };

    for (const Case &c : cases) {
        const LString rel = qlib::makeRelativePath(str(c.abs), str(base));
        EXPECT_EQ(path(rel), fs::path(c.rel)) << c.abs;
        EXPECT_EQ(path(qlib::makeAbsolutePath(rel, str(base))), c.abs) << rel.c_str();
    }
}

TEST(PathUtils, PathsThatCannotBeConvertedAreReturnedUnchanged)
{
    const LString base = str(root() / "scenes");

    // a path that is not absolute cannot be made relative to the base
    EXPECT_EQ(qlib::makeRelativePath("data/c.pdb", base), LString("data/c.pdb"));
    // nor can anything, when the base itself is not absolute
    const LString abs = str(root() / "data" / "c.pdb");
    EXPECT_EQ(qlib::makeRelativePath(abs, "scenes"), abs);
    // an absolute path is its own absolute form
    EXPECT_EQ(qlib::makeAbsolutePath(abs, base), abs);
}
