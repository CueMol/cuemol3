#include <gtest/gtest.h>
#include <common.h>
#include "qsys/ViewEvent.hpp"
#include "qsys/ScrEventManager.hpp"

using qlib::LString;
using qsys::ViewEvent;
using qsys::ScrEventManager;

// Scripts subscribe to view events by category name and event type.
TEST(ViewEventTest, EveryEventTypeMapsToItsScriptCategory)
{
    const struct {
        int type;
        const char *category;
        int evtType;
    } table[] = {
        {ViewEvent::VWE_PROPCHG, "viewPropChanged", ScrEventManager::SEM_PROPCHG},
        {ViewEvent::VWE_PROPCHG_DRG, "viewPropChgDragging", ScrEventManager::SEM_PROPCHG},
        {ViewEvent::VWE_ACTIVATED, "viewActivated", ScrEventManager::SEM_OTHER},
        {ViewEvent::VWE_SIZECHG, "viewSizeChanged", ScrEventManager::SEM_CHANGED},
    };

    for (const auto &row : table) {
        ViewEvent ev;
        ev.setType(row.type);
        LString cat;
        int tgt = 0, evt = 0;
        EXPECT_TRUE(ev.getCategory(cat, tgt, evt)) << row.category;
        EXPECT_EQ(cat, row.category);
        EXPECT_EQ(tgt, ScrEventManager::SEM_VIEW) << row.category;
        EXPECT_EQ(evt, row.evtType) << row.category;
    }

    // A type outside the table is not delivered to scripts.
    ViewEvent unknown;
    LString cat;
    int tgt = 0, evt = 0;
    EXPECT_FALSE(unknown.getCategory(cat, tgt, evt));
}

// The listener tells a change during a drag from the final one by the
// "dragging" flag. Without a property event the description stands in for
// the property name; an event that is not a property change has none.
TEST(ViewEventTest, JSONFlagsDraggingAndNamesTheProperty)
{
    ViewEvent ev;
    ev.setTarget(8);
    ev.setDescr("zoom");

    ev.setType(ViewEvent::VWE_PROPCHG);
    EXPECT_EQ(ev.getJSON(),
              "{\"dragging\": false, \"propname\": \"zoom\", \"target_uid\": 8,\"descr\": \"zoom\" }");

    ev.setType(ViewEvent::VWE_PROPCHG_DRG);
    EXPECT_EQ(ev.getJSON(),
              "{\"dragging\": true, \"propname\": \"zoom\", \"target_uid\": 8,\"descr\": \"zoom\" }");

    ev.setType(ViewEvent::VWE_SIZECHG);
    EXPECT_EQ(ev.getJSON(), "{\"dragging\": false, \"target_uid\": 8,\"descr\": \"zoom\" }");
}
