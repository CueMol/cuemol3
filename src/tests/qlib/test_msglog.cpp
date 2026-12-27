#include <gtest/gtest.h>
#include <common.h>
#include "qlib/LMsgLog.hpp"
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <string>
#include <utility>

using qlib::LMsgLog;
using qlib::LString;

static LMsgLog *getLog()
{
    return LMsgLog::getInstance();
}

// Until the first removeAccumMsg() the log keeps the text of every message
// at DL_WARN or more severe (a GUI that starts later reads what was written
// before it existed); DL_NOTIFY and DL_VERBOSE are never kept.
// removeAccumMsg() empties the buffer and ends the accumulation for good, so
// this is the only test that may depend on it.
TEST(LMsgLog, AccumulatesWarningsAndErrorsUntilRemoved)
{
    LMsgLog *log = getLog();
    const std::string before = log->getAccumMsg().c_str();

    log->writeLog(LMsgLog::DL_WARN, "warn message");
    log->writeLog(LMsgLog::DL_NOTIFY, "notify_sentinel_xyz");
    log->writeLog(LMsgLog::DL_ERROR, "err message", true);
    log->writeErr("error text");
    log->writeErrLn("error line");

    EXPECT_EQ(std::string(log->getAccumMsg().c_str()),
              before + "warn messageerr message\nerror texterror line\n");

    log->removeAccumMsg();
    EXPECT_TRUE(log->getAccumMsg().equals(""));

    log->writeLog(LMsgLog::DL_ERROR, "after remove");
    EXPECT_TRUE(log->getAccumMsg().equals(""));
}

// While a redirection path is set every message, whatever its level, goes to
// that file and to no other; setting the empty path ends the redirection.
TEST(LMsgLog, FileRedirPath)
{
    LMsgLog *log = getLog();
    EXPECT_TRUE(log->getFileRedirPath().equals(""));

    // Use the platform temp directory so the test works on Windows too
    // (there is no /tmp there).
    std::filesystem::path tmppath =
        std::filesystem::temp_directory_path() / "cuemol_msglog_test.txt";
    std::string tmpstr = tmppath.string();
    std::remove(tmpstr.c_str());
    const std::string tmpstr2 =
        (std::filesystem::temp_directory_path() / "cuemol_msglog_test2.txt").string();
    std::remove(tmpstr2.c_str());

    log->setFileRedirPath(tmpstr.c_str());
    EXPECT_TRUE(log->getFileRedirPath().equals(tmpstr.c_str()));

    log->writeLog(LMsgLog::DL_NOTIFY, "redir test", true);
    log->setFileRedirPath(tmpstr2.c_str());
    log->writeLog(LMsgLog::DL_NOTIFY, "second file", true);
    log->setFileRedirPath("");
    EXPECT_TRUE(log->getFileRedirPath().equals(""));
    log->writeLog(LMsgLog::DL_NOTIFY, "after redirection", true);

    const std::pair<std::string, std::string> files[] = {
        {tmpstr, "redir test\n"},
        {tmpstr2, "second file\n"},
    };
    for (const auto &[path, want] : files) {
        std::ifstream in(path, std::ios::binary);
        EXPECT_TRUE(in.good()) << path;
        const std::string got((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
        in.close();
        EXPECT_EQ(got, want);
        std::remove(path.c_str());
    }
}
