#include <gtest/gtest.h>
#include <common.h>
#include "qsys/PropEditInfo.hpp"
#include <qlib/LVariant.hpp>

using qsys::PropEditInfo;

// An undo record outlives its target (the object can be deleted while the
// record stays in the undo stack): it then reports that it cannot be undone
// or redone, and both operations fail without touching anything.
TEST(PropEditInfoTest, RecordOfAVanishedTargetNeitherUndoesNorRedoes)
{
    PropEditInfo ei;
    qlib::LVariant ov("old"), nv("new");
    ei.setup(qlib::invalid_uid, "someProp", ov, nv);

    EXPECT_EQ(ei.getTarget(), nullptr);
    EXPECT_FALSE(ei.isUndoable());
    EXPECT_FALSE(ei.isRedoable());
    EXPECT_FALSE(ei.undo());
    EXPECT_FALSE(ei.redo());
}
