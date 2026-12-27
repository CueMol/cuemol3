// -*-Mode: C++;-*-
//
// The JSON the application reads from the style manager and, for a renderer
// with a nested property object, from the property dump. The readers are the
// worker services of the app, whose own tests feed hand-written samples.
//

#include <gtest/gtest.h>
#include <common.h>

#include <cctype>
#include <filesystem>
#include <fstream>
#include <string>

#include <qlib/LScriptable.hpp>
#include "qsys/Renderer.hpp"
#include "qsys/RendererFactory.hpp"
#include "qsys/Scene.hpp"
#include "qsys/SceneManager.hpp"
#include "qsys/style/StyleMgr.hpp"
#include "qsys/style/StyleSet.hpp"

using qlib::LString;
using qsys::StyleMgr;

namespace {

/// The JSON text without its white space (no name used here holds a blank).
std::string compact(const LString &json)
{
    std::string rval;
    for (const char *p = json.c_str(); *p != '\0'; ++p) {
        if (!std::isspace(static_cast<unsigned char>(*p))) rval += *p;
    }
    return rval;
}

/// Writes `xml` to a temporary file and loads it as a style set of `ctxt`.
qlib::uid_t loadStyles(qlib::uid_t ctxt, const char *fname, const char *xml, bool bReadOnly,
                       std::string &path)
{
    // generic_string: '/' separators, so the path needs no escape in JSON
    path = (std::filesystem::temp_directory_path() / fname).generic_string();
    {
        std::ofstream out(path);
        out << xml;
    }
    const qlib::uid_t uid =
        StyleMgr::getInstance()->loadStyleSetFromFile(ctxt, path.c_str(), bReadOnly);
    std::filesystem::remove(path);
    return uid;
}

}  // namespace

// Every list has the entries of the scene's own sets only (the app asks for
// the global scope, 0, separately), the newest set first and the names sorted
// within a set. A style two sets define is listed once per set: the reader
// picks one. Colour names are lower case.
TEST(StyleJson, ListsOfASceneFollowTheSetOrder)
{
    qsys::ScenePtr pScene = qsys::SceneManager::getInstance()->createScene();
    const qlib::uid_t ctxt = pScene->getUID();
    StyleMgr *pSM = StyleMgr::getInstance();

    std::string path1, path2;
    const qlib::uid_t uid1 = loadStyles(ctxt, "cuemol_test_stylejson1.xml",
                                        "<styles id=\"setOld\">"
                                        "<color id=\"myred\" value=\"#FF0000\"/>"
                                        "<sel id=\"lig\">resn LIG</sel>"
                                        "<style id=\"Shared\" type=\"ribbon\" desc=\"old\"/>"
                                        "</styles>\n",
                                        true, path1);
    const qlib::uid_t uid2 = loadStyles(ctxt, "cuemol_test_stylejson2.xml",
                                        "<styles id=\"setNew\">"
                                        "<color id=\"Navy2\" value=\"#000080\"/>"
                                        "<color id=\"Amber2\" value=\"#FFC000\"/>"
                                        "<sel id=\"wat\">resn HOH</sel>"
                                        "<sel id=\"site\">resi 1:5</sel>"
                                        "<path id=\"other\">not/a/selection</path>"
                                        "<style id=\"Shared\" type=\"ribbon\"/>"
                                        "<style id=\"Alone\" type=\"cartoon\" desc=\"new\"/>"
                                        "</styles>\n",
                                        false, path2);
    pSM->getStyleSetById2(uid2)->setModified(true);

    const std::string scope = std::to_string(ctxt);
    EXPECT_EQ(compact(pSM->getStyleSetsJSON(ctxt)),
              "[{\"name\":\"setNew\",\"src\":\"" + path2 + "\",\"scene_id\":" + scope +
                  ",\"uid\":" + std::to_string(uid2) +
                  ",\"modified\":true,\"readonly\":false},"
                  "{\"name\":\"setOld\",\"src\":\"" + path1 + "\",\"scene_id\":" + scope +
                  ",\"uid\":" + std::to_string(uid1) +
                  ",\"modified\":false,\"readonly\":true}]");

    EXPECT_EQ(compact(pSM->getStyleNamesJSON(ctxt)),
              "[{\"name\":\"Alone\",\"desc\":\"new\",\"type\":\"cartoon\"},"
              "{\"name\":\"Shared\",\"desc\":\"\",\"type\":\"ribbon\"},"
              "{\"name\":\"Shared\",\"desc\":\"old\",\"type\":\"ribbon\"}]");

    EXPECT_EQ(compact(pSM->getColorDefsJSON(ctxt)), "[\"amber2\",\"navy2\",\"myred\"]");
    EXPECT_EQ(compact(pSM->getStrDataDefsJSON("sel", ctxt)), "[\"site\",\"wat\",\"lig\"]");

    // Given a set, the names of that set alone.
    EXPECT_EQ(compact(pSM->getColorDefsJSON(ctxt, uid1)), "[\"myred\"]");
    EXPECT_EQ(compact(pSM->getStrDataDefsJSON("sel", ctxt, uid1)), "[\"lig\"]");

    pScene = qsys::ScenePtr();
    qsys::SceneManager::getInstance()->destroyScene(ctxt);
}

// A property object that has no text form is dumped as the array of its own
// properties, which the inspector turns into child rows (section.type ...).
TEST(PropsJson, NestedPropertyObjectIsDumpedAsAnArray)
{
    qsys::RendererPtr pRend = qsys::RendererFactory::getInstance()->create("tube");
    ASSERT_FALSE(pRend.isnull());
    qlib::LVariant value;
    value.setStringValue("rectangle");
    ASSERT_TRUE(pRend->setNestedProperty("section.type", value));

    const std::string json = compact(qlib::getPropsJSONImpl(pRend.get()));
    const std::string section =
        "{\"name\":\"section\",\"readonly\":true,\"hasdefault\":false,"
        "\"type\":\"object<TubeSection>\",\"value\":["
        "{\"name\":\"detail\",\"readonly\":false,\"hasdefault\":true,\"isdefault\":true,"
        "\"default\":16,\"type\":\"integer\",\"value\":16},";
    const std::string type =
        "{\"name\":\"type\",\"readonly\":false,\"hasdefault\":true,\"isdefault\":false,"
        "\"default\":\"elliptical\",\"type\":\"enum\","
        "\"enumdef\":[\"elliptical\",\"fancy1\",\"rectangle\",\"roundsquare\"],"
        "\"value\":\"rectangle\"}";
    EXPECT_NE(json.find(section), std::string::npos) << json;
    EXPECT_NE(json.find(type), std::string::npos) << json;
}
