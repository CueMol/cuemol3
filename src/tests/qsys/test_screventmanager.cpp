#include <gtest/gtest.h>
#include <common.h>
#include "qsys/ScrEventManager.hpp"

// Scripts pass these numbers to addListener (and read them back through the
// SEM_* properties), and saved scripts hold them: the values are an ABI.
TEST(ScrEventManagerTest, SourceAndEventTypeValuesAreStable)
{
    const qsys::ScrEventManager *pSEM = qsys::ScrEventManager::getInstance();
    ASSERT_NE(pSEM, nullptr);

    // source types (a bit mask)
    EXPECT_EQ(pSEM->getSEM_ANY(), -1);
    EXPECT_EQ(pSEM->getSEM_LOG(), 0x0001);
    EXPECT_EQ(pSEM->getSEM_INDEV(), 0x0002);
    EXPECT_EQ(pSEM->getSEM_SCENE(), 0x0004);
    EXPECT_EQ(pSEM->getSEM_OBJECT(), 0x0008);
    EXPECT_EQ(pSEM->getSEM_RENDERER(), 0x0010);
    EXPECT_EQ(pSEM->getSEM_VIEW(), 0x0020);
    EXPECT_EQ(pSEM->getSEM_CAMERA(), 0x0040);
    EXPECT_EQ(pSEM->getSEM_STYLE(), 0x0080);
    EXPECT_EQ(pSEM->getSEM_ANIM(), 0x0100);
    EXPECT_EQ(pSEM->getSEM_EXTND(), 0x8000);

    // event types
    EXPECT_EQ(pSEM->getSEM_ADDED(), 1);
    EXPECT_EQ(pSEM->getSEM_REMOVING(), 2);
    EXPECT_EQ(pSEM->getSEM_PROPCHG(), 3);
    EXPECT_EQ(pSEM->getSEM_CHANGED(), 4);
    EXPECT_EQ(pSEM->getSEM_OTHER(), 9999);
}
