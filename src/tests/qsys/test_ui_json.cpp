// -*-Mode: C++;-*-
//
// The JSON the application reads from the engine: the scene tree, the camera
// list and the property dump. The readers are the worker services of the app,
// whose own tests feed hand-written samples; these tests pin what the engine
// really writes.
//

#include <gtest/gtest.h>
#include <common.h>

#include <cctype>
#include <string>

#include <qlib/LScriptable.hpp>
#include "qsys/Camera.hpp"
#include "qsys/Object.hpp"
#include "qsys/RendGroup.hpp"
#include "qsys/Renderer.hpp"
#include "qsys/Scene.hpp"
#include "qsys/SceneManager.hpp"

using qlib::LString;
using qsys::CameraPtr;
using qsys::ObjectPtr;
using qsys::RendererPtr;
using qsys::SceneManager;
using qsys::ScenePtr;

namespace {

class JsonObject : public qsys::Object
{
public:
    qlib::LCloneableObject *clone() const override { return nullptr; }
};

class JsonRenderer : public qsys::Renderer
{
public:
    const char *getTypeName() const override { return "jsontest"; }
    bool isCompatibleObj(ObjectPtr) const override { return true; }
    qlib::Vector4D getCenter() const override { return qlib::Vector4D(); }
    void display(gfx::DisplayContext *) override {}
    void unloading() override {}
    qlib::LCloneableObject *clone() const override { return nullptr; }
};

/// The JSON text without its white space, which is layout only (no name used
/// here holds a blank).
std::string compact(const LString &json)
{
    std::string rval;
    for (const char *p = json.c_str(); *p != '\0'; ++p) {
        if (!std::isspace(static_cast<unsigned char>(*p))) rval += *p;
    }
    return rval;
}

std::string id(qlib::uid_t uid)
{
    return "\"ID\":" + std::to_string(uid);
}

}  // namespace

class UiJsonTest : public ::testing::Test
{
protected:
    ScenePtr m_pScene;
    ObjectPtr m_pObj;

    void SetUp() override
    {
        m_pScene = SceneManager::getInstance()->createScene();
        m_pScene->setName("scn");
        m_pObj = addObject("mol", 2);
    }

    void TearDown() override
    {
        const qlib::uid_t uid = m_pScene->getUID();
        m_pObj = ObjectPtr();
        m_pScene = ScenePtr();
        SceneManager::getInstance()->destroyScene(uid);
    }

    ObjectPtr addObject(const char *name, int order)
    {
        ObjectPtr pObj(MB_NEW JsonObject());
        pObj->setName(name);
        pObj->setUIOrder(order);
        m_pScene->addObject(pObj);
        return pObj;
    }

    RendererPtr addRend(qsys::Renderer *p, const char *name, const char *group, int order)
    {
        // Through the property system: attaching re-applies the style, which
        // resets every property still marked as default.
        RendererPtr pRend(p);
        pRend->setPropStr("name", name);
        pRend->setPropStr("group", group);
        pRend->setUIOrder(order);
        m_pObj->attachRenderer(pRend);
        return pRend;
    }
};

// The scene comes first, then its objects in ui_order (not in the order they
// were added), each with the state the scene tree shows.
TEST_F(UiJsonTest, SceneDataListsTheSceneThenItsObjectsInUIOrder)
{
    ObjectPtr pFirst = addObject("map", 1);
    pFirst->setVisible(false);
    pFirst->setUILocked(true);
    pFirst->setUICollapsed(true);

    EXPECT_EQ(compact(m_pScene->getSceneDataJSON()),
              "[{\"name\":\"scn\",\"parent\":-1,\"open\":\"true\",\"type\":\"\",\"rends\":[]," +
                  id(m_pScene->getUID()) +
                  "},"
                  "{\"name\":\"map\",\"parent\":-1,\"ui_collapsed\":true,\"ui_order\":1,"
                  "\"visible\":false,\"locked\":true,\"type\":\"Object\"," +
                  id(pFirst->getUID()) +
                  ",\"rends\":[]},"
                  "{\"name\":\"mol\",\"parent\":-1,\"ui_collapsed\":false,\"ui_order\":2,"
                  "\"visible\":true,\"locked\":false,\"type\":\"Object\"," +
                  id(m_pObj->getUID()) + ",\"rends\":[]}]");
}

// The scene tree gets the grouped renderer list: the members of a group sit
// under its childNodes, in ui_order. A renderer whose group does not exist
// stays at the top level, and so does a group, whatever its own group name
// says. Only a group has childNodes and ui_collapsed. The flat list has the
// renderers alone.
TEST_F(UiJsonTest, RendererListsGroupedAndFlat)
{
    RendererPtr pLast = addRend(MB_NEW JsonRenderer(), "last", "grp", 5);
    RendererPtr pGrp = addRend(MB_NEW qsys::RendGroup(), "grp", "", 4);
    RendererPtr pStray = addRend(MB_NEW JsonRenderer(), "stray", "gone", 3);
    RendererPtr pFirst = addRend(MB_NEW JsonRenderer(), "first", "grp", 2);
    pFirst->setVisible(false);
    pFirst->setUILocked(true);
    RendererPtr pInnerGrp = addRend(MB_NEW qsys::RendGroup(), "inner", "grp", 1);
    pInnerGrp->setPropBool("ui_collapsed", true);

    const std::string first =
        "{\"name\":\"first\",\"type\":\"jsontest\",\"ui_order\":2,"
        "\"visible\":false,\"locked\":true," + id(pFirst->getUID()) + "}";
    const std::string stray =
        "{\"name\":\"stray\",\"type\":\"jsontest\",\"ui_order\":3,"
        "\"visible\":true,\"locked\":false," + id(pStray->getUID()) + "}";
    const std::string last =
        "{\"name\":\"last\",\"type\":\"jsontest\",\"ui_order\":5,"
        "\"visible\":true,\"locked\":false," + id(pLast->getUID()) + "}";
    const std::string inner =
        "{\"name\":\"inner\",\"type\":\"*group\",\"ui_order\":1,"
        "\"visible\":true,\"locked\":false,\"ui_collapsed\":true," +
        id(pInnerGrp->getUID()) + ",\"childNodes\":[]}";
    const std::string grp =
        "{\"name\":\"grp\",\"type\":\"*group\",\"ui_order\":4,"
        "\"visible\":true,\"locked\":false,\"ui_collapsed\":false," +
        id(pGrp->getUID()) + ",\"childNodes\":[" + first + "," + last + "]}";

    const std::string grouped = "[" + inner + "," + stray + "," + grp + "]";
    EXPECT_EQ(compact(m_pObj->getGroupedRendListJSON()), grouped);
    const std::string flat = "[" + first + "," + stray + "," + last + "]";
    EXPECT_EQ(compact(m_pObj->getFlatRendListJSON()), flat);

    // getSceneDataJSON() carries the grouped list, getObjectTreeJSON() the flat one.
    EXPECT_NE(compact(m_pScene->getSceneDataJSON()).find("\"rends\":" + grouped + "}"),
              std::string::npos);
    EXPECT_NE(compact(m_pScene->getObjectTreeJSON()).find("\"rends\":" + flat + "}"),
              std::string::npos);
}

// A camera entry carries the number of its visibility flags and the file it
// is linked to (empty for a camera stored in the scene).
TEST_F(UiJsonTest, CameraInfoCarriesVisSizeAndSource)
{
    CameraPtr pLinked(MB_NEW qsys::Camera());
    pLinked->setSource("/tmp/a.cam");
    m_pScene->setCamera("linked", pLinked);
    CameraPtr pFlags(MB_NEW qsys::Camera());
    pFlags->visAppend(m_pObj->getUID(), true, true);
    m_pScene->setCamera("flags", pFlags);

    EXPECT_EQ(compact(m_pScene->getCameraInfoJSON()),
              "[{\"name\":\"linked\",\"ui_order\":0,\"vis_size\":0,\"src\":\"/tmp/a.cam\"},"
              "{\"name\":\"flags\",\"ui_order\":1,\"vis_size\":1,\"src\":\"\"}]");
}

// One entry of the property dump per kind of value the generic inspector
// draws: isdefault and default exist only where the property has a default,
// an enum is its string ID with the list of the IDs, and an object that can
// be written as text (here a vector) is that text.
TEST(PropsJsonTest, EntryFieldsPerPropertyType)
{
    qsys::Camera cam;
    cam.setPropStr("stereoMode", "para");
    cam.setPropReal("distance", 120.5);
    cam.setPropBool("perspec", true);
    const std::string json = compact(qlib::getPropsJSONImpl(&cam));

    const std::string entries[] = {
        "{\"name\":\"stereoMode\",\"readonly\":false,\"hasdefault\":true,\"isdefault\":false,"
        "\"default\":\"none\",\"type\":\"enum\","
        "\"enumdef\":[\"cross\",\"hardware\",\"none\",\"para\"],\"value\":\"para\"}",
        "{\"name\":\"distance\",\"readonly\":false,\"hasdefault\":true,\"isdefault\":false,"
        "\"default\":200.000000,\"type\":\"real\",\"value\":120.500000}",
        "{\"name\":\"zoom\",\"readonly\":false,\"hasdefault\":true,\"isdefault\":true,"
        "\"default\":50.000000,\"type\":\"real\",\"value\":50.000000}",
        "{\"name\":\"perspec\",\"readonly\":false,\"hasdefault\":true,\"isdefault\":false,"
        "\"default\":false,\"type\":\"boolean\",\"value\":true}",
        "{\"name\":\"vis_size\",\"readonly\":true,\"hasdefault\":false,"
        "\"type\":\"integer\",\"value\":0}",
        "{\"name\":\"src\",\"readonly\":true,\"hasdefault\":false,"
        "\"type\":\"string\",\"value\":\"\"}",
        "{\"name\":\"center\",\"readonly\":false,\"hasdefault\":false,"
        "\"type\":\"object<Vector>\",\"value\":\"" +
            compact(cam.getCenter().toString()) + "\"}",
    };
    for (const std::string &e : entries) {
        EXPECT_NE(json.find(e), std::string::npos) << e << "\nnot in\n" << json;
    }
}
