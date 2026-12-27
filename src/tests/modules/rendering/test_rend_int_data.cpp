// -*-Mode: C++;-*-
//
// The geometry the file exporters share (render::RendIntData): the meshes
// made from spheres and cylinders, the cut at the slab plane, the merging of
// vertices and the extraction of edge lines. Every shape has a known answer
// (a closed surface at a given radius, the area left of a cut triangle, the
// edges of a cube). The primitives are drawn through a FileDisplayContext, as
// the renderers do.
//

#include <gtest/gtest.h>
#include <common.h>

#include "modules/rendering/FileDisplayContext.hpp"
#include "modules/rendering/RendIntData.hpp"

#include <gfx/SolidColor.hpp>
#include <qlib/PrintStream.hpp>
#include <qlib/StringStream.hpp>
#include <qlib/Vector4D.hpp>

#include <cmath>
#include <map>
#include <memory>
#include <utility>
#include <vector>

using qlib::Vector4D;
using render::RendIntData;

namespace {

/// A file context that keeps the edge lines it is asked to write.
class EdgeRecordingContext : public render::FileDisplayContext
{
public:
    std::vector<std::pair<Vector4D, Vector4D>> m_edges;

    void writeEdgeLineImpl(qlib::PrintStream &, int, int, const Vector4D &x1,
                           const Vector4D &, const Vector4D &x2,
                           const Vector4D &) override
    {
        m_edges.emplace_back(x1, x2);
    }
};

class RendIntDataTest : public ::testing::Test
{
protected:
    EdgeRecordingContext m_dc;

    void SetUp() override
    {
        m_dc.init();
        m_dc.loadIdent();
    }

    RendIntData &data() { return *m_dc.getIntData(); }

    void drawTriangle(const Vector4D &a, const Vector4D &b, const Vector4D &c)
    {
        m_dc.startTriangles();
        m_dc.normal((b - a).cross(c - a));
        m_dc.vertex(a);
        m_dc.vertex(b);
        m_dc.vertex(c);
        m_dc.end();
    }

    /// The cube [-1,1]^3 as 12 separate triangles with flat normals. One of
    /// the two triangles of the first face has a color of its own.
    void drawCube()
    {
        const auto gray = gfx::SolidColor::createRGB(0.5, 0.5, 0.5);
        const auto red = gfx::SolidColor::createRGB(1.0, 0.0, 0.0);
        const Vector4D axes[3] = {
            Vector4D(1, 0, 0), Vector4D(0, 1, 0), Vector4D(0, 0, 1)};
        m_dc.color(red);
        for (int i = 0; i < 3; ++i) {
            for (const double s : {1.0, -1.0}) {
                // u x v = n, so that the faces are wound outward
                const Vector4D n = axes[i].scale(s);
                const Vector4D u = axes[(i + 1) % 3];
                const Vector4D v = n.cross(u);
                drawTriangle(n - u - v, n + u - v, n + u + v);
                m_dc.color(gray);
                drawTriangle(n - u - v, n + u + v, n - u + v);
            }
        }
    }
};

/// The position of a vertex, without the w = 1 that a transformed one carries.
Vector4D pos(const render::MeshVert *p)
{
    return Vector4D(p->v.x(), p->v.y(), p->v.z());
}

/// Twice the area of a face, along its outward normal.
Vector4D areaVector(const render::Mesh &mesh, const render::MeshFace &f)
{
    const Vector4D a = pos(mesh.getVertex(f.iv1));
    const Vector4D b = pos(mesh.getVertex(f.iv2));
    const Vector4D c = pos(mesh.getVertex(f.iv3));
    return (b - a).cross(c - a);
}

/// Closed and consistently wound: every edge belongs to exactly two faces,
/// which run along it in opposite directions.
void expectClosed(const render::Mesh &mesh)
{
    std::map<std::pair<int, int>, int> directed;
    for (const auto &f : mesh.m_faces) {
        ++directed[{f.iv1, f.iv2}];
        ++directed[{f.iv2, f.iv3}];
        ++directed[{f.iv3, f.iv1}];
    }
    ASSERT_FALSE(directed.empty());
    int nbad = 0;
    for (const auto &[edge, n] : directed) {
        const auto rev = directed.find({edge.second, edge.first});
        if (n != 1 || rev == directed.end() || rev->second != 1) ++nbad;
    }
    EXPECT_EQ(nbad, 0) << "of " << directed.size() << " directed edges";
}

/// All faces of a convex mesh look away from an inner point.
void expectFacesOutward(const render::Mesh &mesh, const Vector4D &inner)
{
    int nbad = 0;
    for (const auto &f : mesh.m_faces) {
        const Vector4D out = pos(mesh.getVertex(f.iv1)) - inner;
        if (!(areaVector(mesh, f).dot(out) > 0.0)) ++nbad;
    }
    EXPECT_EQ(nbad, 0) << "of " << mesh.getFaceSize() << " faces";
}

}  // namespace

// The camera is at its default distance of 100, where the mesh is on the
// sphere to within 1e-3.
TEST_F(RendIntDataTest, SphereBecomesClosedMeshAtItsRadius)
{
    const Vector4D cen(1, -2, 3);
    const double rad = 2.0;

    for (const int detail : {3, 10}) {
        SCOPED_TRACE(detail);
        m_dc.startSection("sphere");
        m_dc.setDetail(detail);
        m_dc.sphere(rad, cen);
        data().convSpheres();

        const render::Mesh &mesh = data().m_mesh;
        expectClosed(mesh);
        expectFacesOutward(mesh, cen);
        for (const render::MeshVert *p : mesh.m_verts) {
            const Vector4D d = pos(p) - cen;
            EXPECT_NEAR(d.length(), rad, 1e-6);
            EXPECT_NEAR((p->n - d.scale(1.0 / rad)).length(), 0.0, 1e-6);
        }
        m_dc.endSection();
    }
}

// The first radius belongs to the first end point.
TEST_F(RendIntDataTest, CappedConeBecomesClosedMeshAroundItsAxis)
{
    const Vector4D p1(1, 2, 3), p2(3, 5, 9);  // 7 apart
    const double r1 = 1.5, r2 = 0.5;
    const Vector4D axis = (p2 - p1).scale(1.0 / 7.0);

    m_dc.startSection("cone");
    m_dc.cone(r1, r2, p1, p2, true);
    data().convCylinders();

    const render::Mesh &mesh = data().m_mesh;
    expectClosed(mesh);
    expectFacesOutward(mesh, (p1 + p2).scale(0.5));

    int nrim1 = 0, nrim2 = 0;
    for (const render::MeshVert *p : mesh.m_verts) {
        const Vector4D d = pos(p) - p1;
        const double along = d.dot(axis);
        const double dist = (d - axis.scale(along)).length();
        const bool at1 = std::abs(along) < 1e-6;
        ASSERT_TRUE(at1 || std::abs(along - 7.0) < 1e-6) << along;
        if (dist < 1e-6) continue;  // the center of a cap
        EXPECT_NEAR(dist, at1 ? r1 : r2, 1e-6);
        ++(at1 ? nrim1 : nrim2);
    }
    EXPECT_GE(nrim1, 3);
    EXPECT_EQ(nrim1, nrim2);
    m_dc.endSection();
}

// The front slab plane is at half the slab depth; what is nearer to the
// camera (larger z) is cut away. The right triangles below have legs of 4
// (area 8), and the plane z = 2 halves them: the small part is similar to the
// whole at 1/2, so it has a quarter of the area.
TEST_F(RendIntDataTest, SlabClipKeepsThePartBehindThePlane)
{
    const struct
    {
        const char *what;
        Vector4D v[3];
        double area;
    } cases[] = {
        {"one vertex kept", {{0, 0, 4}, {4, 0, 4}, {0, 0, 0}}, 2.0},
        {"two vertices kept", {{0, 0, 0}, {4, 0, 0}, {0, 0, 4}}, 6.0},
        {"in front", {{0, 0, 3}, {4, 0, 3}, {0, 0, 7}}, 0.0},
    };

    m_dc.setClipZ(true);
    m_dc.setSlabDepth(4.0);
    for (const auto &c : cases) {
        // the result does not depend on the vertex the triangle starts at
        for (int r = 0; r < 3; ++r) {
            SCOPED_TRACE(::testing::Message() << c.what << ", start " << r);
            const Vector4D &v0 = c.v[r], &v1 = c.v[(r + 1) % 3],
                           &v2 = c.v[(r + 2) % 3];
            m_dc.startSection("clip");
            drawTriangle(v0, v1, v2);
            const std::unique_ptr<render::Mesh> clipped(data().calcMeshClip());
            ASSERT_NE(clipped, nullptr);

            for (const render::MeshVert *p : clipped->m_verts)
                EXPECT_LE(p->v.z(), 2.0 + 1e-6);
            // the signed area: the kept faces keep the winding as well
            const Vector4D n = (v1 - v0).cross(v2 - v0).normalize();
            double area = 0.0;
            for (const auto &f : clipped->m_faces)
                area += 0.5 * areaVector(*clipped, f).dot(n);
            EXPECT_NEAR(area, c.area, 1e-6);
            m_dc.endSection();
        }
    }
}

// 12 separate triangles: the 8 corners are shared by position, by 3 normals
// each (24), and the face with two colors keeps its diagonal apart (+2).
TEST_F(RendIntDataTest, SimplifyMergesVerticesByTheComparedAttributes)
{
    m_dc.startSection("cube");
    drawCube();
    // a face without area is dropped
    m_dc.startTriangles();
    m_dc.normal(Vector4D(0, 0, 1));
    m_dc.vertex(Vector4D(1, 1, 1));
    m_dc.vertex(Vector4D(1, 1, 1));
    m_dc.vertex(Vector4D(-1, 1, 1));
    m_dc.end();
    ASSERT_EQ(data().m_mesh.getVertexSize(), 39);

    const int nverts[] = {8, 24, 26};  // position, + normal, + color
    for (int mode = 0; mode < 3; ++mode) {
        SCOPED_TRACE(mode);
        const std::unique_ptr<render::Mesh> mesh(
            data().simplifyMesh(&data().m_mesh, mode));
        EXPECT_EQ(mesh->getVertexSize(), nverts[mode]);
        EXPECT_EQ(mesh->getFaceSize(), 12);
    }
    m_dc.endSection();
}

// The faces of a cube meet at 90 degrees. Below that crease limit all 12
// edges are lines; above it only the outline is left, which for a camera in
// front of the cube is the border of the front face. The diagonals of the
// faces are never lines.
TEST_F(RendIntDataTest, CreaseLimitSelectsTheEdgeLinesOfCube)
{
    const double viewDist = 10.0;
    const auto edgeLines = [&](double limitDeg) {
        m_dc.m_edges.clear();
        m_dc.setViewDist(viewDist);
        m_dc.startSection("edges");
        drawCube();
        data().calcSilEdgeLines(viewDist, qlib::toRadian(limitDeg));
        data().buildAABBTree(render::MFMOD_MESH);
        data().calcEdgeIntrsec();
        qlib::StrOutStream sos;
        qlib::PrintStream ps(sos);
        data().writeEdgeLines(ps);
        data().cleanupSilEdgeLines();
        m_dc.endSection();
        return m_dc.m_edges;
    };

    const auto creases = edgeLines(60.0);
    EXPECT_EQ(creases.size(), 12u);
    for (const auto &e : creases)
        EXPECT_NEAR((e.second - e.first).length(), 2.0, 1e-6);

    const auto outline = edgeLines(100.0);
    EXPECT_EQ(outline.size(), 4u);
    for (const auto &e : outline) {
        EXPECT_NEAR((e.second - e.first).length(), 2.0, 1e-6);
        EXPECT_NEAR(e.first.z(), 1.0, 1e-6);
        EXPECT_NEAR(e.second.z(), 1.0, 1e-6);
    }
}
