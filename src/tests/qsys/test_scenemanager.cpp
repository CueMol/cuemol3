#include <gtest/gtest.h>
#include <common.h>
#include "qsys/SceneManager.hpp"

using qlib::LString;
using qsys::SceneManager;
using qsys::ScenePtr;

// SceneManager singleton is created by qsys::init() via QsysEnvironment.

class SceneManagerTest : public ::testing::Test {
protected:
    void SetUp() override
    {
        SceneManager::getInstance()->destroyAllScenes();
    }

    void TearDown() override
    {
        SceneManager::getInstance()->destroyAllScenes();
    }
};

// A created scene is reachable by its UID and by its name, and the UID list
// (what a script enumerates) names every live scene, comma separated.
TEST_F(SceneManagerTest, CreatedScenesAreFoundByUIDByNameAndInTheList)
{
    SceneManager *pSM = SceneManager::getInstance();
    ScenePtr s1 = pSM->createScene();
    ScenePtr s2 = pSM->createScene();
    ASSERT_FALSE(s1.isnull());
    ASSERT_FALSE(s2.isnull());
    ASSERT_NE(s1->getUID(), qlib::invalid_uid);
    ASSERT_NE(s1->getUID(), s2->getUID());
    s2->setName("myScene");

    EXPECT_EQ(pSM->getScene(s1->getUID()).get(), s1.get());
    EXPECT_EQ(pSM->getSceneByName("myScene").get(), s2.get());

    const qlib::uid_t lo = std::min(s1->getUID(), s2->getUID());
    const qlib::uid_t hi = std::max(s1->getUID(), s2->getUID());
    EXPECT_EQ(pSM->getSceneUIDList(), LString::format("%d,%d", int(lo), int(hi)));
}

TEST_F(SceneManagerTest, UnknownSceneIsNullAndCannotBeDestroyed)
{
    SceneManager *pSM = SceneManager::getInstance();
    EXPECT_TRUE(pSM->getScene(qlib::invalid_uid).isnull());
    EXPECT_TRUE(pSM->getSceneByName("nonexistent").isnull());
    EXPECT_FALSE(pSM->destroyScene(qlib::invalid_uid));
}

TEST_F(SceneManagerTest, DestroySceneRemovesIt)
{
    ScenePtr pScene = SceneManager::getInstance()->createScene();
    qlib::uid_t uid = pScene->getUID();
    pScene = ScenePtr();

    EXPECT_TRUE(SceneManager::getInstance()->destroyScene(uid));
    EXPECT_TRUE(SceneManager::getInstance()->getScene(uid).isnull());
}

TEST_F(SceneManagerTest, DestroyAllScenesResultsInEmptyList)
{
    SceneManager::getInstance()->createScene();
    SceneManager::getInstance()->createScene();
    SceneManager::getInstance()->destroyAllScenes();
    EXPECT_TRUE(SceneManager::getInstance()->getSceneUIDList().isEmpty());
}
