#include <gtest/gtest.h>
#include <common.h>
#include "qsys/ViewInputConfig.hpp"

using qsys::ViewInputConfig;
using qlib::LString;

// ViewInputConfig is a singleton initialized by qsys::init("") in test_main.cpp.

// gpu_pick is the user switch for the GPU ID-buffer pick pass: on by default
// (renderer-accurate picking wherever the backend supports it), and a plain
// flag so the Settings toggle takes effect on the next hit test.
TEST(ViewInputConfigTest, GpuPickDefaultsOnAndToggles)
{
    ViewInputConfig *pVIC = ViewInputConfig::getInstance();
    EXPECT_TRUE(pVIC->isGpuPick());
    pVIC->setGpuPick(false);
    EXPECT_FALSE(pVIC->isGpuPick());
    pVIC->setGpuPick(true);
    EXPECT_TRUE(pVIC->isGpuPick());
    // The hover highlight colour has a default (the overlay never reads null).
    EXPECT_FALSE(pVIC->getHoverHlColor().isnull());
}

TEST(ViewInputConfigTest, SetBindingAndGetBinding)
{
    ViewInputConfig *pVIC = ViewInputConfig::getInstance();
    // bind VIEW_ROTX to LBUTTON | MOUSE_X
    pVIC->setBinding(ViewInputConfig::VIEW_ROTX, "LBUTTON|MOUSE_X");
    LString s = pVIC->getBinding(ViewInputConfig::VIEW_ROTX);
    EXPECT_FALSE(s.isEmpty());
    EXPECT_GE(s.indexOf("LBUTTON"), 0);
    EXPECT_GE(s.indexOf("MOUSE_X"), 0);
}

// An operation loses its bindings through removeBindings() or by being bound
// to the empty string (what the settings UI sends for "none").
TEST(ViewInputConfigTest, BindingsAreClearedByRemoveOrByAnEmptyString)
{
    ViewInputConfig *pVIC = ViewInputConfig::getInstance();

    pVIC->setBinding(ViewInputConfig::VIEW_ROTY, "RBUTTON|MOUSE_Y");
    EXPECT_FALSE(pVIC->getBinding(ViewInputConfig::VIEW_ROTY).isEmpty());
    pVIC->removeBindings(ViewInputConfig::VIEW_ROTY);
    EXPECT_TRUE(pVIC->getBinding(ViewInputConfig::VIEW_ROTY).isEmpty());

    pVIC->setBinding(ViewInputConfig::VIEW_ROTZ, "SHIFT|MOUSE_X");
    EXPECT_FALSE(pVIC->getBinding(ViewInputConfig::VIEW_ROTZ).isEmpty());
    pVIC->setBinding(ViewInputConfig::VIEW_ROTZ, "");
    EXPECT_TRUE(pVIC->getBinding(ViewInputConfig::VIEW_ROTZ).isEmpty());
}

TEST(ViewInputConfigTest, MultipleBindingsForSameID)
{
    ViewInputConfig *pVIC = ViewInputConfig::getInstance();
    // comma-separated list assigns multiple modifier combos to one operation
    pVIC->setBinding(ViewInputConfig::VIEW_ZOOM, "WHEEL1,CTRL|MOUSE_Y");
    LString s = pVIC->getBinding(ViewInputConfig::VIEW_ZOOM);
    EXPECT_GE(s.indexOf("WHEEL1"), 0);
    EXPECT_GE(s.indexOf("MOUSE_Y"), 0);
}
