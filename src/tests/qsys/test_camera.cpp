#include <gtest/gtest.h>
#include <common.h>
#include <memory>
#include <utility>
#include "qlib/LDOM2Tree.hpp"
#include "qsys/Camera.hpp"

using qsys::Camera;

TEST(CameraTest, CamDistClamping)
{
    Camera cam;
    cam.setCamDist(0.05);       // too small → 0.1
    EXPECT_DOUBLE_EQ(cam.getCamDist(), 0.1);
    cam.setCamDist(20000.0);    // too large → 10000.0
    EXPECT_DOUBLE_EQ(cam.getCamDist(), 10000.0);
    cam.setCamDist(500.0);
    EXPECT_DOUBLE_EQ(cam.getCamDist(), 500.0);
}

TEST(CameraTest, ZoomClamping)
{
    Camera cam;
    cam.setZoom(0.0);           // < F_EPS4 → F_EPS4
    EXPECT_DOUBLE_EQ(cam.getZoom(), F_EPS4);
    cam.setZoom(100.0);
    EXPECT_DOUBLE_EQ(cam.getZoom(), 100.0);
}

TEST(CameraTest, SlabDepthClamping)
{
    Camera cam;
    cam.setSlabDepth(0.05);     // too small → 0.1
    EXPECT_DOUBLE_EQ(cam.getSlabDepth(), 0.1);
    cam.setSlabDepth(20000.0);  // too large → 10000.0
    EXPECT_DOUBLE_EQ(cam.getSlabDepth(), 10000.0);
    cam.setSlabDepth(100.0);
    EXPECT_DOUBLE_EQ(cam.getSlabDepth(), 100.0);
}

// The copy is written field by field; Scene::getCamera(), the undo records
// and the view's current camera all work on copies.
TEST(CameraTest, CopyAndAssignmentCarryTheViewState)
{
    Camera orig;
    orig.setName("orig");
    orig.setZoom(80.0);
    orig.setSlabDepth(30.0);
    orig.setCamDist(150.0);
    orig.setStereoMode(Camera::CSM_CROSS);
    orig.setPerspec(true);

    Camera copy(orig);
    Camera assigned;
    assigned = orig;

    for (const Camera *p : {&copy, &assigned}) {
        EXPECT_EQ(p->getName(), "orig");
        EXPECT_DOUBLE_EQ(p->getZoom(), 80.0);
        EXPECT_DOUBLE_EQ(p->getSlabDepth(), 30.0);
        EXPECT_DOUBLE_EQ(p->getCamDist(), 150.0);
        EXPECT_EQ(p->getStereoMode(), Camera::CSM_CROSS);
        EXPECT_TRUE(p->isPerspec());
    }
}

// equals() decides whether a view already shows a saved camera: the name and
// every part of the view state take part.
TEST(CameraTest, EqualsComparesTheNameAndTheViewState)
{
    Camera ref;
    ref.setName("cam");

    Camera same;
    same.setName("cam");
    EXPECT_TRUE(ref.equals(same));

    Camera otherName(ref);
    otherName.setName("cam2");
    EXPECT_FALSE(ref.equals(otherName));

    Camera otherZoom(ref);
    otherZoom.setZoom(80.0);
    EXPECT_FALSE(ref.equals(otherZoom));

    Camera otherSlab(ref);
    otherSlab.setSlabDepth(80.0);
    EXPECT_FALSE(ref.equals(otherSlab));

    Camera otherDist(ref);
    otherDist.setCamDist(80.0);
    EXPECT_FALSE(ref.equals(otherDist));

    Camera otherPerspec(ref);
    otherPerspec.setPerspec(true);
    EXPECT_FALSE(ref.equals(otherPerspec));

    Camera otherStereo(ref);
    otherStereo.setStereoMode(Camera::CSM_PARA);
    EXPECT_FALSE(ref.equals(otherStereo));
}

// The enum properties are known by their string IDs to scene files, scripts
// and the app.
TEST(CameraTest, EnumPropertyIDs)
{
    Camera cam;
    const std::pair<const char *, int> stereo[] = {{"none", Camera::CSM_NONE},
                                                   {"para", Camera::CSM_PARA},
                                                   {"cross", Camera::CSM_CROSS},
                                                   {"hardware", Camera::CSM_HW_QBUF}};
    for (const auto &e : stereo) {
        cam.setPropStr("stereoMode", e.first);
        EXPECT_EQ(cam.getStereoMode(), e.second) << e.first;
    }
    const std::pair<const char *, int> mark[] = {{"none", Camera::CCM_NONE},
                                                 {"crosshair", Camera::CCM_CROSS},
                                                 {"axis", Camera::CCM_AXIS}};
    for (const auto &e : mark) {
        cam.setPropStr("centerMark", e.first);
        EXPECT_EQ(cam.getCenterMark(), e.second) << e.first;
    }
}

TEST(CameraTest, VisSettingEmpty)
{
    Camera cam;
    EXPECT_EQ(cam.getVisSize(), 0);
    EXPECT_EQ(cam.getVisSetJSON(), "{}");
}

namespace {

// Builds a <camera> node with a <visibilities> child, the shape a camera
// serialized with vis flags has before the scene finishes loading.
qlib::LDom2Node *makeCameraNodeWithVisibilities()
{
    qlib::LDom2Node *pCam = new qlib::LDom2Node();
    pCam->setTagName("camera");

    qlib::LDom2Node *pVis = new qlib::LDom2Node();
    pVis->setTagName("visibilities");

    qlib::LDom2Node *pObj = new qlib::LDom2Node();
    pObj->setTagName("object");
    pObj->setStrAttr("target", "mol1");
    pObj->setValue("false");
    pVis->appendChild(pObj);

    pCam->appendChild(pVis);
    return pCam;
}

}  // namespace

TEST(CameraTest, ClearVisSettingsDropsUnconvertedNodes)
{
    // A camera read from a file keeps the <visibilities> node until the
    // scene finishes loading (notifyLoaded). Clearing before that used to
    // walk an empty map because getVisSize() reports the pending node as 1.
    std::unique_ptr<qlib::LDom2Node> pNode(makeCameraNodeWithVisibilities());
    Camera cam;
    cam.readFrom2(pNode.get());
    ASSERT_EQ(cam.getVisSize(), 1);

    cam.clearVisSettings();
    EXPECT_EQ(cam.getVisSize(), 0);

    // clearing twice stays a no-op
    cam.clearVisSettings();
    EXPECT_EQ(cam.getVisSize(), 0);
}

TEST(CameraTest, ReadFrom2ReplacesPendingVisibilities)
{
    std::unique_ptr<qlib::LDom2Node> pNode(makeCameraNodeWithVisibilities());
    Camera cam;
    cam.readFrom2(pNode.get());
    cam.readFrom2(pNode.get());  // second read must not leak the first node
    EXPECT_EQ(cam.getVisSize(), 1);
    cam.clearVisSettings();
    EXPECT_EQ(cam.getVisSize(), 0);
}

TEST(CameraTest, CopyKeepsPendingVisibilityNodesWithoutSharingThem)
{
    // Scene::getCamera(), the undo/redo edit info and the lightweight viewer
    // all work on copies; a copy that dropped the vis settings silently lost
    // them for the user.
    std::unique_ptr<qlib::LDom2Node> pNode(makeCameraNodeWithVisibilities());
    Camera orig;
    orig.readFrom2(pNode.get());
    ASSERT_EQ(orig.getVisSize(), 1);

    Camera copy(orig);
    EXPECT_EQ(copy.getVisSize(), 1);

    Camera assigned;
    assigned = orig;
    EXPECT_EQ(assigned.getVisSize(), 1);

    // the node tree is deep-copied: clearing one camera leaves the others
    copy.clearVisSettings();
    EXPECT_EQ(copy.getVisSize(), 0);
    EXPECT_EQ(orig.getVisSize(), 1);
    EXPECT_EQ(assigned.getVisSize(), 1);
}
