// -*-Mode: C++;-*-
//
// The binary STL file written for a scene (render::StlSceneExporter): an
// 80-byte header, the number of facets as a 32-bit integer, then 50 bytes per
// facet (the normal and three vertices as 32-bit floats, and a 16-bit
// attribute). The scene goes through Scene::display() with a renderer that
// draws one primitive, and the default camera (no rotation, at the origin).
//

#include <gtest/gtest.h>
#include <common.h>

#include "modules/rendering/StlSceneExporter.hpp"

#include <gfx/DisplayContext.hpp>
#include <gfx/SolidColor.hpp>
#include <qlib/Vector4D.hpp>
#include <qsys/Camera.hpp>
#include <qsys/Object.hpp>
#include <qsys/Renderer.hpp>
#include <qsys/Scene.hpp>
#include <qsys/SceneManager.hpp>

#include <cstdint>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <functional>
#include <iterator>
#include <string>
#include <vector>

using qlib::Vector4D;

namespace {

using DrawFunc = std::function<void(gfx::DisplayContext *)>;

class StlTestObject : public qsys::Object
{
public:
    qlib::LCloneableObject *clone() const override { return nullptr; }
};

class StlTestRenderer : public qsys::Renderer
{
public:
    explicit StlTestRenderer(const DrawFunc &draw) : m_draw(draw) {}
    const char *getTypeName() const override { return "stltest"; }
    bool isCompatibleObj(qsys::ObjectPtr) const override { return true; }
    Vector4D getCenter() const override { return Vector4D(); }
    void display(gfx::DisplayContext *pdc) override
    {
        pdc->color(gfx::SolidColor::createRGB(1.0, 0.0, 0.0));
        m_draw(pdc);
    }
    void unloading() override {}
    qlib::LCloneableObject *clone() const override { return nullptr; }

private:
    DrawFunc m_draw;
};

struct Facet
{
    Vector4D normal;
    Vector4D v[3];
};

/// The bytes of the file exported for a scene that draws the primitive.
std::vector<char> exportStl(const DrawFunc &draw)
{
    auto *pMgr = qsys::SceneManager::getInstance();
    qsys::ScenePtr pScene = pMgr->createScene();
    const qlib::uid_t uid = pScene->getUID();
    qsys::ObjectPtr pObj(MB_NEW StlTestObject());
    pScene->addObject(pObj);
    pObj->attachRenderer(qsys::RendererPtr(MB_NEW StlTestRenderer(draw)));

    // one file per test: ctest runs them in parallel
    const std::filesystem::path path =
        std::filesystem::temp_directory_path() /
        (std::string("cuemol_stl_") +
         ::testing::UnitTest::GetInstance()->current_test_info()->name() + ".stl");
    {
        render::StlSceneExporter exporter;
        exporter.setPath(path.string());
        exporter.setCamera(qsys::CameraPtr(MB_NEW qsys::Camera()));
        exporter.attach(pScene);
        exporter.write();
        exporter.detach();
    }
    pObj = qsys::ObjectPtr();
    pScene = qsys::ScenePtr();
    pMgr->destroyScene(uid);

    std::vector<char> bytes;
    {
        std::ifstream ifs(path, std::ios::binary);
        bytes.assign(std::istreambuf_iterator<char>(ifs),
                     std::istreambuf_iterator<char>());
    }
    std::filesystem::remove(path);
    return bytes;
}

/// Read the facets, checking that the count and the file size agree.
void parseStl(const std::vector<char> &bytes, std::vector<Facet> &facets)
{
    ASSERT_GE(bytes.size(), 84u);
    std::int32_t count = 0;
    std::memcpy(&count, &bytes[80], sizeof(count));
    ASSERT_EQ(bytes.size(), 84u + 50u * static_cast<std::size_t>(count));

    for (std::int32_t i = 0; i < count; ++i) {
        float f[12];
        std::memcpy(f, &bytes[84 + 50 * i], sizeof(f));
        const auto vec = [&f](int k) {
            return Vector4D(f[3 * k], f[3 * k + 1], f[3 * k + 2]);
        };
        facets.push_back({vec(0), {vec(1), vec(2), vec(3)}});
    }
}

}  // namespace

TEST(StlExport, TriangleIsWrittenAsDrawn)
{
    const Vector4D v[3] = {
        Vector4D(1, 2, 3), Vector4D(5, 2, 3), Vector4D(1, 2, 6.5)};
    const std::vector<char> bytes = exportStl([&v](gfx::DisplayContext *pdc) {
        pdc->startTriangles();
        pdc->normal(Vector4D(0, 0, 1));  // the facet normal is not this one
        for (const Vector4D &p : v) pdc->vertex(p);
        pdc->end();
    });

    std::vector<Facet> facets;
    ASSERT_NO_FATAL_FAILURE(parseStl(bytes, facets));
    ASSERT_EQ(facets.size(), 1u);
    for (int k = 0; k < 3; ++k)
        EXPECT_TRUE(facets[0].v[k].equals(v[k])) << "vertex " << k;
    // x cross z = -y
    EXPECT_TRUE(facets[0].normal.equals(Vector4D(0, -1, 0)));
}

TEST(StlExport, SphereFacetsHaveUnitNormalsOfTheirWinding)
{
    const Vector4D cen(3, 4, 5);
    const std::vector<char> bytes = exportStl(
        [&cen](gfx::DisplayContext *pdc) { pdc->sphere(2.0, cen); });

    std::vector<Facet> facets;
    ASSERT_NO_FATAL_FAILURE(parseStl(bytes, facets));
    ASSERT_GE(facets.size(), 4u);  // the least a closed surface needs
    for (std::size_t i = 0; i < facets.size(); ++i) {
        SCOPED_TRACE(i);
        const Facet &f = facets[i];
        const Vector4D wind =
            (f.v[1] - f.v[0]).cross(f.v[2] - f.v[0]).normalize();
        EXPECT_NEAR(f.normal.length(), 1.0, 1e-5);
        EXPECT_NEAR(f.normal.dot(wind), 1.0, 1e-5);
        EXPECT_GT(f.normal.dot(f.v[0] - cen), 0.0);
    }
}

// Every vertex of an exported sphere lies at its radius, wherever the
// sphere is: at the view centre (where the camera direction used to
// degenerate and the file held NaN), along the x axis, and off the axes.
TEST(StlExport, SphereVerticesLieAtTheRadiusWhereverItIs)
{
    for (const Vector4D &cen :
         {Vector4D(0, 0, 0), Vector4D(3, 0, 0), Vector4D(0, 0.5, 0), Vector4D(3, 4, 5)}) {
        const std::vector<char> bytes = exportStl(
            [&cen](gfx::DisplayContext *pdc) { pdc->sphere(2.0, cen); });
        std::vector<Facet> facets;
        ASSERT_NO_FATAL_FAILURE(parseStl(bytes, facets));
        ASSERT_GE(facets.size(), 4u);
        for (const Facet &f : facets)
            for (const Vector4D &v : f.v)
                ASSERT_NEAR((v - cen).length(), 2.0, 1e-4)
                    << "centre " << cen.x() << "," << cen.y() << "," << cen.z();
    }
}
