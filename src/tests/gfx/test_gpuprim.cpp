// Tests for GpuPrim subclasses.
// Uses a MockDisplayContext that returns a MockShaderObject from loadShaderObject().

#include <gtest/gtest.h>
#include <common.h>

#include "gfx/GpuPrim.hpp"
#include "mock_display_context.hpp"
#include "gfx/DisplayContext.hpp"
#include "gfx/DisplayList.hpp"
#include "gfx/SphereIdxGpuPrim.hpp"
#include "gfx/CylinderIdxGpuPrim.hpp"
#include "gfx/LineIdxGpuPrim.hpp"
#include "gfx/LineValIdxGpuPrim.hpp"
#include "gfx/TrigGpuPrim.hpp"
#include "gfx/FloatDataTexture.hpp"
#include "gfx/ShaderObject.hpp"
#include "gfx/SolidColor.hpp"
#include "gfx/AbstDrawAttrs.hpp"
#include "gfx/DrawAttrArray.hpp"
#include "gfx/DrawAttrElems.hpp"
#include "gfx/VBORep.hpp"
#include <qlib/Matrix4D.hpp>
#include <qlib/Matrix3D.hpp>
#include <qlib/Vector4D.hpp>

using qlib::LString;
using qlib::Vector4D;

// The mocks live in mock_display_context.hpp (shared with test_surface).

// ---- DisplayList hit names (GPU ID-buffer pick) ----

// render() attaches names with loadName(); the display list records the
// current name per vertex and TrigGpuPrim carries it as the integer
// attribute read by the pick program.
TEST(DisplayListHitNames, RecordedPerVertexAndResetPerRecording)
{
    MockDisplayContext dc;
    gfx::DisplayList dl;

    dl.recordStart();
    dl.startTriangles();
    dl.loadName(7);
    dl.normal(Vector4D(0, 0, 1));
    dl.vertex(Vector4D(0, 0, 0));
    dl.vertex(Vector4D(1, 0, 0));
    dl.loadName(-1);  // no name -> not pickable
    dl.vertex(Vector4D(0, 1, 0));
    dl.end();
    dl.recordEnd();

    dl.callDisplayListImpl(&dc);
    const gfx::TrigGpuPrim *pTrig = dl.getTrigObj();
    ASSERT_NE(pTrig, nullptr);
    ASSERT_EQ(pTrig->getVertexSize(), 3);
    EXPECT_EQ(pTrig->getHitName(0), gfx::encodeHitName(7));
    EXPECT_EQ(pTrig->getHitName(1), gfx::encodeHitName(7));
    EXPECT_EQ(pTrig->getHitName(2), 0u);

    // A new recording starts without a name (renderers that never call
    // loadName() produce unpickable geometry).
    dl.recordStart();
    EXPECT_EQ(dl.getCurrentName(), -1);
}

// ---- Pick pass: every GpuPrim draws with its pick program ----

// Regression: the hit-name attributes were added to the primitives' vertex
// layouts, and the attribute table must be sized for all of them
// (setAttrSize before setAttrInfo). A too-small table asserted inside
// setupAttrs() the first time a SimpleRenderer was drawn. Draws each
// primitive in both the shading and the pick pass.
TEST(GpuPrimPickPass, EveryPrimitiveDrawsInShadingAndPickMode)
{
    MockDisplayContext dc;
    MockFloatDataTexture tex;

    gfx::TrigGpuPrim trig;
    trig.init(&dc);
    trig.alloc(&dc, 3, 1);
    trig.setHitName(0, gfx::encodeHitName(1));

    gfx::LineGpuPrim line;
    line.init(&dc);
    line.alloc(&dc, 1);
    line.setLine(0, Vector4D(0, 0, 0), 0xFF0000FFu, Vector4D(1, 0, 0), 0xFF00FF00u,
                 gfx::encodeHitName(1), gfx::encodeHitName(2));

    gfx::SphereIdxGpuPrim sph;
    sph.init(&dc);
    sph.alloc(&dc, 1);
    sph.setData(0, 0, 1.0f, 0xFF0000FFu, gfx::encodeHitName(1));
    sph.setCoordTex(&tex, 0);

    gfx::CylinderIdxGpuPrim cyl;
    cyl.init(&dc);
    cyl.alloc(&dc, 1);
    cyl.setData(0, 0, 1, 0.0f, 1.0f, 0.2f, 0xFF0000FFu, gfx::encodeHitName(1),
                gfx::encodeHitName(2));
    cyl.setCoordTex(&tex, 0);

    gfx::LineIdxGpuPrim lidx;
    lidx.init(&dc);
    lidx.alloc(&dc, 1);
    lidx.setData(0, 0, Vector4D(), 0xFF0000FFu, 1, Vector4D(), 0xFF00FF00u,
                 gfx::encodeHitName(1), gfx::encodeHitName(2));
    lidx.setCoordTex(&tex, 0);

    gfx::LineValIdxGpuPrim lval;
    lval.init(&dc);
    lval.alloc(&dc, 2);
    lval.setLine(0, 0, 1, 0.0f, 1.0f, 0xFF0000FFu, 0xFF00FF00u, gfx::encodeHitName(1),
                 gfx::encodeHitName(2));
    lval.setAster(1, 0, Vector4D(-1, 0, 0), Vector4D(1, 0, 0), 0xFF0000FFu,
                  gfx::encodeHitName(1));
    lval.setCoordTex(&tex, 0);

    for (int mode : {gfx::DisplayContext::PICK_OFF, gfx::DisplayContext::PICK_DRAW}) {
        dc.setPickMode(mode);
        dc.startHit(42);
        trig.draw(&dc);
        line.draw(&dc);
        sph.draw(&dc);
        cyl.draw(&dc);
        lidx.draw(&dc);
        lval.draw(&dc);
        dc.endHit();
    }
    SUCCEED();
}

// ---- GpuPrim lifecycle ----

// A primitive holds no buffer until alloc(), reports the allocated count,
// and invalidate() releases the buffer again (a renderer invalidates its
// primitives when the display cache is dropped, then allocates afresh).
// The two non-indexed primitives are also drawn here: the pick-pass test
// above covers only their coordinate-texture variants.
TEST(GpuPrimLifecycle, AllocMakesValidAndInvalidateReleases)
{
    MockDisplayContext dc;

    gfx::SphereGpuPrim sph;
    ASSERT_TRUE(sph.init(&dc));
    EXPECT_FALSE(sph.isValid());
    sph.alloc(&dc, 5);
    EXPECT_TRUE(sph.isValid());
    EXPECT_EQ(sph.getSize(), 5);
    sph.setData(0, Vector4D(1, 2, 3), 0.5f, 0xFF102030u);
    sph.draw(&dc);
    sph.invalidate();
    EXPECT_FALSE(sph.isValid());

    gfx::CylinderGpuPrim cyl;
    ASSERT_TRUE(cyl.init(&dc));
    EXPECT_FALSE(cyl.isValid());
    cyl.alloc(&dc, 4);
    EXPECT_TRUE(cyl.isValid());
    EXPECT_EQ(cyl.getSize(), 4);
    cyl.setData(0, Vector4D(0, 0, 0), Vector4D(1, 0, 0), 0.3f, 0xFF0000FFu);
    cyl.draw(&dc);
    cyl.invalidate();
    EXPECT_FALSE(cyl.isValid());

    gfx::TrigGpuPrim trig;
    ASSERT_TRUE(trig.init(&dc));
    EXPECT_FALSE(trig.isValid());
    trig.alloc(&dc, 3, 1);
    EXPECT_TRUE(trig.isValid());
    EXPECT_EQ(trig.getVertexSize(), 3);
    EXPECT_EQ(trig.getFaceSize(), 1);
    trig.invalidate();
    EXPECT_FALSE(trig.isValid());

    gfx::LineGpuPrim line;
    ASSERT_TRUE(line.init(&dc));
    EXPECT_FALSE(line.isValid());
    line.alloc(&dc, 5);
    EXPECT_TRUE(line.isValid());
    EXPECT_EQ(line.getSize(), 5);
    line.invalidate();
    EXPECT_FALSE(line.isValid());
}

// ---- AbstDrawAttrs: what a backend reads ----
//
// A backend uploads getData() / getIndData() by their byte sizes and binds
// the attributes from the attribute table. The storage is either owned or a
// reference to memory the backend handed out (DisplayContext::allocBuffer),
// released through the finalizer.

namespace {

struct TestElem {
    qfloat32 x, y, z;
    qbyte r, g, b, a;
};

using TestArray = gfx::DrawAttrArray<TestElem>;
using TestElems = gfx::DrawAttrElems<quint32, TestElem>;

}  // namespace

TEST(DrawAttrArrayWireForm, AttrInfoStored)
{
    TestArray arr;
    arr.setAttrSize(2);
    arr.setAttrInfo(0, /*loc*/3, /*elems*/3, /*type*/qlib::type_consts::QTC_FLOAT32,
                    offsetof(TestElem, x));
    arr.setAttrInfo(1, /*loc*/5, /*elems*/4, /*type*/qlib::type_consts::QTC_UINT8,
                    offsetof(TestElem, r));
    arr.setAttrDivisor(1, 1);

    EXPECT_EQ(arr.getAttrSize(), 2u);
    EXPECT_EQ(arr.getAttrLoc(0), 3);
    EXPECT_EQ(arr.getAttrElemSize(0), 3);
    EXPECT_EQ(arr.getAttrTypeID(0), qlib::type_consts::QTC_FLOAT32);
    EXPECT_EQ(arr.getAttrPos(0), (int)offsetof(TestElem, x));
    EXPECT_EQ(arr.getAttrDivisor(0), 0);
    EXPECT_EQ(arr.getAttrLoc(1), 5);
    EXPECT_EQ(arr.getAttrElemSize(1), 4);
    EXPECT_EQ(arr.getAttrTypeID(1), qlib::type_consts::QTC_UINT8);
    EXPECT_EQ(arr.getAttrPos(1), (int)offsetof(TestElem, r));
    EXPECT_EQ(arr.getAttrDivisor(1), 1);
}

// The byte sizes are element count times element size, for the vertex data
// and for the indices.
TEST(DrawAttrElemsWireForm, AllocSetsTheByteSizes)
{
    TestElems arr;
    arr.alloc(4);
    arr.allocInd(6);
    EXPECT_EQ(arr.getSize(), 4);
    EXPECT_NE(arr.getData(), nullptr);
    EXPECT_EQ(arr.getElemSize(), sizeof(TestElem));
    EXPECT_EQ(arr.getDataSize(), 4u * sizeof(TestElem));
    EXPECT_EQ(arr.getIndSize(), 6u);
    EXPECT_NE(arr.getIndData(), nullptr);
    EXPECT_EQ(arr.getIndElemSize(), sizeof(quint32));
    EXPECT_EQ(arr.getIndDataSize(), 6u * sizeof(quint32));
}

// External storage is referred to, not copied: the backend sees the pointer
// it gave and every write lands in its buffer.
TEST(AbstDrawAttrsStorage, SetDataRefWritesIntoTheExternalBuffer)
{
    TestElem buf[3];
    TestArray arr;
    arr.setDataRef(buf, 3);
    EXPECT_EQ(arr.getSize(), 3);
    EXPECT_EQ(arr.getData(), static_cast<const void *>(buf));
    arr.at(1).x = 3.5f;
    arr.at(2).r = 0x42;
    EXPECT_FLOAT_EQ(buf[1].x, 3.5f);
    EXPECT_EQ(buf[2].r, 0x42);
}

TEST(AbstDrawAttrsStorage, SetIndDataRefAttachesExternal)
{
    quint32 inds[6] = {0, 1, 2, 2, 1, 3};
    TestElems arr;
    arr.allocOwnedData(4);
    arr.setIndDataRef(inds, 6);
    EXPECT_EQ(arr.getIndSize(), 6u);
    EXPECT_EQ(arr.getIndData(), static_cast<const void *>(inds));
    arr.atind(0) = 9;
    EXPECT_EQ(inds[0], 9u);  // write lands in external buffer
}

// The finalizers run once, at destruction (they release external storage).
TEST(AbstDrawAttrsStorage, IndDataFinalizerCalledOnDtor)
{
    int called_d = 0, called_i = 0;
    {
        TestElems arr;
        arr.setDataFinalizer([&called_d]() { ++called_d; });
        arr.setIndDataFinalizer([&called_i]() { ++called_i; });
        EXPECT_EQ(called_d, 0);
        EXPECT_EQ(called_i, 0);
    }
    EXPECT_EQ(called_d, 1);
    EXPECT_EQ(called_i, 1);
}

// ---- DisplayContext::allocBuffer default impl ----

TEST(DisplayContextAllocBuffer, DefaultAllocatesOwningHeap)
{
    MockDisplayContext dc;
    TestElems arr;
    dc.allocBuffer(arr, 4, 6);
    EXPECT_EQ(arr.getSize(), 4);
    EXPECT_EQ(arr.getIndSize(), 6u);
    EXPECT_NE(arr.getData(), nullptr);
    EXPECT_NE(arr.getIndData(), nullptr);
    // Owning path: ext handles remain null.
    EXPECT_EQ(arr.getExtDataHandle(), nullptr);
    EXPECT_EQ(arr.getExtIndDataHandle(), nullptr);
}

// ---- DisplayContext::drawElem update flag ----
//
// Creating the buffer uploads the current data, so the update flag set by
// whoever filled it must not make the next draw upload the same data again.

namespace {

struct CountingVBORep : public gfx::VBORep
{
    int *pnUpdated;
    explicit CountingVBORep(int *p) : pnUpdated(p) {}
    void bind() override {}
    void update(const gfx::AbstDrawAttrs &ada) override
    {
        if (ada.isUpdated()) ++(*pnUpdated);
        ada.setUpdated(false);
    }
    void setAttrib(const gfx::AbstDrawAttrs &) override {}
    void draw(const gfx::AbstDrawAttrs &) override {}
    void unbind(const gfx::AbstDrawAttrs &) override {}
};

class DrawElemDC : public MockDisplayContext
{
public:
    int nUpdated = 0;
    void drawElem(const gfx::AbstDrawElem &ade) override
    {
        gfx::DisplayContext::drawElem(ade);
    }
    gfx::VBORep *createVBORep(const gfx::AbstDrawAttrs &) override
    {
        return new CountingVBORep(&nUpdated);
    }
};

}  // namespace

TEST(DisplayContextDrawElem, CreationClearsTheUpdateFlag)
{
    DrawElemDC dc;
    TestElems arr;
    dc.allocBuffer(arr, 4, 6);
    arr.setUpdated(true);

    dc.drawElem(arr);  // creates the buffer with the current data
    EXPECT_FALSE(arr.isUpdated());
    dc.drawElem(arr);
    EXPECT_EQ(dc.nUpdated, 0);

    arr.setUpdated(true);  // an in-place change uploads once
    dc.drawElem(arr);
    dc.drawElem(arr);
    EXPECT_EQ(dc.nUpdated, 1);
}

// ---- DisplayList line color tracking ----
//
// A renderer bakes a single line color by calling color() once before
// startLines() (e.g. AtomIntrRenderer simple/dashed mode). startLines() must
// NOT discard that color: the built LineGpuPrim has to use the recorded
// per-vertex colors. If it falls back to uniform color, the line picks up the
// outer context's current (unrelated) color and renders wrong on first draw.
// The m_bSetColor flag is therefore reset per recording (recordStart), not per
// line block (startLines).

class DisplayListLineColorTest : public ::testing::Test
{
protected:
    MockDisplayContext dc;
    gfx::DisplayList dl;

    // Record one line segment, then build the GpuPrim on the mock context.
    void recordOneLine(bool bSetColor)
    {
        dl.recordStart();
        if (bSetColor) dl.color(gfx::SolidColor::createRGB(1.0, 1.0, 0.0));
        dl.startLines();
        dl.vertex(qlib::Vector4D(0, 0, 0));
        dl.vertex(qlib::Vector4D(1, 0, 0));
        dl.end();
        dl.recordEnd();
        dl.callDisplayListImpl(&dc);
    }
};

// color() before startLines() -> recorded vertex colors are used.
TEST_F(DisplayListLineColorTest, ColorBeforeStartLinesUsesVertColor)
{
    recordOneLine(true);
    ASSERT_NE(dl.getLineObj(), nullptr);
    EXPECT_TRUE(dl.getLineObj()->isUseVertColor());
}

// No color() at all -> uniform (outer context) color path is preserved.
TEST_F(DisplayListLineColorTest, NoColorUsesUniformColor)
{
    recordOneLine(false);
    ASSERT_NE(dl.getLineObj(), nullptr);
    EXPECT_FALSE(dl.getLineObj()->isUseVertColor());
}

// ---- TrigGpuPrim::LAYOUT_PACKED ----

namespace {

/// One attribute as a backend sees it
struct SeenAttr
{
    int loc, elems, type, pos, stride;
    bool integer;
};

/// VBORep that records what the backend is given: the attribute table and
/// the byte range of each upload
struct RecordingVBORep : public gfx::VBORep
{
    std::vector<SeenAttr> *pAttrs;
    std::vector<std::pair<size_t, size_t>> *pUploads;
    RecordingVBORep(std::vector<SeenAttr> *pa, std::vector<std::pair<size_t, size_t>> *pu)
        : pAttrs(pa), pUploads(pu)
    {
    }
    void bind() override {}
    void update(const gfx::AbstDrawAttrs &ada) override
    {
        if (!ada.isUpdated()) return;
        pUploads->emplace_back(ada.getUpdateOffset(), ada.getUpdateLength());
        ada.setUpdated(false);
    }
    void setAttrib(const gfx::AbstDrawAttrs &ada) override
    {
        pAttrs->clear();
        for (size_t i = 0; i < ada.getAttrSize(); ++i) {
            const int n = int(i);
            pAttrs->push_back(SeenAttr{ada.getAttrLoc(n), ada.getAttrElemSize(n),
                                       ada.getAttrTypeID(n), ada.getAttrPos(n),
                                       ada.getAttrStride(n), ada.isAttrInteger(n)});
        }
    }
    void draw(const gfx::AbstDrawAttrs &) override {}
    void unbind(const gfx::AbstDrawAttrs &) override {}
};

class RecordingDC : public MockDisplayContext
{
public:
    std::vector<SeenAttr> attrs;
    std::vector<std::pair<size_t, size_t>> uploads;
    void drawElem(const gfx::AbstDrawElem &ade) override
    {
        gfx::DisplayContext::drawElem(ade);
    }
    gfx::VBORep *createVBORep(const gfx::AbstDrawAttrs &) override
    {
        return new RecordingVBORep(&attrs, &uploads);
    }
};

/// Fill a triangle with the same data in either layout
void fillTriangle(gfx::TrigGpuPrim &prim)
{
    prim.setVertex(0, Vector4D(1.5, -2.25, 3.0));
    prim.setVertex(1, Vector4D(4, 5, 6));
    prim.setVertex(2, Vector4D(-7, 8, -9));
    const Vector4D norms[3] = {Vector4D(0, 0, 1), Vector4D(0.6, -0.8, 0),
                               Vector4D(0.267, 0.535, -0.802)};
    for (int i = 0; i < 3; ++i) {
        prim.setNormal(i, norms[i]);
        prim.setColor(i, gfx::SolidColor::createRGB(0.2 * i, 0.5, 1.0)->getDevCode(0));
        prim.setHitName(i, gfx::encodeHitName(10 + i));
    }
    prim.setFace(0, 0, 1, 2);
}

}  // namespace

// The packed layout stores the same data as the interleaved one (normals to
// within the 16-bit packing), so either can back the same renderer.
TEST(TrigGpuPrimPacked, StoresTheSameDataAsInterleaved)
{
    MockDisplayContext dc;
    gfx::TrigGpuPrim inter, packed;
    ASSERT_TRUE(inter.init(&dc));
    ASSERT_TRUE(packed.init(&dc));
    packed.setLayout(gfx::TrigGpuPrim::LAYOUT_PACKED);
    inter.alloc(&dc, 3, 1);
    packed.alloc(&dc, 3, 1);
    fillTriangle(inter);
    fillTriangle(packed);

    EXPECT_EQ(packed.getVertexSize(), 3);
    EXPECT_EQ(packed.getFaceSize(), 1);
    for (int i = 0; i < 3; ++i) {
        EXPECT_TRUE(packed.getVertex(i).equals(inter.getVertex(i)));
        EXPECT_EQ(packed.getColorRGBA(i), inter.getColorRGBA(i));
        EXPECT_EQ(packed.getHitName(i), inter.getHitName(i));
        const Vector4D d = packed.getNormal(i) - inter.getNormal(i);
        EXPECT_LT(d.length(), 1.0e-4) << "vertex " << i;
    }
    // axis-aligned unit normals survive the packing exactly
    EXPECT_DOUBLE_EQ(packed.getNormal(0).z(), 1.0);
}

// The backend gets one block per attribute (the addon and the WebGL buffer
// store rely on these offsets and strides).
TEST(TrigGpuPrimPacked, AttributeTableDescribesTheBlocks)
{
    RecordingDC dc;
    gfx::TrigGpuPrim prim;
    ASSERT_TRUE(prim.init(&dc));
    prim.setLayout(gfx::TrigGpuPrim::LAYOUT_PACKED);
    const int N = 3;
    prim.alloc(&dc, N, 1);
    fillTriangle(prim);
    prim.draw(&dc);

    using qlib::type_consts;
    ASSERT_EQ(dc.attrs.size(), 4u);
    const SeenAttr &pos = dc.attrs[0], &nrm = dc.attrs[1], &col = dc.attrs[2],
                   &hit = dc.attrs[3];
    EXPECT_EQ(pos.type, type_consts::QTC_FLOAT32);
    EXPECT_EQ(pos.elems, 3);
    EXPECT_EQ(pos.pos, 0);
    EXPECT_EQ(pos.stride, 12);
    // four components: D3D11 (ANGLE) has no three-component 16-bit format
    EXPECT_EQ(nrm.type, type_consts::QTC_INT16);
    EXPECT_EQ(nrm.elems, 4);
    EXPECT_EQ(nrm.pos, 12 * N);
    EXPECT_EQ(nrm.stride, 8);
    EXPECT_EQ(col.type, type_consts::QTC_UINT8);
    EXPECT_EQ(col.pos, 20 * N);
    EXPECT_EQ(col.stride, 4);
    EXPECT_EQ(hit.type, type_consts::QTC_UINT32);
    EXPECT_EQ(hit.pos, 24 * N);
    EXPECT_EQ(hit.stride, 4);
    EXPECT_TRUE(hit.integer);

    // the blocks the in-place writers get are the same ones
    const gfx::TrigGpuPrim::PackedArrays a = prim.getPackedArrays();
    const qbyte *base = reinterpret_cast<const qbyte *>(a.pos);
    EXPECT_EQ(reinterpret_cast<const qbyte *>(a.norm) - base, 12 * N);
    EXPECT_EQ(a.color - base, 20 * N);
    EXPECT_EQ(reinterpret_cast<const qbyte *>(a.hitName) - base, 24 * N);
}

// markUpdated() re-uploads only the blocks of the flagged data in the packed
// layout, and everything in the interleaved one.
TEST(TrigGpuPrimPacked, MarkUpdatedUploadsOnlyTheFlaggedBlocks)
{
    using gfx::TrigGpuPrim;
    const size_t N = 3;
    RecordingDC dc;
    TrigGpuPrim prim;
    ASSERT_TRUE(prim.init(&dc));
    prim.setLayout(TrigGpuPrim::LAYOUT_PACKED);
    prim.alloc(&dc, int(N), 1);
    fillTriangle(prim);
    prim.draw(&dc);  // creates the buffer with the data
    dc.uploads.clear();

    prim.markUpdated(TrigGpuPrim::UPD_GEOM);
    prim.draw(&dc);
    prim.markUpdated(TrigGpuPrim::UPD_COLOR);
    prim.draw(&dc);
    prim.markUpdated(TrigGpuPrim::UPD_GEOM | TrigGpuPrim::UPD_COLOR);
    prim.draw(&dc);
    const std::vector<std::pair<size_t, size_t>> expected = {
        {0, 20 * N}, {20 * N, 4 * N}, {0, 24 * N}};
    EXPECT_EQ(dc.uploads, expected);

    TrigGpuPrim inter;
    ASSERT_TRUE(inter.init(&dc));
    inter.alloc(&dc, int(N), 1);
    fillTriangle(inter);
    inter.draw(&dc);
    dc.uploads.clear();
    inter.markUpdated(TrigGpuPrim::UPD_GEOM);
    inter.draw(&dc);
    ASSERT_EQ(dc.uploads.size(), 1u);
    EXPECT_EQ(dc.uploads[0].second, 0u);  // whole buffer
}

// Update ranges marked before an upload merge into one covering range; a
// whole-data mark stays whole.
TEST(AbstDrawElemUpdateRange, RangesMergeAndWholeWins)
{
    TestElems arr;
    MockDisplayContext dc;
    dc.allocBuffer(arr, 4, 6);

    arr.setUpdatedRange(16, 8);
    arr.setUpdatedRange(4, 4);
    EXPECT_TRUE(arr.isUpdated());
    EXPECT_EQ(arr.getUpdateOffset(), 4u);
    EXPECT_EQ(arr.getUpdateLength(), 20u);

    arr.setUpdated(true);
    arr.setUpdatedRange(0, 4);
    EXPECT_EQ(arr.getUpdateLength(), 0u);

    arr.setUpdated(false);
    EXPECT_FALSE(arr.isUpdated());
}
