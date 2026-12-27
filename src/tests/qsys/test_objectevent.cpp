#include <gtest/gtest.h>
#include <common.h>
#include "qsys/ObjectEvent.hpp"
#include "qsys/RendererEvent.hpp"
#include "qsys/ScrEventManager.hpp"
#include <qlib/LPropEvent.hpp>

using qlib::LString;
using qsys::ObjectEvent;
using qsys::RendererEvent;
using qsys::ScrEventManager;

namespace {

// Object and renderer events route to scripts the same way: the category is
// the event's own description, the source type tells the two apart.
template <class Event>
void expectCategory(int type, int srcType, int evtType)
{
    Event ev;
    ev.setType(type);
    ev.setDescr("someDescr");
    LString category;
    int nSrcType = 0, nEvtType = 0;
    EXPECT_TRUE(ev.getCategory(category, nSrcType, nEvtType));
    EXPECT_EQ(category, "someDescr");
    EXPECT_EQ(nSrcType, srcType);
    EXPECT_EQ(nEvtType, evtType);
}

template <class Event>
void expectUnknownTypeIsNotRouted()
{
    Event ev;
    LString category;
    int nSrcType = 0, nEvtType = 0;
    EXPECT_FALSE(ev.getCategory(category, nSrcType, nEvtType));
}

// A property change names the property and its parent; any other event
// carries the target and the description only.
template <class Event>
void expectJSON(int changedType, int propChgType)
{
    Event ev;
    ev.setType(changedType);
    ev.setTarget(10);
    ev.setDescr("changed");
    EXPECT_EQ(ev.getJSON(), "{\"target_uid\": 10,\"descr\": \"changed\" }");

    qlib::LPropEvent propEv("width");
    propEv.setParentName("coloring");
    ev.setType(propChgType);
    ev.setPropEvent(&propEv);
    EXPECT_EQ(ev.getJSON(), "{\"propname\": \"width\", \"parentname\": \"coloring\", "
                            "\"target_uid\": 10,\"descr\": \"changed\" }");
}

}  // namespace

TEST(ObjectEventTest, CategoryIsTheDescriptionUnderTheObjectSource)
{
    expectCategory<ObjectEvent>(ObjectEvent::OBE_CHANGED, ScrEventManager::SEM_OBJECT,
                                ScrEventManager::SEM_CHANGED);
    expectCategory<ObjectEvent>(ObjectEvent::OBE_PROPCHG, ScrEventManager::SEM_OBJECT,
                                ScrEventManager::SEM_PROPCHG);
    expectUnknownTypeIsNotRouted<ObjectEvent>();
}

TEST(RendererEventTest, CategoryIsTheDescriptionUnderTheRendererSource)
{
    expectCategory<RendererEvent>(RendererEvent::RNE_CHANGED, ScrEventManager::SEM_RENDERER,
                                  ScrEventManager::SEM_CHANGED);
    expectCategory<RendererEvent>(RendererEvent::RNE_PROPCHG, ScrEventManager::SEM_RENDERER,
                                  ScrEventManager::SEM_PROPCHG);
    expectUnknownTypeIsNotRouted<RendererEvent>();
}

TEST(ObjectEventTest, JSONNamesThePropertyOnlyForAPropertyChange)
{
    expectJSON<ObjectEvent>(ObjectEvent::OBE_CHANGED, ObjectEvent::OBE_PROPCHG);
    expectJSON<RendererEvent>(RendererEvent::RNE_CHANGED, RendererEvent::RNE_PROPCHG);
}
