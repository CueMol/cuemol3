#include <gtest/gtest.h>
#include <stdexcept>
#include <common.h>
#include "qsys/UndoManager.hpp"

using qsys::UndoManager;
using qsys::EditInfo;
using qlib::LString;

namespace {

// Minimal EditInfo: undo and redo succeed and do nothing.
class NoopEditInfo : public EditInfo {
public:
    bool undo() override { return true; }
    bool redo() override { return true; }
    bool isUndoable() const override { return true; }
    bool isRedoable() const override { return true; }
};

// An EditInfo that logs the order its undo / redo run in.
class OrderEditInfo : public EditInfo {
public:
    std::string *log;
    std::string name;
    OrderEditInfo(std::string *p, const char *n) : log(p), name(n) {}
    bool undo() override { *log += "u" + name + " "; return true; }
    bool redo() override { *log += "r" + name + " "; return true; }
    bool isUndoable() const override { return true; }
    bool isRedoable() const override { return true; }
};

// An EditInfo that changes the scene and then fails, as one whose work
// throws half way through does (TrajBlockEditInfo turns a load error after
// removing a block into false). `*changed` stands for the scene.
class ChangeThenFailEditInfo : public EditInfo {
public:
    int *changed;
    explicit ChangeThenFailEditInfo(int *p) : changed(p) {}
    bool undo() override { ++*changed; return false; }
    bool redo() override { ++*changed; return false; }
    bool isUndoable() const override { return true; }
    bool isRedoable() const override { return true; }
};

// An EditInfo whose undo throws.
class ThrowEditInfo : public EditInfo {
public:
    bool undo() override { throw std::runtime_error("boom"); }
    bool redo() override { throw std::runtime_error("boom"); }
    bool isUndoable() const override { return true; }
    bool isRedoable() const override { return true; }
};

/// Commit one transaction holding `pei`.
void commitOne(UndoManager &um, const char *desc, EditInfo *pei)
{
    um.startTxn(desc);
    um.addEditInfo(pei);
    um.commitTxn();
}

}  // namespace

// The basic cycle: records added inside a transaction become one undo step
// on commit; undo runs them and moves the step to the redo side, redo runs
// them again and moves it back.
TEST(UndoManagerTest, CommittedTxnIsUndoneAndRedone)
{
    UndoManager um;
    std::string log;
    EXPECT_FALSE(um.isOK());
    // nothing to undo or redo yet
    EXPECT_FALSE(um.undo(0));
    EXPECT_FALSE(um.redo(0));

    um.startTxn("op1");
    EXPECT_TRUE(um.isInTxn());
    EXPECT_TRUE(um.isOK());
    um.addEditInfo(new OrderEditInfo(&log, "x"));
    um.commitTxn();

    EXPECT_FALSE(um.isInTxn());
    EXPECT_FALSE(um.isOK());
    EXPECT_EQ(um.getUndoSize(), 1);
    EXPECT_TRUE(um.isUndoable());
    EXPECT_FALSE(um.isRedoable());
    EXPECT_EQ(log, "");

    EXPECT_TRUE(um.undo());
    EXPECT_EQ(log, "ux ");
    EXPECT_FALSE(um.isUndoable());
    EXPECT_TRUE(um.isRedoable());

    EXPECT_TRUE(um.redo());
    EXPECT_EQ(log, "ux rx ");
    EXPECT_TRUE(um.isUndoable());
    EXPECT_FALSE(um.isRedoable());
}

TEST(UndoManagerTest, CommitClearsRedoHistory)
{
    UndoManager um;

    um.startTxn("op1");
    um.addEditInfo(new NoopEditInfo());
    um.commitTxn();

    um.undo();
    EXPECT_EQ(um.getRedoSize(), 1);

    // new commit must discard redo history
    um.startTxn("op2");
    um.addEditInfo(new NoopEditInfo());
    um.commitTxn();

    EXPECT_EQ(um.getRedoSize(), 0);
}

TEST(UndoManagerTest, EmptyTxnIsDiscarded)
{
    UndoManager um;
    um.startTxn("op");
    um.addEditInfo(new NoopEditInfo());
    um.commitTxn();
    um.undo();
    ASSERT_EQ(um.getRedoSize(), 1);

    um.startTxn("empty");
    um.commitTxn();  // no EditInfo added -> discarded, redo side kept

    EXPECT_FALSE(um.isUndoable());
    EXPECT_EQ(um.getUndoSize(), 0);
    EXPECT_EQ(um.getRedoSize(), 1);
}

// A rollback takes the pending records back (newest first) and leaves no
// undo step.
TEST(UndoManagerTest, RollbackUndoesPending)
{
    UndoManager um;
    std::string log;
    um.startTxn("op");
    um.addEditInfo(new OrderEditInfo(&log, "a"));
    um.addEditInfo(new OrderEditInfo(&log, "b"));

    um.rollbackTxn();

    EXPECT_EQ(log, "ub ua ");
    EXPECT_FALSE(um.isInTxn());
    EXPECT_FALSE(um.isUndoable());
    EXPECT_EQ(um.getUndoSize(), 0);
}

TEST(UndoManagerTest, ClearAllInfo)
{
    UndoManager um;
    um.startTxn("op");
    um.addEditInfo(new NoopEditInfo());
    um.commitTxn();

    um.clearAllInfo();
    EXPECT_FALSE(um.isUndoable());
    EXPECT_EQ(um.getUndoSize(), 0);
}

TEST(UndoManagerTest, NestedTxnLevels)
{
    UndoManager um;
    um.startTxn("outer");
    um.startTxn("inner");   // increments nest level
    um.addEditInfo(new NoopEditInfo());
    um.commitTxn();          // decrements nest level, no actual commit yet
    EXPECT_TRUE(um.isInTxn());  // still inside outer txn
    um.commitTxn();          // actual commit
    EXPECT_FALSE(um.isInTxn());
    EXPECT_TRUE(um.isUndoable());
}

// ---- Transaction calls outside a transaction ----------------------------
// commitTxn()/rollbackTxn() are script-visible; calling them without a
// matching startTxn() must be a no-op, not a null dereference.

TEST(UndoManagerTest, CommitOrRollbackWithoutTxnIsIgnored)
{
    UndoManager um;
    um.commitTxn();
    EXPECT_FALSE(um.isInTxn());
    EXPECT_EQ(um.getUndoSize(), 0);

    um.rollbackTxn();
    EXPECT_FALSE(um.isInTxn());
    EXPECT_EQ(um.getUndoSize(), 0);
}

TEST(UndoManagerTest, DoubleCommitKeepsSingleEntry)
{
    UndoManager um;
    um.startTxn("op");
    um.addEditInfo(new NoopEditInfo());
    um.commitTxn();
    um.commitTxn();
    EXPECT_FALSE(um.isInTxn());
    EXPECT_EQ(um.getUndoSize(), 1);
    EXPECT_TRUE(um.isUndoable());
}

// getUndoDesc/getRedoDesc are script-visible; an index past the list used to
// advance the iterator beyond end().
TEST(UndoManagerTest, DescIndexOutOfRangeReturnsFalse)
{
    UndoManager um;
    um.startTxn("only");
    um.addEditInfo(new NoopEditInfo());
    um.commitTxn();

    LString desc;
    EXPECT_TRUE(um.getUndoDesc(0, desc));
    EXPECT_EQ(desc, LString("only"));
    EXPECT_FALSE(um.getUndoDesc(1, desc));
    EXPECT_FALSE(um.getUndoDesc(5, desc));
    EXPECT_FALSE(um.getUndoDesc(-1, desc));

    ASSERT_TRUE(um.undo());
    EXPECT_TRUE(um.getRedoDesc(0, desc));
    EXPECT_FALSE(um.getRedoDesc(3, desc));
}

// A step that fails may have changed the scene (no EditInfo promises
// otherwise), so no record is left to be applied to that state: the whole
// history goes, the step that failed included.
TEST(UndoManagerTest, FailedUndoDropsTheHistory)
{
    UndoManager um;
    int changed = 0;
    commitOne(um, "older", new NoopEditInfo());
    commitOne(um, "fails", new ChangeThenFailEditInfo(&changed));
    commitOne(um, "redone", new NoopEditInfo());
    ASSERT_TRUE(um.undo());   // "redone" goes to the redo side

    EXPECT_FALSE(um.undo());  // "fails"
    EXPECT_EQ(changed, 1);
    EXPECT_EQ(um.getUndoSize(), 0);
    EXPECT_EQ(um.getRedoSize(), 0);
    EXPECT_TRUE(um.takeHistoryDropped());
    EXPECT_FALSE(um.takeHistoryDropped());
}

// An exception from an EditInfo is a failure like false, and recording is
// back on afterwards, so later edits can still be undone.
TEST(UndoManagerTest, ThrowingUndoFailsAndRecordingResumes)
{
    UndoManager um;
    commitOne(um, "throws", new ThrowEditInfo());

    EXPECT_FALSE(um.undo());
    EXPECT_FALSE(um.isDisabled());
    commitOne(um, "later", new NoopEditInfo());
    EXPECT_EQ(um.getUndoSize(), 1);
    EXPECT_TRUE(um.undo());
}

// A rollback that cannot take its change back leaves the scene where the
// old redo records do not apply: they go too, and recording resumes.
TEST(UndoManagerTest, FailedRollbackDropsTheHistory)
{
    UndoManager um;
    int changed = 0;
    commitOne(um, "done", new NoopEditInfo());
    ASSERT_TRUE(um.undo());
    ASSERT_EQ(um.getRedoSize(), 1);

    um.startTxn("edit");
    um.addEditInfo(new ChangeThenFailEditInfo(&changed));
    um.rollbackTxn();

    EXPECT_EQ(changed, 1);
    EXPECT_FALSE(um.isInTxn());
    EXPECT_EQ(um.getUndoSize(), 0);
    EXPECT_EQ(um.getRedoSize(), 0);
    EXPECT_TRUE(um.takeHistoryDropped());
    commitOne(um, "later", new NoopEditInfo());
    EXPECT_EQ(um.getUndoSize(), 1);
}

// Adjacent steps merged into one keep their order: undo runs the newest
// record first, redo the oldest; the step keeps the oldest description.
TEST(UndoManagerTest, MergeStepsKeepsOrderAndOldestDesc)
{
    UndoManager um;
    std::string log;
    commitOne(um, "a", new OrderEditInfo(&log, "a"));
    commitOne(um, "b", new OrderEditInfo(&log, "b"));
    commitOne(um, "c", new OrderEditInfo(&log, "c"));

    EXPECT_FALSE(um.mergeSteps(2, 2));  // past the stack
    ASSERT_TRUE(um.mergeSteps(1, 2));   // a and b, below the newest
    EXPECT_EQ(um.getUndoSize(), 2);
    LString desc;
    ASSERT_TRUE(um.getUndoDesc(1, desc));
    EXPECT_STREQ(desc.c_str(), "a");

    ASSERT_TRUE(um.undo());
    ASSERT_TRUE(um.undo());
    EXPECT_EQ(log, "uc ub ua ");
    log.clear();
    ASSERT_TRUE(um.redo());
    EXPECT_EQ(log, "ra rb ");
    EXPECT_EQ(um.getRedoSize(), 1);
}
