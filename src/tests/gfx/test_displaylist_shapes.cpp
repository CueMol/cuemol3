// -*-Mode: C++;-*-
//
// Shapes recorded with start*() / vertex() / end() into a DisplayList. A
// backend draws only separate triangles and line segments, so a strip or a
// fan has to be taken apart, and the matrix stack is applied while recording
// (the compiled buffers carry no matrix). The tests read the buffers a
// backend is given.
//

#include <gtest/gtest.h>
#include <common.h>

#include <algorithm>
#include <array>
#include <utility>
#include <vector>

#include "gfx/DisplayList.hpp"
#include "gfx/DrawAttrElems.hpp"
#include "gfx/LineGpuPrim.hpp"
#include "gfx/TrigGpuPrim.hpp"
#include "mock_display_context.hpp"

#include <qlib/Matrix4D.hpp>
#include <qlib/Vector4D.hpp>

using qlib::Matrix4D;

namespace {

using Face = std::array<int, 3>;
using Segment = std::pair<double, double>;

/// Collects the triangles and the line segments handed to drawElem()
class CollectingDC : public MockDisplayContext
{
public:
    /// vertex indices of each face, rotated to start at the smallest one
    /// (which keeps the winding)
    std::vector<Face> faces;
    /// x of the two ends of each segment, the smaller first
    std::vector<Segment> segments;

    void drawElem(const gfx::AbstDrawElem &ade) override
    {
        using Trigs = gfx::DrawAttrElems<quint32, gfx::TrigGpuPrim::TrigVertAttr>;
        if (auto *pTrig = dynamic_cast<const Trigs *>(&ade)) {
            EXPECT_EQ(pTrig->getDrawMode(), gfx::AbstDrawElem::DRAW_TRIANGLES);
            for (size_t i = 0; i + 2 < pTrig->getIndSize(); i += 3) {
                Face f = {int(pTrig->atind(i)), int(pTrig->atind(i + 1)),
                          int(pTrig->atind(i + 2))};
                std::rotate(f.begin(), std::min_element(f.begin(), f.end()), f.end());
                faces.push_back(f);
            }
        } else if (auto *pLine =
                       dynamic_cast<const gfx::LineGpuPrim::LineArray *>(&ade)) {
            for (int i = 0; i < pLine->getSize(); ++i) {
                const auto &e = pLine->at(i);
                segments.emplace_back(std::min(e.x1, e.x2), std::max(e.x1, e.x2));
            }
        } else {
            ADD_FAILURE() << "unexpected element type";
        }
    }
};

}  // namespace

// N vertices give N-2 triangles, all wound like the first one: a strip swaps
// every second triangle, a fan turns around its first vertex. The second
// shape of a recording refers to its own vertices.
TEST(DisplayListShapes, StripAndFanBecomeTrianglesOfOneWinding)
{
    CollectingDC dc;
    gfx::DisplayList dl;
    dl.recordStart();
    dl.normal(Vector4D(0, 0, 1));

    dl.startTriangleStrip();  // vertices 0-3
    dl.vertex(Vector4D(0, 0, 0));
    dl.vertex(Vector4D(1, 0, 0));
    dl.vertex(Vector4D(0, 1, 0));
    dl.vertex(Vector4D(1, 1, 0));
    dl.end();

    dl.startTriangleFan();  // vertices 4-8
    dl.vertex(Vector4D(0, 0, 0));
    dl.vertex(Vector4D(1, 0, 0));
    dl.vertex(Vector4D(1, 1, 0));
    dl.vertex(Vector4D(0, 1, 0));
    dl.vertex(Vector4D(-1, 1, 0));
    dl.end();
    dl.recordEnd();

    dl.callDisplayListImpl(&dc);
    const std::vector<Face> expected = {
        {0, 1, 2}, {1, 3, 2},             // strip
        {4, 5, 6}, {4, 6, 7}, {4, 7, 8},  // fan
    };
    EXPECT_EQ(dc.faces, expected);
}

// N vertices give the N-1 segments between neighbours, and two strips of one
// recording are not joined.
TEST(DisplayListShapes, LineStripBecomesSegmentsBetweenNeighbours)
{
    CollectingDC dc;
    gfx::DisplayList dl;
    dl.recordStart();
    dl.startLineStrip();
    for (int x : {0, 1, 2, 3}) dl.vertex(Vector4D(x, 0, 0));
    dl.end();
    dl.startLineStrip();
    for (int x : {10, 11}) dl.vertex(Vector4D(x, 0, 0));
    dl.end();
    dl.recordEnd();

    dl.callDisplayListImpl(&dc);
    const std::vector<Segment> expected = {{0, 1}, {1, 2}, {2, 3}, {10, 11}};
    EXPECT_EQ(dc.segments, expected);
}

// A vertex is stored transformed by the matrix current when it is recorded.
// The matrix multiplied last acts first, a normal is turned but not shifted,
// and popMatrix() brings the previous matrix back.
TEST(DisplayListShapes, VertexIsStoredTransformedByTheCurrentMatrix)
{
    // a quarter turn about z: x -> y, y -> -x
    Matrix4D turn;
    turn.aij(1, 1) = 0.0;
    turn.aij(1, 2) = -1.0;
    turn.aij(2, 1) = 1.0;
    turn.aij(2, 2) = 0.0;

    MockDisplayContext dc;
    gfx::DisplayList dl;
    dl.recordStart();
    dl.startTriangles();
    dl.pushMatrix();
    dl.translate(Vector4D(10, 0, 0));
    dl.multMatrix(turn);
    dl.normal(Vector4D(1, 0, 0));
    dl.vertex(Vector4D(1, 0, 0));
    dl.vertex(Vector4D(0, 2, 5));
    dl.popMatrix();
    dl.normal(Vector4D(1, 0, 0));
    dl.vertex(Vector4D(1, 0, 0));
    dl.end();
    dl.recordEnd();

    dl.callDisplayListImpl(&dc);
    const gfx::TrigGpuPrim *pTrig = dl.getTrigObj();
    ASSERT_NE(pTrig, nullptr);
    ASSERT_EQ(pTrig->getVertexSize(), 3);

    const Vector4D pos[] = {Vector4D(10, 1, 0), Vector4D(8, 0, 5), Vector4D(1, 0, 0)};
    const Vector4D norm[] = {Vector4D(0, 1, 0), Vector4D(0, 1, 0), Vector4D(1, 0, 0)};
    for (int i = 0; i < 3; ++i) {
        EXPECT_LT((pTrig->getVertex(i) - pos[i]).length(), 1.0e-6) << "vertex " << i;
        EXPECT_LT((pTrig->getNormal(i) - norm[i]).length(), 1.0e-6) << "vertex " << i;
    }
}
