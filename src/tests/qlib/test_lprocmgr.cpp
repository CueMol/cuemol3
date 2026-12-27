#include <gtest/gtest.h>
#include <common.h>
#include "qlib/LProcMgr.hpp"

#include <chrono>
#include <cstdio>
#include <fstream>
#include <iterator>
#include <string>
#include <thread>

using qlib::LProcMgr;
using qlib::LString;

// -----------------------------------------------------------------------
// Platform-portable stand-ins for the shell commands the tests drive.
//
// LProcMgr launches a real executable (CreateProcess on Windows,
// posix_spawn on Unix), so the tests must reference commands that exist on
// the host OS.  On POSIX we use /bin/echo and /bin/sleep directly; on
// Windows we drive the cmd.exe "echo" builtin and use "ping" as a portable
// sleep (ping -n N+1 targets 127.0.0.1 and waits about N seconds).
// -----------------------------------------------------------------------

#ifdef _WIN32
static const char *ECHO_PATH = "cmd.exe";
static const char *SLEEP_PATH = "ping";
static LString echoArgs(const LString &text) { return LString("/c echo ") + text; }
static LString sleepArgs(int sec) { return LString::format("-n %d 127.0.0.1", sec + 1); }
#else
static const char *ECHO_PATH = "/bin/echo";
static const char *SLEEP_PATH = "/bin/sleep";
static LString echoArgs(const LString &text) { return text; }
static LString sleepArgs(int sec) { return LString::format("%d", sec); }
#endif

// -----------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------

// Wait until the process with id reaches one of the given states, or until
// a timeout.  Returns the final state.
static int waitForState(LProcMgr *pMgr, int id,
                        int targetState,
                        std::chrono::milliseconds timeout = std::chrono::milliseconds(5000))
{
    auto deadline = std::chrono::steady_clock::now() + timeout;
    while (std::chrono::steady_clock::now() < deadline) {
        int st = pMgr->getState(id);
        if (st == targetState) return st;
        std::this_thread::sleep_for(std::chrono::milliseconds(10));
    }
    return pMgr->getState(id);
}

// -----------------------------------------------------------------------
// Fixture: each test starts from a clean LProcMgr state.
// -----------------------------------------------------------------------

class LProcMgrTest : public ::testing::Test
{
protected:
    LProcMgr *pMgr = nullptr;

    void SetUp() override
    {
        pMgr = LProcMgr::getInstance();
        ASSERT_NE(pMgr, nullptr);
        // Ensure no leftover tasks from previous tests.
        pMgr->killAll();
    }

    void TearDown() override { pMgr->killAll(); }
};

// -----------------------------------------------------------------------
// queueTask / getState / waitForExit / getResultOutput
// -----------------------------------------------------------------------

// A task ends with its output kept under its id; reading the output consumes
// the task, after which the manager is empty and the id is unknown.
TEST_F(LProcMgrTest, TaskRunsAndItsOutputIsReadOnce)
{
    EXPECT_TRUE(pMgr->isEmpty());
    EXPECT_EQ(pMgr->getState(99999), LProcMgr::PM_UNKNOWN);

    int id = pMgr->queueTask(ECHO_PATH, echoArgs("hello_cuemol"), "");
    EXPECT_GE(id, 0);
    EXPECT_NE(pMgr->getState(id), LProcMgr::PM_UNKNOWN);
    EXPECT_FALSE(pMgr->isEmpty());

    pMgr->waitForExit(id);
    EXPECT_EQ(pMgr->getState(id), LProcMgr::PM_ENDED);

    LString out = pMgr->getResultOutput(id);
    EXPECT_NE(out.indexOf("hello_cuemol"), -1)
        << "Output was: " << out.c_str();

    EXPECT_TRUE(pMgr->isEmpty());
    EXPECT_EQ(pMgr->getState(id), LProcMgr::PM_UNKNOWN);
}

// No more tasks run at once than there are slots: the next one stays queued,
// and killing a queued task forgets it.
TEST_F(LProcMgrTest, TaskBeyondTheSlotSizeIsQueuedAndCanBeKilled)
{
    pMgr->setSlotSize(1);
    EXPECT_EQ(pMgr->getSlotSize(), 1);

    int id1 = pMgr->queueTask(SLEEP_PATH, sleepArgs(5), "");
    int id2 = pMgr->queueTask(ECHO_PATH, echoArgs("should_not_run"), "");
    EXPECT_EQ(pMgr->getQueueLen(), 1);
    EXPECT_EQ(pMgr->getState(id2), LProcMgr::PM_QUEUED);

    pMgr->kill(id2);
    EXPECT_EQ(pMgr->getState(id2), LProcMgr::PM_UNKNOWN);
    EXPECT_EQ(pMgr->getQueueLen(), 0);

    pMgr->kill(id1);
    // a size of -1 means one slot per CPU
    pMgr->setSlotSize(-1);
    EXPECT_GT(pMgr->getSlotSize(), 0);
}

// -----------------------------------------------------------------------
// Multiple tasks
// -----------------------------------------------------------------------

TEST_F(LProcMgrTest, MultipleConcurrentTasks)
{
    int id1 = pMgr->queueTask(ECHO_PATH, echoArgs("task1"), "");
    int id2 = pMgr->queueTask(ECHO_PATH, echoArgs("task2"), "");
    int id3 = pMgr->queueTask(ECHO_PATH, echoArgs("task3"), "");

    pMgr->waitForExit(id1);
    pMgr->waitForExit(id2);
    pMgr->waitForExit(id3);

    LString out1 = pMgr->getResultOutput(id1);
    LString out2 = pMgr->getResultOutput(id2);
    LString out3 = pMgr->getResultOutput(id3);

    EXPECT_NE(out1.indexOf("task1"), -1);
    EXPECT_NE(out2.indexOf("task2"), -1);
    EXPECT_NE(out3.indexOf("task3"), -1);
}

// -----------------------------------------------------------------------
// Dependency (wait IDs)
// -----------------------------------------------------------------------

// A task that names another in its wait list does not start while that one
// is queued or running, even with free slots.
TEST_F(LProcMgrTest, WaitIDDependency)
{
    pMgr->setSlotSize(4);

    int id1 = pMgr->queueTask(SLEEP_PATH, sleepArgs(1), "");
    int id2 = pMgr->queueTask(ECHO_PATH, echoArgs("consumer"),
                              LString::format("%d", id1));
    EXPECT_EQ(pMgr->getState(id2), LProcMgr::PM_QUEUED);

    // waiting for the dependent task alone is enough to see both end
    pMgr->waitForExit(id2);
    EXPECT_EQ(pMgr->getState(id1), LProcMgr::PM_ENDED);
    EXPECT_EQ(pMgr->getState(id2), LProcMgr::PM_ENDED);

    pMgr->getResultOutput(id1);
    pMgr->getResultOutput(id2);
    EXPECT_TRUE(pMgr->isEmpty());

    pMgr->setSlotSize(-1);
}

// -----------------------------------------------------------------------
// kill / killAll
// -----------------------------------------------------------------------

// Killing a running task ends it; it stays known as ended until its result
// is read, and its slot goes to the next queued task.
TEST_F(LProcMgrTest, KillRunningTask)
{
    pMgr->setSlotSize(1);
    int id = pMgr->queueTask(SLEEP_PATH, sleepArgs(10), "");

    int st = waitForState(pMgr, id, LProcMgr::PM_RUNNING);
    ASSERT_EQ(st, LProcMgr::PM_RUNNING);
    int id2 = pMgr->queueTask(ECHO_PATH, echoArgs("runs_after_kill"), "");
    ASSERT_EQ(pMgr->getState(id2), LProcMgr::PM_QUEUED);

    pMgr->kill(id);
    EXPECT_EQ(pMgr->getState(id), LProcMgr::PM_ENDED);

    pMgr->waitForExit(id2);
    EXPECT_NE(pMgr->getResultOutput(id2).indexOf("runs_after_kill"), -1);
    pMgr->setSlotSize(-1);
}

TEST_F(LProcMgrTest, KillAll)
{
    pMgr->queueTask(SLEEP_PATH, sleepArgs(5), "");
    pMgr->queueTask(SLEEP_PATH, sleepArgs(5), "");

    pMgr->killAll();
    EXPECT_TRUE(pMgr->isEmpty());
}

// -----------------------------------------------------------------------
// getResultOutput: when a task is found in the slot but not running,
// getResultOutput calls finishTask() so the slot entry is properly moved
// to m_endq.  Tasks queued later that declared a dependency on id1 will
// see it as PM_UNKNOWN (already consumed) and start without waiting.
// -----------------------------------------------------------------------

TEST_F(LProcMgrTest, GetResultOutputTriggersDependentTask)
{
    pMgr->setSlotSize(4);

    int id1 = pMgr->queueTask(ECHO_PATH, echoArgs("first"), "");
    // Let id1 complete and consume its result.
    pMgr->waitForExit(id1);
    pMgr->getResultOutput(id1);

    // Queue a task that would have waited for id1 (already done).
    // Since id1 is now PM_UNKNOWN, updateWaitIDs will clear the dependency.
    int id2 = pMgr->queueTask(ECHO_PATH, echoArgs("second"),
                              LString::format("%d", id1));
    pMgr->waitForExit(id2);
    EXPECT_EQ(pMgr->getState(id2), LProcMgr::PM_ENDED);

    pMgr->getResultOutput(id2);
    EXPECT_TRUE(pMgr->isEmpty());

    pMgr->setSlotSize(-1);
}

// -----------------------------------------------------------------------
// doneTaskListJSON
// -----------------------------------------------------------------------

// The list of ended tasks whose result has not been read yet, as a JSON
// array of ids in the order the tasks ended.
TEST_F(LProcMgrTest, DoneTaskListJSONListsEndedTasksUntilTheirResultIsRead)
{
    EXPECT_STREQ(pMgr->doneTaskListJSON().c_str(), "[]");

    pMgr->setSlotSize(1);
    int id1 = pMgr->queueTask(ECHO_PATH, echoArgs("json_test1"), "");
    int id2 = pMgr->queueTask(ECHO_PATH, echoArgs("json_test2"), "");
    pMgr->waitForExit(id2);
    ASSERT_EQ(waitForState(pMgr, id2, LProcMgr::PM_ENDED), LProcMgr::PM_ENDED);

    // checkQueue() moves the finished tasks from their slots to the ended list
    pMgr->checkQueue();
    EXPECT_STREQ(pMgr->doneTaskListJSON().c_str(), LString::format("[%d,%d]", id1, id2).c_str());

    pMgr->getResultOutput(id1);
    EXPECT_STREQ(pMgr->doneTaskListJSON().c_str(), LString::format("[%d]", id2).c_str());

    pMgr->getResultOutput(id2);
    pMgr->setSlotSize(-1);
}

// -----------------------------------------------------------------------
// Argument splitting and the log file
// -----------------------------------------------------------------------

#ifndef _WIN32
// The argument string is split on spaces, except inside "...", where a
// quote is written \". This is the form the app's quoteProcArg() emits for
// a path with a space or a quote in it; each such argument must reach the
// child process as one argument. (On Windows the string is handed to
// CreateProcess as it is, so there is no splitter to test.)
TEST_F(LProcMgrTest, QuotedArgumentsReachTheChildWhole)
{
    // printf prints its format once per remaining argument
    const LString args("\"[%s]\\n\" \"/tmp/my renders/out.png\" \"/tmp/we\\\"ird/out.png\" plain");
    int id = pMgr->queueTask("/usr/bin/printf", args, "");
    ASSERT_GE(id, 0);
    pMgr->waitForExit(id);

    const LString out = pMgr->getResultOutput(id);
    EXPECT_STREQ(out.c_str(), "[/tmp/my renders/out.png]\n[/tmp/we\"ird/out.png]\n[plain]\n");
}
#endif

// With a log path set, the output of a finished task is also appended to
// that file.
TEST_F(LProcMgrTest, OutputIsAppendedToTheLogFile)
{
    const std::string path = ::testing::TempDir() + "/lprocmgr_log_test.txt";
    std::remove(path.c_str());
    pMgr->setLogPath(LString(path.c_str()));

    for (const char *word : {"first_line", "second_line"}) {
        int id = pMgr->queueTask(ECHO_PATH, echoArgs(word), "");
        ASSERT_GE(id, 0);
        pMgr->waitForExit(id);
        pMgr->getResultOutput(id);
    }
    pMgr->setLogPath(LString());

    std::ifstream in(path);
    const std::string log((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
    const size_t first = log.find("first_line");
    const size_t second = log.find("second_line");
    EXPECT_NE(first, std::string::npos) << log;
    EXPECT_NE(second, std::string::npos) << log;
    EXPECT_LT(first, second);
    std::remove(path.c_str());
}
