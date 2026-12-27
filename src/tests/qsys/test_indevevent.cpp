#include <gtest/gtest.h>
#include <common.h>
#include "qsys/InDevEvent.hpp"

using qlib::LString;
using qsys::InDevEvent;

// Each modifier bit answers exactly one predicate.
TEST(InDevEventTest, EachModifierBitAnswersItsOwnPredicate)
{
    const int bits[] = {InDevEvent::INDEV_SHIFT, InDevEvent::INDEV_CTRL, InDevEvent::INDEV_ALT,
                        InDevEvent::INDEV_LBTN,  InDevEvent::INDEV_MBTN, InDevEvent::INDEV_RBTN};
    for (int bit : bits) {
        InDevEvent ev;
        ev.setModifier(bit);
        EXPECT_EQ(ev.isShiftOn(), bit == InDevEvent::INDEV_SHIFT) << bit;
        EXPECT_EQ(ev.isCtrlOn(), bit == InDevEvent::INDEV_CTRL) << bit;
        EXPECT_EQ(ev.isAltOn(), bit == InDevEvent::INDEV_ALT) << bit;
        EXPECT_EQ(ev.isLButtonOn(), bit == InDevEvent::INDEV_LBTN) << bit;
        EXPECT_EQ(ev.isMButtonOn(), bit == InDevEvent::INDEV_MBTN) << bit;
        EXPECT_EQ(ev.isRButtonOn(), bit == InDevEvent::INDEV_RBTN) << bit;
    }
}

// The copy is written field by field (the event is copied on dispatch), so a
// field left out there is lost on the way to the listener.
TEST(InDevEventTest, CopyAndAssignmentCarryTheEventState)
{
    InDevEvent orig;
    orig.setType(InDevEvent::INDEV_WHEEL);
    orig.setModifier(InDevEvent::INDEV_SHIFT);
    orig.setConsumed(true);
    orig.setX(50);
    orig.setY(60);
    orig.setRootX(1050);
    orig.setRootY(2060);
    orig.setDeltaX(10);
    orig.setDeltaY(20);
    orig.setMoveX(5);
    orig.setMoveY(15);
    orig.setVeloX(3.0);
    orig.setVeloY(-2.5);

    InDevEvent copy(orig);
    InDevEvent assigned;
    assigned = orig;

    for (const InDevEvent *p : {&copy, &assigned}) {
        EXPECT_EQ(p->getType(), InDevEvent::INDEV_WHEEL);
        EXPECT_EQ(p->getModifier(), InDevEvent::INDEV_SHIFT);
        EXPECT_TRUE(p->isConsumed());
        EXPECT_EQ(p->getX(), 50);
        EXPECT_EQ(p->getY(), 60);
        EXPECT_EQ(p->getRootX(), 1050);
        EXPECT_EQ(p->getRootY(), 2060);
        EXPECT_EQ(p->getDeltaX(), 10);
        EXPECT_EQ(p->getDeltaY(), 20);
        EXPECT_EQ(p->getMoveX(), 5);
        EXPECT_EQ(p->getMoveY(), 15);
        EXPECT_DOUBLE_EQ(p->getVeloX(), 3.0);
        EXPECT_DOUBLE_EQ(p->getVeloY(), -2.5);
    }
}

// The JSON is the payload a script listener receives.
TEST(InDevEventTest, JSONCarriesPositionAndModifier)
{
    InDevEvent ev;
    ev.setX(10);
    ev.setY(20);
    ev.setModifier(InDevEvent::INDEV_SHIFT | InDevEvent::INDEV_LBTN);
    EXPECT_EQ(ev.getJSON(), "{ \"x\": 10, \"y\": 20, \"mod\": 9 }");
}
