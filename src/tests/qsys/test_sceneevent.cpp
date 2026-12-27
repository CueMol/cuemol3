#include <gtest/gtest.h>
#include <common.h>
#include "qsys/SceneEvent.hpp"
#include "qsys/ScrEventManager.hpp"

using qlib::LString;
using qsys::SceneEvent;
using qsys::ScrEventManager;

// Scripts subscribe to scene events by category name, source type and event
// type (ScrEventManager::addListener); this mapping is their ABI.
TEST(SceneEventTest, EveryEventTypeMapsToItsScriptCategory)
{
    const struct {
        int type;
        const char *category;
        int srcType;
        int evtType;
    } table[] = {
        {SceneEvent::SCE_SCENE_REMOVING, "sceneRemoving", ScrEventManager::SEM_SCENE, ScrEventManager::SEM_REMOVING},
        {SceneEvent::SCE_SCENE_PROPCHG, "scenePropChanged", ScrEventManager::SEM_SCENE, ScrEventManager::SEM_PROPCHG},
        {SceneEvent::SCE_SCENE_UNDOINFO, "sceneUndoInfo", ScrEventManager::SEM_SCENE, ScrEventManager::SEM_CHANGED},
        {SceneEvent::SCE_SCENE_ONLOADED, "sceneLoaded", ScrEventManager::SEM_SCENE, ScrEventManager::SEM_CHANGED},
        {SceneEvent::SCE_SCENE_CLEARALL, "sceneAllCleared", ScrEventManager::SEM_SCENE, ScrEventManager::SEM_CHANGED},
        {SceneEvent::SCE_SCENE_APPDATA_CHG, "sceneAppDataChanged", ScrEventManager::SEM_SCENE, ScrEventManager::SEM_CHANGED},
        {SceneEvent::SCE_OBJ_ADDED, "objectAdded", ScrEventManager::SEM_OBJECT, ScrEventManager::SEM_ADDED},
        {SceneEvent::SCE_OBJ_REMOVING, "objectRemoving", ScrEventManager::SEM_OBJECT, ScrEventManager::SEM_REMOVING},
        {SceneEvent::SCE_REND_ADDED, "rendererAdded", ScrEventManager::SEM_RENDERER, ScrEventManager::SEM_ADDED},
        {SceneEvent::SCE_REND_REMOVING, "rendererRemoving", ScrEventManager::SEM_RENDERER, ScrEventManager::SEM_REMOVING},
        {SceneEvent::SCE_VIEW_ADDED, "viewAdded", ScrEventManager::SEM_VIEW, ScrEventManager::SEM_ADDED},
        {SceneEvent::SCE_VIEW_REMOVING, "viewRemoving", ScrEventManager::SEM_VIEW, ScrEventManager::SEM_REMOVING},
        {SceneEvent::SCE_STYLE_ADDED, "styleAdded", ScrEventManager::SEM_STYLE, ScrEventManager::SEM_ADDED},
        {SceneEvent::SCE_STYLE_REMOVING, "styleRemoving", ScrEventManager::SEM_STYLE, ScrEventManager::SEM_REMOVING},
    };

    for (const auto &row : table) {
        SceneEvent ev;
        ev.setType(row.type);
        LString cat;
        int src = 0, evt = 0;
        EXPECT_TRUE(ev.getCategory(cat, src, evt)) << row.category;
        EXPECT_EQ(cat, row.category);
        EXPECT_EQ(src, row.srcType) << row.category;
        EXPECT_EQ(evt, row.evtType) << row.category;
    }

    // A type outside the table is not delivered to scripts.
    SceneEvent unknown;
    LString cat;
    int src = 0, evt = 0;
    EXPECT_FALSE(unknown.getCategory(cat, src, evt));
}

// The JSON is the payload a script listener receives; quotes in the
// description are escaped so that the text stays parseable.
TEST(SceneEventTest, JSONCarriesTargetAndEscapedDescription)
{
    SceneEvent ev;
    ev.setType(SceneEvent::SCE_OBJ_ADDED);
    ev.setTarget(5);
    ev.setDescr("the \"new\" one");
    EXPECT_EQ(ev.getJSON(), "{\"target_uid\": 5,\"descr\": \"the \\\"new\\\" one\" }");
}
