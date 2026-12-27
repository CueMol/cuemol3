#include <gtest/gtest.h>
#include <common.h>
#include "qsys/ObjLoadEditInfo.hpp"
#include "qsys/Object.hpp"
#include "qsys/Renderer.hpp"

using qsys::ObjLoadEditInfo;

// An undo record can outlive its scene. Whatever it recorded (creation or
// destruction of an object or of a renderer), undo and redo then fail
// instead of dereferencing the scene.
TEST(ObjLoadEditInfoTest, RecordOfAVanishedSceneFailsToUndoAndRedo)
{
    ObjLoadEditInfo objCreate, objDestroy, rendCreate, rendDestroy;
    objCreate.setupObjCreate(qlib::invalid_uid, qsys::ObjectPtr());
    objDestroy.setupObjDestroy(qlib::invalid_uid, qsys::ObjectPtr());
    rendCreate.setupRendCreate(qlib::invalid_uid, qsys::RendererPtr());
    rendDestroy.setupRendDestroy(qlib::invalid_uid, qsys::RendererPtr());

    for (ObjLoadEditInfo *p : {&objCreate, &objDestroy, &rendCreate, &rendDestroy}) {
        EXPECT_FALSE(p->undo());
        EXPECT_FALSE(p->redo());
    }
}
