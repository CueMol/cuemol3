#include <gtest/gtest.h>
#include <common.h>
#include "qsys/Scene.hpp"
#include "qsys/SceneManager.hpp"
#include "qsys/Camera.hpp"
#include "qsys/Object.hpp"
#include "qsys/TTYView.hpp"
#include "qsys/View.hpp"
#include "qsys/ScrEventManager.hpp"
#include <qlib/LScrCallBack.hpp>
#include <qlib/LVarArgs.hpp>
#include <filesystem>
#include <vector>

using qlib::LString;
using qsys::SceneManager;
using qsys::ScenePtr;
using qsys::CameraPtr;
using qsys::ObjectPtr;
using qsys::ViewPtr;

namespace {

class ConcreteObject : public qsys::Object {
public:
    qlib::LCloneableObject *clone() const override { return nullptr; }
};

// Counts the script events the event manager delivers.
class EventCounter : public qlib::LScrCallBack {
public:
    int count = 0;
    bool invoke(qlib::LVarArgs &) override { ++count; return true; }
    qlib::LCloneableObject *clone() const override { return nullptr; }
};

// Records the event type of each script event delivered, and can consume
// the event (stop it from reaching later slots).
class EventRecorder : public qlib::LScrCallBack {
public:
    std::vector<int> types;
    bool consume = false;
    bool invoke(qlib::LVarArgs &args) override
    {
        types.push_back(args.at(3).getIntValue());
        args.retval().setBoolValue(consume);
        return true;
    }
    qlib::LCloneableObject *clone() const override { return nullptr; }
};

class TTYViewFactory : public qsys::ViewFactory {
public:
    qsys::View *create() override { return new qsys::TTYView(); }
};

}  // namespace

class SceneTest : public ::testing::Test {
protected:
    ScenePtr m_pScene;

    void SetUp() override
    {
        qsys::View::setViewFactory(new TTYViewFactory());
        m_pScene = SceneManager::getInstance()->createScene();
    }

    void TearDown() override
    {
        if (!m_pScene.isnull()) {
            qlib::uid_t uid = m_pScene->getUID();
            m_pScene = ScenePtr();
            SceneManager::getInstance()->destroyScene(uid);
        }
        qsys::View::setViewFactory(nullptr);
    }
};

TEST_F(SceneTest, UIDIsValid)
{
    EXPECT_NE(m_pScene->getUID(), qlib::invalid_uid);
}

TEST_F(SceneTest, SetGetName)
{
    m_pScene->setName("testScene");
    EXPECT_EQ(m_pScene->getName(), LString("testScene"));
}

TEST_F(SceneTest, InitialObjectCountIsZero)
{
    EXPECT_EQ(m_pScene->getObjectCount(), 0);
}

TEST_F(SceneTest, AddObjectIncreasesCount)
{
    ObjectPtr pObj(new ConcreteObject());
    m_pScene->addObject(pObj);
    EXPECT_EQ(m_pScene->getObjectCount(), 1);
}

TEST_F(SceneTest, GetObjectByUID)
{
    ObjectPtr pObj(new ConcreteObject());
    qlib::uid_t uid = pObj->getUID();
    m_pScene->addObject(pObj);
    ObjectPtr pFound = m_pScene->getObject(uid);
    EXPECT_FALSE(pFound.isnull());
    EXPECT_EQ(pFound->getUID(), uid);
}

TEST_F(SceneTest, GetObjectByName)
{
    ObjectPtr pObj(new ConcreteObject());
    pObj->setName("myObj");
    m_pScene->addObject(pObj);
    ObjectPtr pFound = m_pScene->getObjectByName("myObj");
    EXPECT_FALSE(pFound.isnull());
    EXPECT_EQ(pFound->getName(), LString("myObj"));
}

TEST_F(SceneTest, GetObjectByInvalidUIDReturnsNull)
{
    ObjectPtr pFound = m_pScene->getObject(qlib::invalid_uid);
    EXPECT_TRUE(pFound.isnull());
}

TEST_F(SceneTest, DestroyObjectDecreasesCount)
{
    ObjectPtr pObj(new ConcreteObject());
    qlib::uid_t uid = pObj->getUID();
    m_pScene->addObject(pObj);
    pObj = ObjectPtr();
    m_pScene->destroyObject(uid);
    EXPECT_EQ(m_pScene->getObjectCount(), 0);
}

TEST_F(SceneTest, AddSameObjectTwiceReturnsFalse)
{
    ObjectPtr pObj(new ConcreteObject());
    EXPECT_TRUE(m_pScene->addObject(pObj));
    EXPECT_FALSE(m_pScene->addObject(pObj));
    EXPECT_EQ(m_pScene->getObjectCount(), 1);
}

TEST_F(SceneTest, InitialCameraCountIsZero)
{
    EXPECT_EQ(m_pScene->getCameraCount(), 0);
}

TEST_F(SceneTest, SetAndHasCamera)
{
    CameraPtr pCam(new qsys::Camera());
    m_pScene->setCamera("cam1", pCam);
    EXPECT_TRUE(m_pScene->hasCamera("cam1"));
}

TEST_F(SceneTest, HasCameraFalseForUnknown)
{
    EXPECT_FALSE(m_pScene->hasCamera("nonexistent"));
}

TEST_F(SceneTest, GetCameraReturnsCorrectZoom)
{
    CameraPtr pCam(new qsys::Camera());
    pCam->setZoom(75.0);
    m_pScene->setCamera("cam1", pCam);
    CameraPtr pFound = m_pScene->getCamera("cam1");
    ASSERT_FALSE(pFound.isnull());
    EXPECT_DOUBLE_EQ(pFound->getZoom(), 75.0);
}

TEST_F(SceneTest, SetCameraIncreasesCount)
{
    CameraPtr pCam(new qsys::Camera());
    m_pScene->setCamera("cam1", pCam);
    EXPECT_EQ(m_pScene->getCameraCount(), 1);
}

TEST_F(SceneTest, DestroyCameraReducesCount)
{
    CameraPtr pCam(new qsys::Camera());
    m_pScene->setCamera("cam1", pCam);
    m_pScene->destroyCamera("cam1");
    EXPECT_EQ(m_pScene->getCameraCount(), 0);
    EXPECT_FALSE(m_pScene->hasCamera("cam1"));
}

// "__current" (the live view point) is outside the undo history: changing it
// in a transaction neither adds an undo step nor drops the redo side, it
// holds no visibility flags, and it cannot be destroyed.
TEST_F(SceneTest, CurrentCameraIsOutsideUndoAndCannotBeDestroyed)
{
    // A scene holding only "__current" still counts as just created.
    m_pScene->setCamera(qsys::CURRENT_CAMERA_NAME, CameraPtr(new qsys::Camera()));
    EXPECT_TRUE(m_pScene->isJustCreated());

    ObjectPtr pObj(new ConcreteObject());
    m_pScene->addObject(pObj);

    m_pScene->startUndoTxn("named");
    m_pScene->setCamera("cam1", CameraPtr(new qsys::Camera()));
    m_pScene->commitUndoTxn();
    ASSERT_TRUE(m_pScene->undo(0));
    ASSERT_EQ(m_pScene->getRedoSize(), 1);

    CameraPtr pCam(new qsys::Camera());
    pCam->visAppend(pObj->getUID(), true, true);
    m_pScene->startUndoTxn("current");
    m_pScene->setCamera(qsys::CURRENT_CAMERA_NAME, pCam);
    m_pScene->setCamera(qsys::CURRENT_CAMERA_NAME, CameraPtr(new qsys::Camera()));
    m_pScene->getCameraRef(qsys::CURRENT_CAMERA_NAME)->saveVisSettings(m_pScene);
    m_pScene->commitUndoTxn();

    EXPECT_EQ(m_pScene->getUndoSize(), 0);
    EXPECT_EQ(m_pScene->getRedoSize(), 1);
    EXPECT_EQ(m_pScene->getCameraRef(qsys::CURRENT_CAMERA_NAME)->getVisSize(), 0);

    EXPECT_ANY_THROW(m_pScene->destroyCamera(qsys::CURRENT_CAMERA_NAME));
    EXPECT_TRUE(m_pScene->hasCamera(qsys::CURRENT_CAMERA_NAME));
}

// Changing a camera's visibility flags -- directly or by undo / redo -- tells
// the scene's listeners, so a GUI showing them (the Camera pane badge, the
// camera inspector) can follow.
TEST_F(SceneTest, CameraVisFlagChangesFireCameraEvents)
{
    ObjectPtr pObj(new ConcreteObject());
    m_pScene->addObject(pObj);
    m_pScene->setCamera("cam1", CameraPtr(new qsys::Camera()));
    CameraPtr pCam = m_pScene->getCameraRef("cam1");

    qsys::ScrEventManager *pSEM = qsys::ScrEventManager::getInstance();
    EventCounter *pCounter = new EventCounter();
    pSEM->addListener(qlib::LSCBPtr(pCounter));
    const int slot = pSEM->append("", qsys::ScrEventManager::SEM_CAMERA,
                                  qsys::ScrEventManager::SEM_CHANGED, m_pScene->getUID());

    m_pScene->startUndoTxn("vis");
    pCam->visAppend(pObj->getUID(), false, true);
    m_pScene->commitUndoTxn();
    EXPECT_EQ(pCounter->count, 1);
    ASSERT_TRUE(m_pScene->undo(0));
    EXPECT_EQ(pCounter->count, 2);

    pSEM->remove(slot);
    pSEM->removeListener(0);
}

// --- Object management logic ---

TEST_F(SceneTest, DestroyObjectWithInvalidUIDReturnsFalse)
{
    EXPECT_FALSE(m_pScene->destroyObject(qlib::invalid_uid));
}

TEST_F(SceneTest, DestroyAllObjectsClearsScene)
{
    m_pScene->addObject(ObjectPtr(new ConcreteObject()));
    m_pScene->addObject(ObjectPtr(new ConcreteObject()));
    m_pScene->destroyAllObjects();
    EXPECT_EQ(m_pScene->getObjectCount(), 0);
}

TEST_F(SceneTest, GetObjectByNameReturnsNullForUnknown)
{
    EXPECT_TRUE(m_pScene->getObjectByName("nosuchobj").isnull());
}

TEST_F(SceneTest, AddObjectSetsSceneID)
{
    ObjectPtr pObj(new ConcreteObject());
    m_pScene->addObject(pObj);
    EXPECT_EQ(pObj->getSceneID(), m_pScene->getUID());
}

TEST_F(SceneTest, GetAllObjectUIDsReturnsAllAdded)
{
    ObjectPtr pObj1(new ConcreteObject());
    ObjectPtr pObj2(new ConcreteObject());
    qlib::uid_t uid1 = pObj1->getUID();
    qlib::uid_t uid2 = pObj2->getUID();
    m_pScene->addObject(pObj1);
    m_pScene->addObject(pObj2);

    qlib::UIDList uids;
    int n = m_pScene->getAllObjectUIDs(uids);
    EXPECT_EQ(n, 2);
    bool found1 = std::find(uids.begin(), uids.end(), uid1) != uids.end();
    bool found2 = std::find(uids.begin(), uids.end(), uid2) != uids.end();
    EXPECT_TRUE(found1);
    EXPECT_TRUE(found2);
}

TEST_F(SceneTest, GetObjUIDListEmptyForEmptyScene)
{
    EXPECT_TRUE(m_pScene->getObjUIDList().isEmpty());
}

TEST_F(SceneTest, GetObjUIDListContainsUID)
{
    ObjectPtr pObj(new ConcreteObject());
    qlib::uid_t uid = pObj->getUID();
    m_pScene->addObject(pObj);
    LString list = m_pScene->getObjUIDList();
    LString expected = LString::format("%d", uid);
    EXPECT_EQ(list, expected);
}

// --- Active object ---

TEST_F(SceneTest, InitialActiveObjIDIsInvalid)
{
    EXPECT_EQ(m_pScene->getActiveObjID(), qlib::invalid_uid);
}

TEST_F(SceneTest, SetActiveObjIDStoresCorrectly)
{
    ObjectPtr pObj(new ConcreteObject());
    qlib::uid_t uid = pObj->getUID();
    m_pScene->addObject(pObj);
    m_pScene->setActiveObjID(uid);
    EXPECT_EQ(m_pScene->getActiveObjID(), uid);
}

TEST_F(SceneTest, SetActiveObjIDThrowsForInvalidUID)
{
    EXPECT_THROW(m_pScene->setActiveObjID(qlib::invalid_uid), qlib::IllegalArgumentException);
}

// --- Camera logic ---

TEST_F(SceneTest, SetCameraOverwriteKeepsCountSame)
{
    CameraPtr pCam1(new qsys::Camera());
    pCam1->setZoom(10.0);
    m_pScene->setCamera("cam1", pCam1);

    CameraPtr pCam2(new qsys::Camera());
    pCam2->setZoom(20.0);
    m_pScene->setCamera("cam1", pCam2);

    EXPECT_EQ(m_pScene->getCameraCount(), 1);
    CameraPtr pFound = m_pScene->getCamera("cam1");
    ASSERT_FALSE(pFound.isnull());
    EXPECT_DOUBLE_EQ(pFound->getZoom(), 20.0);
}

TEST_F(SceneTest, GetCameraReturnsCopyNotReference)
{
    CameraPtr pCam(new qsys::Camera());
    pCam->setZoom(50.0);
    m_pScene->setCamera("cam1", pCam);

    // getCamera() returns a copy; mutating it must not affect stored camera
    CameraPtr pCopy = m_pScene->getCamera("cam1");
    pCopy->setZoom(99.0);

    CameraPtr pAgain = m_pScene->getCamera("cam1");
    EXPECT_DOUBLE_EQ(pAgain->getZoom(), 50.0);
}

TEST_F(SceneTest, DestroyCameraForNonExistentReturnsFalse)
{
    EXPECT_FALSE(m_pScene->destroyCamera("nosuchcam"));
}

// --- Scene state ---

TEST_F(SceneTest, IsJustCreatedTrueForFreshScene)
{
    EXPECT_TRUE(m_pScene->isJustCreated());
}

TEST_F(SceneTest, IsJustCreatedFalseAfterAddObject)
{
    ObjectPtr pObj(new ConcreteObject());
    m_pScene->addObject(pObj);
    EXPECT_FALSE(m_pScene->isJustCreated());
}

TEST_F(SceneTest, ClearAllDataRemovesObjectsAndCameras)
{
    m_pScene->addObject(ObjectPtr(new ConcreteObject()));
    CameraPtr pCam(new qsys::Camera());
    m_pScene->setCamera("cam1", pCam);

    m_pScene->clearAllData();

    EXPECT_EQ(m_pScene->getObjectCount(), 0);
    EXPECT_EQ(m_pScene->getCameraCount(), 0);
}

// --- Source path ---

TEST_F(SceneTest, SetGetSource)
{
    m_pScene->setSource("/some/path/scene.qsc");
    EXPECT_EQ(m_pScene->getSource(), LString("/some/path/scene.qsc"));
}

TEST_F(SceneTest, GetBasePathReturnsParentDirectory)
{
    m_pScene->setSource("/some/path/scene.qsc");
    EXPECT_EQ(m_pScene->getBasePath(), LString("/some/path"));
}

// --- View management ---

TEST_F(SceneTest, InitialViewCountIsZero)
{
    EXPECT_EQ(m_pScene->getViewCount(), 0);
}

TEST_F(SceneTest, CreateViewIncreasesCount)
{
    m_pScene->createView();
    EXPECT_EQ(m_pScene->getViewCount(), 1);
}

TEST_F(SceneTest, GetViewByUID)
{
    ViewPtr pView = m_pScene->createView();
    ASSERT_FALSE(pView.isnull());
    qlib::uid_t uid = pView->getUID();
    ViewPtr pFound = m_pScene->getView(uid);
    ASSERT_FALSE(pFound.isnull());
    EXPECT_EQ(pFound->getUID(), uid);
}

TEST_F(SceneTest, GetViewByName)
{
    ViewPtr pView = m_pScene->createView();
    ASSERT_FALSE(pView.isnull());
    pView->setName("myView");
    ViewPtr pFound = m_pScene->getViewByName("myView");
    ASSERT_FALSE(pFound.isnull());
    EXPECT_EQ(pFound->getName(), LString("myView"));
}

TEST_F(SceneTest, GetViewByInvalidUIDReturnsNull)
{
    EXPECT_TRUE(m_pScene->getView(qlib::invalid_uid).isnull());
}

TEST_F(SceneTest, DestroyViewDecreasesCount)
{
    ViewPtr pView = m_pScene->createView();
    ASSERT_FALSE(pView.isnull());
    qlib::uid_t uid = pView->getUID();
    pView = ViewPtr();
    m_pScene->destroyView(uid);
    EXPECT_EQ(m_pScene->getViewCount(), 0);
}

TEST_F(SceneTest, DestroyViewWithInvalidUIDReturnsFalse)
{
    EXPECT_FALSE(m_pScene->destroyView(qlib::invalid_uid));
}

TEST_F(SceneTest, InitialActiveViewIDIsInvalid)
{
    EXPECT_EQ(m_pScene->getActiveViewID(), qlib::invalid_uid);
}

TEST_F(SceneTest, SetActiveViewIDStoresCorrectly)
{
    ViewPtr pView = m_pScene->createView();
    ASSERT_FALSE(pView.isnull());
    qlib::uid_t uid = pView->getUID();
    m_pScene->setActiveViewID(uid);
    EXPECT_EQ(m_pScene->getActiveViewID(), uid);
    ASSERT_FALSE(m_pScene->getActiveView().isnull());
    EXPECT_EQ(m_pScene->getActiveView()->getUID(), uid);
}

TEST_F(SceneTest, SetActiveViewIDThrowsForInvalidUID)
{
    EXPECT_THROW(m_pScene->setActiveViewID(qlib::invalid_uid), qlib::IllegalArgumentException);
}

TEST_F(SceneTest, CreateViewSetsSceneID)
{
    ViewPtr pView = m_pScene->createView();
    ASSERT_FALSE(pView.isnull());
    EXPECT_EQ(pView->getSceneID(), m_pScene->getUID());
}

// AA (aa_method / aaJitterLevel) is independent of AO: the settings hold
// their values regardless of the AO flag, and toggling AO does not touch them.
TEST_F(SceneTest, AAPropsAreIndependentOfAO)
{
    m_pScene->setAOEnabled(false);
    m_pScene->setAAMethod(qsys::Scene::AA_SMAA);
    m_pScene->setAAJitterLevel(3);
    EXPECT_EQ(m_pScene->getAAMethod(), qsys::Scene::AA_SMAA);
    EXPECT_EQ(m_pScene->getAAJitterLevel(), 3);

    m_pScene->setAOEnabled(true);
    EXPECT_EQ(m_pScene->getAAMethod(), qsys::Scene::AA_SMAA);
    EXPECT_EQ(m_pScene->getAAJitterLevel(), 3);
}

// requiresFramePipeline() decides whether drawScene routes the frame through
// the off-screen pipeline: AO, spatial post-AA, or temporal jitter each
// require it on their own; all off = legacy direct (MSAA) rendering.
TEST_F(SceneTest, RequiresFramePipelineContract)
{
    // Default scene: AO off, aa_method fxaa, jitter 0 -> pipeline required
    // (the default AA is deliberately active without AO).
    EXPECT_FALSE(m_pScene->isAOEnabled());
    EXPECT_EQ(m_pScene->getAAMethod(), qsys::Scene::AA_FXAA);
    EXPECT_EQ(m_pScene->getAAJitterLevel(), 0);
    EXPECT_TRUE(m_pScene->requiresFramePipeline());

    m_pScene->setAAMethod(qsys::Scene::AA_NONE);
    EXPECT_FALSE(m_pScene->requiresFramePipeline());

    m_pScene->setAAJitterLevel(2);
    EXPECT_TRUE(m_pScene->requiresFramePipeline());

    m_pScene->setAAJitterLevel(0);
    m_pScene->setAOEnabled(true);
    EXPECT_TRUE(m_pScene->requiresFramePipeline());

    m_pScene->setAOEnabled(false);
    m_pScene->setAAMethod(qsys::Scene::AA_SMAA);
    EXPECT_TRUE(m_pScene->requiresFramePipeline());
}

// The SMAA edge-detection threshold is a tunable scene property; 0.05 (the
// SMAA "Ultra" preset) is the deliberate default so object-object silhouettes
// with modest color contrast are still antialiased.
TEST_F(SceneTest, SmaaThresholdDefaultAndSetGet)
{
    EXPECT_DOUBLE_EQ(m_pScene->getAASmaaThreshold(), 0.05);
    m_pScene->setAASmaaThreshold(0.12);
    EXPECT_DOUBLE_EQ(m_pScene->getAASmaaThreshold(), 0.12);
}

// --- camera visibility settings survive copies ---

namespace {

// A camera whose vis flags hide the (only) object of the scene.
CameraPtr makeCameraHidingObject(qlib::uid_t objUID)
{
    CameraPtr pCam(new qsys::Camera());
    pCam->setName("cam1");
    pCam->visAppend(objUID, false, true);
    return pCam;
}

}  // namespace

TEST_F(SceneTest, GetCameraCopyKeepsVisSettings)
{
    ObjectPtr pObj(new ConcreteObject());
    pObj->setName("mol1");
    m_pScene->addObject(pObj);

    m_pScene->setCamera("cam1", makeCameraHidingObject(pObj->getUID()));

    // getCamera() hands out a copy (scripts, exporters, lightweight viewer)
    CameraPtr pCopy = m_pScene->getCamera("cam1");
    ASSERT_FALSE(pCopy.isnull());
    EXPECT_EQ(pCopy->getVisSize(), 1);
    EXPECT_NE(pCopy->getVisSetJSON().indexOf("\"visible\":false"), -1);
}

TEST_F(SceneTest, UndoOfSetCameraRestoresVisSettings)
{
    ObjectPtr pObj(new ConcreteObject());
    pObj->setName("mol1");
    m_pScene->addObject(pObj);
    m_pScene->setCamera("cam1", makeCameraHidingObject(pObj->getUID()));
    ASSERT_EQ(m_pScene->getCameraRef("cam1")->getVisSize(), 1);

    // overwriting the camera (e.g. "save view to camera" without vis flags)
    // drops the flags; the edit info holds copies of both cameras
    m_pScene->startUndoTxn("Change camera cam1");
    m_pScene->setCamera("cam1", CameraPtr(new qsys::Camera()));
    m_pScene->commitUndoTxn();
    EXPECT_EQ(m_pScene->getCameraRef("cam1")->getVisSize(), 0);

    ASSERT_TRUE(m_pScene->getUndoMgr()->undo());
    EXPECT_EQ(m_pScene->getCameraRef("cam1")->getVisSize(), 1);

    ASSERT_TRUE(m_pScene->getUndoMgr()->redo());
    EXPECT_EQ(m_pScene->getCameraRef("cam1")->getVisSize(), 0);
}

TEST_F(SceneTest, ViewCameraDoesNotCarryVisSettings)
{
    ObjectPtr pObj(new ConcreteObject());
    pObj->setName("mol1");
    m_pScene->addObject(pObj);
    m_pScene->setCamera("cam1", makeCameraHidingObject(pObj->getUID()));

    ViewPtr pView = m_pScene->createView();
    ASSERT_FALSE(pView.isnull());

    // loading a named camera into the view only takes its geometry, so saving
    // the view to another camera must not spread the vis flags around
    m_pScene->loadViewFromCam(pView->getUID(), "cam1");
    EXPECT_EQ(pView->getCamera()->getVisSize(), 0);

    m_pScene->saveViewToCam(pView->getUID(), "cam2");
    EXPECT_EQ(m_pScene->getCameraRef("cam2")->getVisSize(), 0);
    EXPECT_EQ(m_pScene->getCameraRef("cam1")->getVisSize(), 1);
}

// --- Undo of adding an object, on a real scene ---

// An object added inside a transaction leaves the scene on undo and comes
// back on redo as the same object; a rolled-back transaction leaves
// neither the object nor an undo step.
TEST_F(SceneTest, AddingAnObjectIsUndoneRedoneAndRolledBack)
{
    ObjectPtr pObj(new ConcreteObject());
    m_pScene->startUndoTxn("add");
    ASSERT_TRUE(m_pScene->addObject(pObj));
    m_pScene->commitUndoTxn();
    const qlib::uid_t uid = pObj->getUID();
    EXPECT_EQ(m_pScene->getObjectCount(), 1);
    EXPECT_EQ(m_pScene->getUndoSize(), 1);

    ASSERT_TRUE(m_pScene->undo(0));
    EXPECT_EQ(m_pScene->getObjectCount(), 0);
    EXPECT_TRUE(m_pScene->getObject(uid).isnull());

    ASSERT_TRUE(m_pScene->redo(0));
    EXPECT_EQ(m_pScene->getObjectCount(), 1);
    EXPECT_EQ(m_pScene->getObject(uid).get(), pObj.get());

    m_pScene->startUndoTxn("add and give up");
    ASSERT_TRUE(m_pScene->addObject(ObjectPtr(new ConcreteObject())));
    m_pScene->rollbackUndoTxn();
    EXPECT_EQ(m_pScene->getObjectCount(), 1);
    EXPECT_EQ(m_pScene->getUndoSize(), 1);
}

// --- Object events ---

// Adding an object tells the scene's listeners once, and so does taking
// it out -- whether by undo, redo or destroyObject.
TEST_F(SceneTest, ObjectAddAndRemoveFireOneEventEach)
{
    typedef qsys::ScrEventManager SEM;
    SEM *pSEM = SEM::getInstance();
    EventRecorder *pRec = new EventRecorder();
    pSEM->addListener(qlib::LSCBPtr(pRec));
    const int slotAdd = pSEM->append("", SEM::SEM_OBJECT, SEM::SEM_ADDED, m_pScene->getUID());
    const int slotRem = pSEM->append("", SEM::SEM_OBJECT, SEM::SEM_REMOVING, m_pScene->getUID());

    ObjectPtr pObj(new ConcreteObject());
    m_pScene->startUndoTxn("add");
    m_pScene->addObject(pObj);
    m_pScene->commitUndoTxn();
    EXPECT_EQ(pRec->types, (std::vector<int>{SEM::SEM_ADDED}));

    ASSERT_TRUE(m_pScene->undo(0));
    ASSERT_TRUE(m_pScene->redo(0));
    EXPECT_EQ(pRec->types,
              (std::vector<int>{SEM::SEM_ADDED, SEM::SEM_REMOVING, SEM::SEM_ADDED}));

    ASSERT_TRUE(m_pScene->destroyObject(pObj->getUID()));
    EXPECT_EQ(pRec->types.back(), SEM::SEM_REMOVING);
    EXPECT_EQ(pRec->types.size(), 4u);

    pSEM->remove(slotAdd);
    pSEM->remove(slotRem);
    pSEM->removeListener(0);
}

// A slot receives only what its filter matches (here: the source scene),
// and a callback that returns true stops the event from reaching the
// slots after it.
TEST_F(SceneTest, EventSlotsFilterBySourceAndStopWhenConsumed)
{
    typedef qsys::ScrEventManager SEM;
    SEM *pSEM = SEM::getInstance();
    EventRecorder *pRec = new EventRecorder();
    pSEM->addListener(qlib::LSCBPtr(pRec));

    ScenePtr pOther = SceneManager::getInstance()->createScene();
    const int slotOther = pSEM->append("", SEM::SEM_OBJECT, SEM::SEM_ADDED, pOther->getUID());
    const int slot1 = pSEM->append("", SEM::SEM_OBJECT, SEM::SEM_ADDED, m_pScene->getUID());
    const int slot2 = pSEM->append("", SEM::SEM_OBJECT, SEM::SEM_ANY, m_pScene->getUID());

    // two slots match this scene's event, none of them the other scene's
    m_pScene->addObject(ObjectPtr(new ConcreteObject()));
    EXPECT_EQ(pRec->types.size(), 2u);

    pRec->types.clear();
    pRec->consume = true;
    m_pScene->addObject(ObjectPtr(new ConcreteObject()));
    EXPECT_EQ(pRec->types.size(), 1u);

    pSEM->remove(slotOther);
    pSEM->remove(slot1);
    pSEM->remove(slot2);
    pSEM->removeListener(0);
    SceneManager::getInstance()->destroyScene(pOther->getUID());
}

// --- Source paths of linked files ---

// A scene file stores the source of a linked file as a path relative to
// the scene, with the absolute path as the fallback (alt_src), whichever
// of the two forms it was given. A scene that has no file yet cannot
// convert and keeps the one form it has.
TEST_F(SceneTest, SourcePathsAreStoredRelativeWithAnAbsoluteFallback)
{
    namespace fs = std::filesystem;
    const fs::path root = fs::temp_directory_path() / "cm_scene_paths";
    const LString absFile((root / "data" / "a.pdb").string().c_str());
    const fs::path relFile = fs::path("..") / "data" / "a.pdb";
    const LString none;

    auto same = [](const LString &got, const fs::path &want) {
        return fs::path(got.c_str()) == want;
    };

    // no scene file yet
    std::pair<LString, LString> r = m_pScene->convSrcPaths(absFile, none);
    EXPECT_EQ(r.first, absFile);
    EXPECT_TRUE(r.second.isEmpty());

    m_pScene->setSource(LString((root / "scenes" / "s.qsc").string().c_str()));

    r = m_pScene->convSrcPaths(absFile, none);
    EXPECT_TRUE(same(r.first, relFile)) << r.first.c_str();
    EXPECT_EQ(r.second, absFile);

    r = m_pScene->convSrcPaths(LString(relFile.string().c_str()), none);
    EXPECT_TRUE(same(r.first, relFile)) << r.first.c_str();
    EXPECT_TRUE(same(r.second, root / "data" / "a.pdb")) << r.second.c_str();

    // given both forms, in either slot: relative goes to src
    r = m_pScene->convSrcPaths(absFile, "kept/as/given.pdb");
    EXPECT_EQ(r.first, LString("kept/as/given.pdb"));
    EXPECT_EQ(r.second, absFile);

    r = m_pScene->convSrcPaths(none, none);
    EXPECT_TRUE(r.first.isEmpty());
    EXPECT_TRUE(r.second.isEmpty());
}
