#include <gtest/gtest.h>

#include <common.h>

#include "modules/rendering/RenderSettings.hpp"
#include "modules/rendering/UmbreonDisplayContext.hpp"
#include "modules/rendering/UmbreonSceneExporter.hpp"

#include <qsys/Camera.hpp>
#include <qsys/Scene.hpp>
#include <qsys/SceneManager.hpp>

#include <gfx/AbstractColor.hpp>
#include <gfx/SolidColor.hpp>
#include <qlib/Vector4D.hpp>

#include <cmath>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <functional>
#include <algorithm>
#include <iterator>
#include <string>
#include <vector>

using qlib::Vector4D;
using render::UmbreonDisplayContext;
using render::UmbreonRenderParams;

namespace {

/// Offset of the red channel of the center pixel of a 64x64 RGB frame.
const std::size_t kCenterPx = (static_cast<std::size_t>(32) * 64 + 32) * 3;

/// Orthographic eye-space camera at (0, 0, dist) looking down -Z, with a view
/// height of `zoom`.
void initView(UmbreonDisplayContext &ctx, double zoom, double dist = 100.0)
{
    ctx.init();
    ctx.setPerspective(false);
    ctx.setViewDist(dist);
    ctx.setZoom(zoom);
    ctx.loadIdent();
}

/// Triangle (-r, -r) (r, -r) (0, r) at eye z, facing the camera.
void faceTriangle(UmbreonDisplayContext &ctx, double r, double z)
{
    ctx.startTriangles();
    for (const Vector4D &v : {Vector4D(-r, -r, z), Vector4D(r, -r, z), Vector4D(0.0, r, z)}) {
        ctx.normal(Vector4D(0.0, 0.0, 1.0));
        ctx.vertex(v);
    }
    ctx.end();
}

/// Rectangle x0..x1, -r..r at eye z, facing the camera.
void faceRect(UmbreonDisplayContext &ctx, double x0, double x1, double r, double z)
{
    const Vector4D a(x0, -r, z), b(x1, -r, z), c(x1, r, z), d(x0, r, z);
    ctx.startTriangles();
    for (const Vector4D &v : {a, b, c, a, c, d}) {
        ctx.normal(Vector4D(0.0, 0.0, 1.0));
        ctx.vertex(v);
    }
    ctx.end();
}

void faceSquare(UmbreonDisplayContext &ctx, double r, double z)
{
    faceRect(ctx, -r, r, r, z);
}

/// Parameters of a square frame with one sample per pixel.
UmbreonRenderParams frameParams(int dim)
{
    UmbreonRenderParams prm;
    prm.width = dim;
    prm.height = dim;
    prm.supersample = 1;
    return prm;
}

/// Render the accumulated scene into an RGB frame.
std::vector<unsigned char> renderFrame(UmbreonDisplayContext &ctx,
                                       const UmbreonRenderParams &prm)
{
    int ow = 0, oh = 0, ncomp = 0;
    std::vector<unsigned char> pix;
    ctx.render(prm, ow, oh, ncomp, pix);
    EXPECT_EQ(ow, prm.width);
    EXPECT_EQ(oh, prm.height);
    EXPECT_EQ(ncomp, 3);
    const std::size_t size = static_cast<std::size_t>(prm.width) * prm.height * 3;
    EXPECT_EQ(pix.size(), size);
    pix.resize(size);  // a wrong size is reported above; keep the reads valid
    return pix;
}

/// Near-black pixels: every channel is below `level`.
std::size_t countInk(const std::vector<unsigned char> &pix, int level = 60)
{
    std::size_t n = 0;
    for (std::size_t i = 0; i + 2 < pix.size(); i += 3)
        if (pix[i] < level && pix[i + 1] < level && pix[i + 2] < level) ++n;
    return n;
}

/// Strongly red pixels (a renderer's own red edge color).
std::size_t countRedInk(const std::vector<unsigned char> &pix)
{
    std::size_t n = 0;
    for (std::size_t i = 0; i + 2 < pix.size(); i += 3)
        if (pix[i] > 150 && pix[i + 1] < 90 && pix[i + 2] < 90) ++n;
    return n;
}

}  // namespace

// Pins the edge-width unit conversion: getEdgeLineWidth() is a world-space
// length (A) and umbreon's stroke width is the FULL band width in FINAL pixels,
// so the conversion is edgeLineWidth / lineScale -- ONE to one, matching the GL
// view's inverted-hull band (see the derivation in UmbreonDisplayContext). The
// POV convention (a cylinder of RADIUS edgeLineWidth, i.e. 2x) is what this
// guards against: it inked every rendered image twice as heavy as the GL view.
//
// A white quad facing the camera is bordered on a blue background; the ink is
// the only BLACK in the frame, so the band is measured by scanning the center
// row for its dark run. lineScale is set to 0.1 A/px and the width to 0.8 A, so
// the band must come out ~8 px wide (16 px would be the POV convention).
TEST(UmbreonExport, EdgeWidthConvertsAngstromToFinalPixels)
{
    const double kLineScale = 0.1;  // A per pixel
    const double kEdgeWidthA = 0.8;
    const int kExpectPx = int(kEdgeWidthA / kLineScale + 0.5);  // 8

    UmbreonDisplayContext ctx;
    initView(ctx, 6.4);  // 64 px over 6.4 A == kLineScale
    ctx.setLineScale(kLineScale);
    ctx.setBgColor(gfx::SolidColor::createRGB(0.0, 0.0, 1.0));

    ctx.enableEdgeLines(true);
    ctx.setEdgeLineType(gfx::DisplayContext::ELT_EDGES);
    ctx.setEdgeLineWidth(kEdgeWidthA);
    ctx.setEdgeLineColor(gfx::SolidColor::createRGB(0.0, 0.0, 0.0));

    ctx.startRender();
    ctx.startSection("width");

    // A white quad facing the camera: no silhouette (it is flat-on), so the
    // only inked feature is its open border.
    ctx.color(gfx::SolidColor::createRGB(1.0, 1.0, 1.0));
    faceSquare(ctx, 2.0, 0.0);

    ctx.endSection();

    const std::vector<unsigned char> pix = renderFrame(ctx, frameParams(64));

    // Longest run of BLACK (all channels dark) in the center row: neither the
    // white quad nor the blue background is dark in every channel.
    int best = 0, run = 0;
    for (int x = 0; x < 64; ++x) {
        const std::size_t i = (static_cast<std::size_t>(32) * 64 + x) * 3;
        const bool ink = pix[i] < 60 && pix[i + 1] < 60 && pix[i + 2] < 60;
        run = ink ? run + 1 : 0;
        if (run > best) best = run;
    }
    // +-2 px covers the ribbon's antialiased shoulders while still rejecting
    // the 2x (POV radius) conversion.
    EXPECT_NEAR(best, kExpectPx, 2);
}

// Pins the slab near-clip path (setClipZ): with the clip plane at z = 1, a GREEN
// triangle at z=0 is inside the slab and a RED one at z=2 is in front of the
// plane. The clipping is umbreon's; the mesh is handed over uncut, and the red
// triangle is removed by the plane. The second round adds the stroke edge pass
// and supersampling, what the app renders with: umbreon captures the clip-cut
// G-buffer only when clip planes AND stroke edges are both on.
TEST(UmbreonExport, ClipsGeometryInFrontOfSlabPlane)
{
    for (const bool edges : {false, true}) {
        SCOPED_TRACE(edges);
        UmbreonDisplayContext ctx;
        initView(ctx, 6.0);
        ctx.setSlabDepth(2.0);  // near clip plane at z = slab/2 = 1.0
        ctx.setClipZ(true);
        if (edges) {
            ctx.setLineScale(6.0 / 64.0);
            ctx.enableEdgeLines(true);
            ctx.setEdgeLineType(gfx::DisplayContext::ELT_EDGES);
            ctx.setEdgeLineWidth(0.06);
            ctx.setEdgeLineColor(gfx::SolidColor::createRGB(0.0, 0.0, 0.0));
        }

        ctx.startRender();
        ctx.startSection("clip");
        ctx.color(gfx::SolidColor::createRGB(0.0, 1.0, 0.0));
        faceTriangle(ctx, 2.0, 0.0);
        ctx.color(gfx::SolidColor::createRGB(1.0, 0.0, 0.0));
        faceTriangle(ctx, 2.0, 2.0);
        ctx.endSection();

        UmbreonRenderParams prm = frameParams(64);
        if (edges) prm.supersample = 3;
        const std::vector<unsigned char> pix = renderFrame(ctx, prm);
        EXPECT_GT(pix[kCenterPx + 1], 30);  // green (inside the slab) is visible
        EXPECT_LT(pix[kCenterPx], 30);      // red (in front of the plane) is gone
    }
}

// Slab cap (DisplayContext::drawClipCapSolid / setClipCapColor /
// setClipCapGrid): a renderer hands over the closed solid of its section and
// the paint, and umbreon caps the cut of the solid by the near clip plane
// (z = slab/2 = 1 here). The solid is the cube [-2,2]^3, shifted by +1 in x
// by the model-view matrix, so the grid points come back in the caller's
// (model) coordinates: on the plane z = 1, x shifted by -1 from eye space.
namespace {
void drawCapCube(UmbreonDisplayContext &ctx)
{
    std::vector<Vector4D> v;
    for (int c = 0; c < 8; ++c)
        v.push_back(Vector4D((c & 1) ? 2.0 : -2.0, (c & 2) ? 2.0 : -2.0,
                             (c & 4) ? 2.0 : -2.0));
    const std::vector<int> f = {0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6,
                                0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7,
                                0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5};
    ctx.drawClipCapSolid(v, f);
}

std::vector<unsigned char> renderCap(const std::function<void(UmbreonDisplayContext &)> &paint)
{
    UmbreonDisplayContext ctx;
    initView(ctx, 6.0);
    ctx.setSlabDepth(2.0);
    ctx.setClipZ(true);
    ctx.setLineScale(6.0 / 64.0);
    ctx.translate(Vector4D(1.0, 0.0, 0.0));
    EXPECT_TRUE(ctx.hasClipCapSolid());

    ctx.startRender();
    ctx.startSection("cap");
    drawCapCube(ctx);
    paint(ctx);
    ctx.endSection();

    return renderFrame(ctx, frameParams(64));
}
}  // namespace

TEST(UmbreonExport, ClipCapPaintsTheCutOfTheSolid)
{
    // one colour: the solid itself is not drawn, its cut is
    std::vector<unsigned char> pix = renderCap([](UmbreonDisplayContext &ctx) {
        ctx.setClipCapColor(gfx::makeRGBACode(0, 0, 255, 255));
    });
    EXPECT_GT(pix[kCenterPx + 2], 60);
    EXPECT_LT(pix[kCenterPx], 10);
    EXPECT_LT(pix[0 + 2], 10);  // the corner is beside the solid

    // the grid: points on the plane, in model coordinates
    bool bOnPlane = true;
    double xmin = 1e9;
    pix = renderCap([&](UmbreonDisplayContext &ctx) {
        ctx.setClipCapGrid(0.5, [&](const std::vector<Vector4D> &pts,
                                    std::vector<quint32> &codes) {
            for (const Vector4D &p : pts) {
                bOnPlane = bOnPlane && std::abs(p.z() - 1.0) < 1e-6;
                xmin = std::min(xmin, p.x());
            }
            codes.assign(pts.size(), gfx::makeRGBACode(255, 0, 0, 255));
        });
    });
    EXPECT_TRUE(bOnPlane);
    EXPECT_NEAR(xmin, -2.0, 0.5);  // eye x >= -1 (the solid), minus the shift
    EXPECT_GT(pix[kCenterPx], 60);
    EXPECT_LT(pix[kCenterPx + 2], 10);
}

// Clip plane of a renderer (DisplayContext::setClipPlanes): the section's
// plane reaches umbreon as the plane of its group, and its cap is drawn
// without any slab clipping (the scene's slab cap switch plays no part). The
// cube [-2,2]^3 is cut at z = 0 keeping z <= 0, so its cap faces the camera.
TEST(UmbreonExport, ClipPlaneCapNeedsNoSlab)
{
    auto render = [](bool bCap) {
        UmbreonDisplayContext ctx;
        initView(ctx, 6.0);
        ctx.setSlabDepth(200.0);
        ctx.setClipZ(false);
        ctx.setLineScale(6.0 / 64.0);
        EXPECT_FALSE(ctx.hasClipCapSolid());
        EXPECT_FALSE(ctx.hasClipPlaneCap());

        ctx.startRender();
        std::vector<gfx::ClipPlane> planes;
        planes.push_back(gfx::ClipPlane(Vector4D(0.0, 0.0, -1.0), Vector4D(0.0, 0.0, 0.0)));
        ctx.setClipPlanes(planes);
        EXPECT_TRUE(ctx.hasClipPlaneCap());
        ctx.startSection("cap");
        if (bCap) {
            ctx.setClipCapTargets(false, true);
            drawCapCube(ctx);
            ctx.setClipCapColor(gfx::makeRGBACode(0, 0, 255, 255));
        }
        ctx.endSection();
        ctx.clearClipPlanes();

        return renderFrame(ctx, frameParams(64));
    };

    std::vector<unsigned char> pix = render(true);
    EXPECT_GT(pix[kCenterPx + 2], 60);  // the blue cap
    EXPECT_LT(pix[kCenterPx], 10);
    EXPECT_LT(pix[0 + 2], 10);  // beside the solid: nothing

    // no cap described: the plane alone paints nothing
    pix = render(false);
    EXPECT_LT(pix[kCenterPx + 2], 10);
}

// The triangles of a section marked with setClipCapSection are its cap
// solid, counted by winding: two overlapping green cubes (the second moved by
// (1, 0, 1), so no faces coincide) cut by the clip plane at z = 1 show the blue
// cap at the center, inside both (a parity count would leave a hole there).
TEST(UmbreonExport, ClipCapSectionCapsTheUnionOfItsTriangles)
{
    UmbreonDisplayContext ctx;
    initView(ctx, 6.0);
    ctx.setSlabDepth(2.0);  // near clip plane at z = 1
    ctx.setClipZ(true);
    ASSERT_TRUE(ctx.hasClipCapSolid());

    ctx.startRender();
    ctx.startSection("capsec");
    ctx.setClipCapSection(gfx::makeRGBACode(0, 0, 255, 255));
    ctx.color(gfx::SolidColor::createRGB(0.0, 1.0, 0.0));
    // outward faces of the cube [-2, 2]^3 (corner c: x, y, z by its bits)
    const int f[] = {0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4,
                     2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5};
    for (const Vector4D &d : {Vector4D(0.0, 0.0, 0.0), Vector4D(1.0, 0.0, 1.0)}) {
        ctx.startTriangles();
        for (int c : f) {
            ctx.normal(Vector4D(0.0, 0.0, 1.0));
            ctx.vertex(Vector4D((c & 1) ? 2.0 : -2.0, (c & 2) ? 2.0 : -2.0,
                                (c & 4) ? 2.0 : -2.0) + d);
        }
        ctx.end();
    }
    ctx.endSection();

    const std::vector<unsigned char> pix = renderFrame(ctx, frameParams(64));
    EXPECT_GT(pix[kCenterPx + 2], 60);
    EXPECT_LT(pix[kCenterPx + 1], 10);
}

// The spheres of a section marked with setClipCapPrims cap their cut: a red
// sphere (center z=1.5, radius 0.6) cut by the clip plane at z=1 shows, on
// the view axis, the blue solid cap colour instead of its red inside.
TEST(UmbreonExport, ClipCapPrimsPaintTheCutOfTheSphere)
{
    UmbreonDisplayContext ctx;
    initView(ctx, 4.0);
    ctx.setSlabDepth(2.0);  // near clip plane at z = 1
    ctx.setClipZ(true);
    ASSERT_TRUE(ctx.hasClipCapSolid());

    ctx.startRender();
    ctx.startSection("capsph");
    ctx.setClipCapPrims(true, gfx::makeRGBACode(0, 0, 255, 255));
    ctx.color(gfx::SolidColor::createRGB(1.0, 0.0, 0.0));
    ctx.sphere(0.6, Vector4D(0.0, 0.0, 1.5));
    ctx.endSection();

    const std::vector<unsigned char> pix = renderFrame(ctx, frameParams(64));
    EXPECT_GT(pix[kCenterPx + 2], 60);
    EXPECT_LT(pix[kCenterPx], 10);
}

// Pins that the slab plane cuts the ANALYTIC primitives too: spheres and
// cylinders are handed to umbreon whole and its clipNear plane does the
// cutting. The RED sphere (center z=1.5, radius 0.6) straddles the clip plane
// at z=1, and its rim -- everything more than ~0.37 off the view axis -- lies
// ENTIRELY in front of that plane. The probe sits in the rim, so it shows the
// sphere when clipping is off and the GREEN backdrop (z=0, inside the slab)
// when it is on. The CueMol-side clip this replaces could not cut a quadric: it
// only dropped a sphere fully in front of the plane and drew the rest whole,
// which left the probe red in both renders.
TEST(UmbreonExport, ClipPlaneCutsAnalyticSphere)
{
    // Orthographic: 64 px over a zoom (view height) of 4.0 => 16 px per world
    // unit, so pixel x=39 is world x = (39 + 0.5 - 32) / 16 = 0.47 -- inside the
    // sphere's 0.6 disk, and on the cut-away rim. The scene is symmetric about
    // the view axis, so the probe does not depend on the image axis directions.
    const int kProbeX = 39, kProbeY = 32;

    auto renderProbe = [kProbeX, kProbeY](bool useClipZ, unsigned char &red,
                                          unsigned char &green) {
        UmbreonDisplayContext ctx;
        initView(ctx, 4.0);
        ctx.setSlabDepth(2.0);  // near clip plane at z = slab/2 = 1.0
        ctx.setClipZ(useClipZ);

        ctx.startRender();
        ctx.startSection("clipsph");

        // GREEN backdrop at z=0 (inside the slab)
        ctx.color(gfx::SolidColor::createRGB(0.0, 1.0, 0.0));
        faceTriangle(ctx, 2.0, 0.0);

        // RED sphere straddling the clip plane (spans z = 0.9 .. 2.1)
        ctx.color(gfx::SolidColor::createRGB(1.0, 0.0, 0.0));
        ctx.sphere(0.6, Vector4D(0.0, 0.0, 1.5));

        ctx.endSection();

        const std::vector<unsigned char> pix = renderFrame(ctx, frameParams(64));

        const std::size_t c =
            (static_cast<std::size_t>(kProbeY) * 64 + kProbeX) * 3;
        red = pix[c + 0];
        green = pix[c + 1];
    };

    unsigned char red = 0, green = 0;

    renderProbe(false, red, green);
    EXPECT_GT(red, 30);    // unclipped: the whole sphere is drawn
    EXPECT_LT(green, 30);

    renderProbe(true, red, green);
    EXPECT_LT(red, 30);    // clipped: the sphere's rim is cut away
    EXPECT_GT(green, 30);  // the backdrop inside the slab shows through
}

// Pins the output encoding contract: the umbreon linear HDR framebuffer is
// mapped STRAIGHT to 8-bit (clamp [0,1] * 255) with NO assumed_gamma and NO
// sRGB OETF -- the PNG sRGB tag carries the display transfer curve instead.
// Verified through linearity: a flat ambient ("nolighting") surface shades to
// out = k * pigment, so doubling the pigment (0.25 -> 0.5) must double the
// output byte. A sRGB OETF would compress that ratio to ~1.37 and an
// assumed_gamma 2.2 would expand it to ~4.6; only the direct linear map gives 2.
TEST(UmbreonExport, OutputIsDirectLinearMap)
{
    auto renderGray = [](double gray) {
        UmbreonDisplayContext ctx;
        initView(ctx, 6.0);
        ctx.setSlabDepth(1.0e6);  // push depth fog far away (negligible)

        ctx.startRender();
        ctx.startSection("gray");
        ctx.setMaterial("nolighting");  // flat ambient: out = k * pigment
        ctx.color(gfx::SolidColor::createRGB(gray, gray, gray));
        faceTriangle(ctx, 2.0, 0.0);
        ctx.endSection();

        return renderFrame(ctx, frameParams(64));
    };

    std::vector<unsigned char> quarter = renderGray(0.25);
    std::vector<unsigned char> half = renderGray(0.5);

    ASSERT_GT(quarter[kCenterPx], 8);  // both grays are visible
    ASSERT_GT(half[kCenterPx], 8);

    // Linear map (no gamma, no sRGB): half / quarter == 2. Rounding keeps it
    // well inside [1.75, 2.25]; sRGB (~1.37) and gamma-2.2 (~4.6) are far out.
    const double ratio =
        static_cast<double>(half[kCenterPx]) / static_cast<double>(quarter[kCenterPx]);
    EXPECT_NEAR(ratio, 2.0, 0.25);
}

// Renders one flat gray triangle (normal +Z, facing the camera) carrying
// `matName`, at 64x64. The test below varies only
// the material name, so the material resolution IS the discriminator.
static std::vector<unsigned char> renderTriangleWithMaterial(const char *matName)
{
    UmbreonDisplayContext ctx;
    initView(ctx, 6.0);
    ctx.setSlabDepth(1.0e6);  // push the depth fog far away (negligible)

    ctx.startRender();
    ctx.startSection("m");
    ctx.setMaterial(matName);  // before color(): the CLUT captures the name
    ctx.color(gfx::SolidColor::createRGB(0.5, 0.5, 0.5));
    faceTriangle(ctx, 2.0, 0.0);
    ctx.endSection();

    return renderFrame(ctx, frameParams(64));
}

// Pins per-material resolution (setMaterial -> CLUT -> lookupMaterial ->
// umbreon::Material). "nolighting" (ambient 1.0) and "shadow" (ambient 0.75)
// are flat and differ ONLY by their ambient term. "metallic_chrome" is an
// authored metal, whose diffuse lobe is zero, so it is darker than the default
// plastic; it used to have no entry and to render exactly like "default".
TEST(UmbreonExport, MaterialsAreLookedUpByName)
{
    auto level = [](const char *matName) {
        return static_cast<int>(renderTriangleWithMaterial(matName)[kCenterPx]);
    };
    EXPECT_GT(level("shadow"), 8);
    EXPECT_GT(level("nolighting"), level("shadow") + 15);
    EXPECT_LT(level("metallic_chrome"), level("default"));
}

// Pins the transparent-background path (transparentBackground -> RGBA output
// with alpha = coverage). An opaque triangle covers the center; a corner has no
// geometry. The output must be 4-component, with the covered center fully
// opaque (alpha 255) and the empty corner fully transparent (alpha 0, and RGB
// zeroed by the un-premultiply).
TEST(UmbreonExport, RendersTransparentBackground)
{
    UmbreonDisplayContext ctx;
    initView(ctx, 6.0);

    ctx.startRender();
    ctx.startSection("t");
    ctx.color(gfx::SolidColor::createRGB(0.2, 0.8, 0.2));
    faceTriangle(ctx, 2.0, 0.0);
    ctx.endSection();

    UmbreonRenderParams prm = frameParams(64);
    prm.transparentBackground = true;
    int ow = 0, oh = 0, ncomp = 0;
    std::vector<unsigned char> pix;
    ctx.render(prm, ow, oh, ncomp, pix);

    EXPECT_EQ(ncomp, 4);
    ASSERT_EQ(pix.size(), static_cast<std::size_t>(64 * 64 * 4));

    // center: covered by the opaque triangle -> fully opaque
    const std::size_t center = (static_cast<std::size_t>(32) * 64 + 32) * 4;
    EXPECT_EQ(pix[center + 3], 255);
    EXPECT_GT(pix[center + 1], 8);  // the green surface shows through

    // top-left corner: no geometry -> fully transparent, RGB un-premultiplied to 0
    const std::size_t corner = 0;
    EXPECT_EQ(pix[corner + 3], 0);
    EXPECT_EQ(pix[corner + 0], 0);
    EXPECT_EQ(pix[corner + 1], 0);
    EXPECT_EQ(pix[corner + 2], 0);
}

// aoDiffuseFactor is the parameter of the AO recipe that decides whether AO is visible at all: AO
// darkens only the ambient term by default, and CueMol's default lighting puts
// most of its energy in the direct lights, so AO at factor 0 barely changes the
// image. Raising it to 1.0 must darken the occluded region measurably. This
// pins the wiring that the Rendering window's AO quality presets depend on.
namespace {

/// Mean of every channel byte -- a proxy for overall image brightness.
double meanLevel(const std::vector<unsigned char> &pix)
{
    if (pix.empty())
        return 0.0;
    double sum = 0.0;
    for (unsigned char c : pix) sum += double(c);
    return sum / double(pix.size());
}

/// A plane with a sphere hovering in front of it, rendered with the supplied
/// AO settings. The sphere occludes the plane, so AO has something to darken.
std::vector<unsigned char> renderAoRecipe(const UmbreonRenderParams &aoPrm)
{
    UmbreonDisplayContext ctx;
    initView(ctx, 8.0);

    ctx.startRender();
    ctx.startSection("s");
    ctx.color(gfx::SolidColor::createRGB(0.8, 0.8, 0.8));
    faceSquare(ctx, 3.0, 0.0);
    ctx.sphere(1.2, Vector4D(0.0, 0.0, 1.5));
    ctx.endSection();

    UmbreonRenderParams prm = aoPrm;
    prm.width = 64;
    prm.height = 64;
    return renderFrame(ctx, prm);
}

}  // anonymous namespace

TEST(UmbreonExport, AoDiffuseFactorDarkensOccludedGeometry)
{
    UmbreonRenderParams prm;
    prm.supersample = 1;
    prm.aoSamples = 32;
    prm.aoDistance = 10.0;
    prm.aoIntensity = 1.0;
    prm.aoLowDiscrepancy = true;

    // Ambient-only AO (umbreon's default factor).
    std::vector<unsigned char> ambientOnly = renderAoRecipe(prm);

    // The recipe value: AO also darkens the direct diffuse term.
    prm.aoDiffuseFactor = 1.0;
    std::vector<unsigned char> withDiffuse = renderAoRecipe(prm);

    // Strictly darker overall, not merely different: the occluded plane loses
    // direct diffuse energy it kept at factor 0.
    EXPECT_LT(meanLevel(withDiffuse), meanLevel(ambientOnly) - 1.0);
}

// AO radius auto-scaling: aoDistance <= 0 means "derive it from this scene".
// A fixed world radius would make the same setting darken a small molecule and
// do nothing on a large one, since AO only finds occluders within the radius.
TEST(UmbreonExport, AutoAoDistanceScalesWithTheScene)
{
    // The same geometry at two scales. With auto distance both must show AO;
    // a fixed radius tuned for the small one leaves the large one untouched.
    auto renderScaled = [](double scale, double aoDistance) {
        UmbreonDisplayContext ctx;
        initView(ctx, 8.0 * scale, 100.0 * scale);

        ctx.startRender();
        ctx.startSection("s");
        ctx.color(gfx::SolidColor::createRGB(0.8, 0.8, 0.8));
        faceSquare(ctx, 3.0 * scale, 0.0);
        ctx.sphere(1.2 * scale, Vector4D(0.0, 0.0, 1.5 * scale));
        ctx.endSection();

        UmbreonRenderParams prm = frameParams(64);
        prm.aoSamples = 32;
        prm.aoDistance = aoDistance;
        prm.aoIntensity = 1.0;
        prm.aoDiffuseFactor = 1.0;
        return renderFrame(ctx, prm);
    };

    const double smallAo = meanLevel(renderScaled(1.0, 0.0));   // auto
    const double largeAo = meanLevel(renderScaled(20.0, 0.0));  // auto
    // A radius tuned for the small scene, used unchanged on the large one.
    const double largeFixed = meanLevel(renderScaled(20.0, 10.0));

    // Auto keeps the occlusion at both scales: the 20x scene is darkened about
    // as much as the 1x one, while the fixed radius leaves it much brighter.
    EXPECT_NEAR(largeAo, smallAo, 6.0);
    EXPECT_LT(largeAo, largeFixed - 1.0);
}

// Each render parameter, changed on its own, changes the picture -- so one that
// is not wired cannot hide behind the others. A row starts from plain local
// shading, from AO, or from GI (the lights' ambient part and the gradient sky
// act on the picture only through the GI gather). aoBentNormal is not here:
// it changes nothing while umbreon's sky and ground tints are both white, and
// no setting reaches them.
TEST(UmbreonExport, EachRenderParameterReachesTheRenderer)
{
    UmbreonRenderParams plain;
    plain.supersample = 1;
    UmbreonRenderParams ao = plain;
    ao.supersample = 2;  // aoResDiv engages only above 1
    ao.aoSamples = 16;
    ao.aoDistance = 10.0;
    ao.aoIntensity = 1.0;
    ao.aoDiffuseFactor = 1.0;
    UmbreonRenderParams gi = plain;
    gi.giEnabled = true;
    gi.giSamples = 16;
    gi.giDenoise = false;

    typedef UmbreonRenderParams Prm;
    const struct
    {
        const char *name;
        const Prm &base;
        std::function<void(Prm &)> change;
    } rows[] = {
        {"shadows", plain,
         [](Prm &p) {
             p.shadows = true;
             p.shadowSamples = 4;
             p.lightRadius = 2.0;
         }},
        {"adaptive AA", plain,
         [](Prm &p) {
             p.aaMode = 1;
             p.aaDepth = 3;
         }},
        {"lightIntensity", plain, [](Prm &p) { p.lightIntensity = 0.65; }},
        {"flashFraction", plain, [](Prm &p) { p.flashFraction = 0.0; }},
        {"aoSamples", ao, [](Prm &p) { p.aoSamples = 0; }},
        {"aoMultiScale", ao, [](Prm &p) { p.aoMultiScale = true; }},
        {"aoLowDiscrepancy", ao, [](Prm &p) { p.aoLowDiscrepancy = true; }},
        {"aoResDiv", ao, [](Prm &p) { p.aoResDiv = -1; }},
        {"giEnabled", gi, [](Prm &p) { p.giEnabled = false; }},
        {"giDenoise", gi, [](Prm &p) { p.giDenoise = true; }},
        {"ambientFraction", gi, [](Prm &p) { p.ambientFraction = 0.0; }},
        {"giSkyGradient", gi,
         [](Prm &p) {
             p.giSkyGradient = true;
             p.giGroundColorSet = true;
             p.giGroundColor[0] = p.giGroundColor[1] = p.giGroundColor[2] = 0.2f;
         }},
    };
    for (const auto &row : rows) {
        SCOPED_TRACE(row.name);
        Prm changed = row.base;
        row.change(changed);
        const std::vector<unsigned char> pix = renderAoRecipe(changed);
        EXPECT_NE(renderAoRecipe(row.base), pix);
        EXPECT_GT(meanLevel(pix), 1.0);  // still a lit frame
    }
}

// Pins the GI integrator's TRACED reflection (the pt2 behavior CueMol asks for
// via giIntegrator=2 in buildSceneAndOptions): a reflective material must mirror
// the actual scene geometry, not the background color.
//
// Setup: a gray "spec_metal" panel (a principled metal: metallic 0.7,
// roughness 0.37, no POV reflection scalar, so the non-pt2 fake environment
// term would be F0 * background) tilted 45 deg about Y, so its mirror
// direction is exactly -X. Note
// the traced lobe is glossy at that roughness, not a sharp mirror; the
// threshold below has margin for the spread. A red "matte"
// panel sits at x = -4, OUTSIDE the view frustum (zoom 6 => the frame spans x
// in [-3,3]) and edge-on to the camera, so it is invisible directly and can
// only reach the metal through a reflection bounce. The background is black.
//
// The discriminator is the MAGNITUDE of the red the metal picks up. A traced
// specular lobe picks up the red panel itself. The older fake environment
// term composites F0 * background = F0 * black = 0, and leaves only the
// diffuse gather's bounce -- the red panel subtends a small
// part of the cosine-weighted hemisphere, so that is an order of magnitude
// weaker. The threshold below sits between the two measured regimes.
TEST(UmbreonExport, ReflectiveMaterialMirrorsSceneGeometryUnderGI)
{
    UmbreonDisplayContext ctx;
    initView(ctx, 6.0);
    ctx.setSlabDepth(1.0e6);  // push the depth fog far away (negligible)

    ctx.startRender();
    ctx.startSection("refl");

    // Metal panel through the origin, normal (-1,0,1)/sqrt(2) (faces the +Z
    // camera, tilts the mirror ray to -X). Spanned by U = (1,0,1)/sqrt(2) and
    // Y; every point on it reflects toward -X.
    const double h = 0.70710678;  // 1/sqrt(2)
    const double a = 1.5, b = 1.5;
    ctx.setMaterial("spec_metal");  // before color(): the CLUT captures the name
    ctx.color(gfx::SolidColor::createRGB(0.5, 0.5, 0.5));  // gray: any red is reflected
    ctx.startTriangles();
    const Vector4D nrm(-h, 0.0, h);
    const Vector4D p1(-a * h, -b, -a * h);
    const Vector4D p2(a * h, -b, a * h);
    const Vector4D p3(a * h, b, a * h);
    const Vector4D p4(-a * h, b, -a * h);
    const Vector4D quad[6] = {p1, p2, p3, p1, p3, p4};
    for (const Vector4D &v : quad) {
        ctx.normal(nrm);
        ctx.vertex(v);
    }
    ctx.end();

    // Red panel at x = -4 facing +X: out of frame and edge-on, so it is only
    // reachable by a bounce. "matte" (ambient 0.3, diffuse 0.8) is an ordinary
    // diffuse surface -- it must have a non-zero diffuse to feed the bounce at
    // all ("nolighting" has diffuse 0, so its flat ambient look is camera-
    // visible self-illumination only and it hands the gather nothing).
    ctx.setMaterial("matte");
    ctx.color(gfx::SolidColor::createRGB(1.0, 0.0, 0.0));
    ctx.startTriangles();
    const Vector4D rn(1.0, 0.0, 0.0);
    const Vector4D q1(-4.0, -1.5, -1.5);
    const Vector4D q2(-4.0, -1.5, 1.5);
    const Vector4D q3(-4.0, 1.5, 1.5);
    const Vector4D q4(-4.0, 1.5, -1.5);
    const Vector4D rquad[6] = {q1, q2, q3, q1, q3, q4};
    for (const Vector4D &v : rquad) {
        ctx.normal(rn);
        ctx.vertex(v);
    }
    ctx.end();
    ctx.endSection();

    UmbreonRenderParams prm = frameParams(48);
    prm.giEnabled = true;
    prm.giSamples = 8;
    prm.giDenoise = false;  // keep the raw gather: OIDN would blur the signal
    const std::vector<unsigned char> pix = renderFrame(ctx, prm);

    // center of the frame: on the metal panel
    const std::size_t c = (static_cast<std::size_t>(24) * 48 + 24) * 3;
    const int red = pix[c], blue = pix[c + 2];

    EXPECT_GT(red, 8);  // the metal panel is actually there

    // Measured at this setup: R-B = 119 with the traced lobe, R-B = 2 with the
    // fake reflection*background term (the metal only picks up the gather's weak
    // diffuse bounce off the red panel). 40 sits well between the two regimes.
    EXPECT_GT(red - blue, 40);
}

// Pins per-renderer veil compositing: a semi-transparent section (renderer) is
// laid down as ONE single-layer veil, so several overlapping spheres in it look
// identical to a single sphere -- the overlaps do not double-blend. Without the
// veil (plain front-to-back "over"), N stacked translucent spheres would
// accumulate and look brighter/more opaque than one.
TEST(UmbreonExport, PostBlendsTranslucentSectionWithoutDoubleBlend)
{
    auto renderStackedSpheres = [](int nSpheres) {
        UmbreonDisplayContext ctx;
        initView(ctx, 6.0);

        ctx.startRender();
        ctx.setAlpha(0.5);  // semi-transparent section -> a post-blended group
        ctx.startSection("group");
        ctx.color(gfx::SolidColor::createRGB(0.2, 0.4, 1.0));
        // coincident in screen space (same x,y, stacked slightly in z), so they
        // fully overlap; only the frontmost contributes within the group's pass
        for (int i = 0; i < nSpheres; ++i)
            ctx.sphere(1.5, Vector4D(0.0, 0.0, -0.02 * i));
        ctx.endSection();

        return renderFrame(ctx, frameParams(64));
    };

    std::vector<unsigned char> one = renderStackedSpheres(1);
    std::vector<unsigned char> three = renderStackedSpheres(3);

    // the sphere is visible (lit, semi-transparent over the black background)
    EXPECT_GT(one[kCenterPx + 2], 8);
    // post-blend group: three coincident spheres == one (no double-blend)
    EXPECT_EQ(one, three);
}

// Two semi-transparent sections make the group-alpha blend weights sum to more
// than 1 (0.95 + 0.95), which over-brightens every pass and blows OPAQUE
// geometry out to white.
//
// The blend is out = (1 - sum(a)) * bgPass + sum_i a_i * layerPass_i. The
// background weight is clamped at 0 when sum(a) > 1, but the layer weights are
// not rescaled, so the total stays at sum(a). An opaque section belongs to no
// blend group, so it is present in EVERY layer pass and is multiplied by
// sum(a) = 1.9; anything above ~0.24 linear then clips to pure white.
TEST(UmbreonExport, OpaqueSectionSurvivesTwoTranslucentSections)
{
    // A bright opaque triangle, plus one translucent section per entry of
    // `transAlphas`, placed well away from it (off to the sides), so they never
    // cover the triangle. The alphas must DIFFER to sum above 1: umbreon counts
    // sections sharing an alpha as one veil (see
    // DarkFeatureStaysDarkUnderTwoTranslucentSections).
    auto renderWith = [](const std::vector<double> &transAlphas) {
        UmbreonDisplayContext ctx;
        initView(ctx, 6.0);

        ctx.startRender();

        ctx.setAlpha(1.0);  // opaque -> no blend group
        ctx.startSection("opaque");
        ctx.color(gfx::SolidColor::createRGB(0.8, 0.8, 0.8));
        faceTriangle(ctx, 1.0, 0.0);
        ctx.endSection();

        for (std::size_t i = 0; i < transAlphas.size(); ++i) {
            ctx.setAlpha(transAlphas[i]);
            ctx.startSection(LString::format("trans%d", int(i)));
            ctx.color(gfx::SolidColor::createRGB(0.2, 0.4, 1.0));
            ctx.sphere(0.4, Vector4D((i == 0) ? -2.5 : 2.5, 2.0, 0.0));
            ctx.endSection();
        }

        UmbreonRenderParams prm = frameParams(64);
        // The property under test is the LayerWeights partition of unity, so
        // pin that mode: per-pixel (the default) reproduces the uncovered
        // triangle exactly and would not exercise the negative weight at all.
        prm.perPixelBlend = false;
        return renderFrame(ctx, prm);
    };

    // Sample the middle of the opaque triangle (below the frame centre, since
    // the triangle spans y = -1 .. 1 with its wide edge at the bottom).
    const std::size_t c = (static_cast<std::size_t>(38) * 64 + 32) * 3;

    const std::vector<unsigned char> none = renderWith({});
    // Baseline: lit grey, not saturated.
    ASSERT_GT(none[c], 8);
    ASSERT_LT(none[c], 250);

    // One translucent section: sum(a) = 0.95 <= 1, so the opaque triangle is
    // unaffected.
    const std::vector<unsigned char> one = renderWith({0.95});
    EXPECT_NEAR(one[c], none[c], 2);

    // Two translucent sections at DIFFERENT alphas: sum(a) = 1.85. The opaque
    // triangle must still match the baseline -- it is in no blend group and
    // nothing occludes it.
    const std::vector<unsigned char> two = renderWith({0.95, 0.9});
    EXPECT_NEAR(two[c], none[c], 2)
        << "opaque geometry was scaled by the group-alpha weight sum";
}

namespace {

/// Render a dark feature on an OPAQUE section under two translucent sections,
/// both covering it: a lit grey plane with a black patch over its left half,
/// then two veils (alpha `a1` / `a2`) spanning the frame at different depths.
/// `perPixelBlend` selects umbreon's group-blend mode.
std::vector<unsigned char> renderVeiledDarkFeature(double a1, double a2,
                                                   bool perPixelBlend)
{
    UmbreonDisplayContext ctx;
    initView(ctx, 6.0);

    ctx.startRender();

    // Opaque section: a lit grey plane with a black patch over its left half.
    ctx.setAlpha(1.0);
    ctx.startSection("opaque");
    ctx.color(gfx::SolidColor::createRGB(0.8, 0.8, 0.8));
    faceSquare(ctx, 2.5, 0.0);
    ctx.color(gfx::SolidColor::createRGB(0.0, 0.0, 0.0));
    faceRect(ctx, -2.5, 0.0, 2.5, 0.5);
    ctx.endSection();

    // Two translucent sections, both covering everything.
    ctx.setAlpha(a1);
    ctx.startSection("veil1");
    ctx.color(gfx::SolidColor::createRGB(0.2, 0.3, 0.4));
    faceSquare(ctx, 2.5, 1.0);
    ctx.endSection();

    ctx.setAlpha(a2);
    ctx.startSection("veil2");
    ctx.color(gfx::SolidColor::createRGB(0.3, 0.2, 0.4));
    faceSquare(ctx, 2.5, 1.5);
    ctx.endSection();

    UmbreonRenderParams prm = frameParams(64);
    prm.perPixelBlend = perPixelBlend;
    return renderFrame(ctx, prm);
}

/// The dark feature must read darker than the lit surface beside it, in every
/// channel. Both samples sit under the same veils, so the veil contribution
/// cancels and only the background weight is compared -- a negative one
/// inverts the pair.
void expectDarkStaysDark(const std::vector<unsigned char> &pix)
{
    // Row 32 crosses both halves: column 16 is over the black patch, column 48
    // over the lit grey. The same veils cover both.
    const std::size_t dark = (static_cast<std::size_t>(32) * 64 + 16) * 3;
    const std::size_t lit = (static_cast<std::size_t>(32) * 64 + 48) * 3;
    // Neither sample may be a clipped extreme, or the comparison is vacuous.
    ASSERT_GT(pix[lit], 8);
    ASSERT_LT(pix[lit], 250);
    for (int c = 0; c < 3; ++c) {
        EXPECT_LT(pix[dark + c] + 8, pix[lit + c])
            << "channel " << c
            << ": the dark feature is not darker than the lit surface under the"
               " veils (negative background weight inverted it)";
    }
}

}  // namespace

// Two translucent sections over a dark feature. With the SAME alpha they are one
// veil: counted as two, the weights summed to 1.2 and left the background pass
// at -0.2, which INVERTED what the veils cover (black edge lines read as
// white). DISTINCT alphas can still sum above 1 (0.6 + 0.5), which no global
// weights survive; the per-pixel group blend computes prod(1 - a_i) instead.
TEST(UmbreonExport, DarkFeatureStaysDarkUnderTwoTranslucentSections)
{
    {
        SCOPED_TRACE("same alpha");
        expectDarkStaysDark(renderVeiledDarkFeature(0.6, 0.6, false));
    }
    {
        SCOPED_TRACE("distinct alphas, per-pixel blend");
        expectDarkStaysDark(renderVeiledDarkFeature(0.6, 0.5, true));
    }
}

// The asynchronous render path (startAsyncRender -> finishAsyncRender) gives the
// frame of render(), byte for byte: umbreon's pixels are deterministic, so a
// difference means the async split dropped or reordered something. The progress
// it reports on the way stays within [0, 1] (the values themselves have no
// synchronization point before the join).
TEST(UmbreonExport, AsyncRenderMatchesSyncRender)
{
    // one of each primitive: a triangle, a sphere and a cylinder
    auto buildScene = [](UmbreonDisplayContext &ctx) {
        initView(ctx, 6.0);
        ctx.startRender();
        ctx.startSection("test");
        ctx.color(gfx::SolidColor::createRGB(1.0, 0.2, 0.2));
        faceTriangle(ctx, 1.5, 0.0);
        ctx.color(gfx::SolidColor::createRGB(0.2, 0.6, 1.0));
        ctx.sphere(0.8, Vector4D(-1.0, 1.0, 0.5));
        ctx.color(gfx::SolidColor::createRGB(0.2, 1.0, 0.2));
        ctx.cylinder(0.3, Vector4D(1.0, 1.0, 0.0), Vector4D(1.8, -1.0, 0.0));
        ctx.endSection();
    };
    UmbreonRenderParams prm = frameParams(96);
    prm.supersample = 2;  // a bit heavier so progress is observable

    UmbreonDisplayContext ctxSync;
    buildScene(ctxSync);
    const std::vector<unsigned char> syncPix = renderFrame(ctxSync, prm);
    EXPECT_LT(countInk(syncPix, 9), 96u * 96u - 450u);  // not just the background

    UmbreonDisplayContext ctxAsync;
    buildScene(ctxAsync);
    ctxAsync.startAsyncRender(prm);
    // The cap is a safety net: a finite render always finishes first.
    bool inRange = true;
    for (long i = 0; i < 50000000L && !ctxAsync.isDone(); ++i) {
        const double p = ctxAsync.getProgress();
        if (p < 0.0 || p > 1.0) inRange = false;
    }
    ASSERT_TRUE(ctxAsync.isDone()) << "async render did not finish within the poll cap";
    EXPECT_TRUE(inRange) << "progress went outside [0, 1]";

    int aw = 0, ah = 0, ancomp = 0;
    std::vector<unsigned char> asyncPix;
    bool cancelled = true;
    ctxAsync.finishAsyncRender(aw, ah, ancomp, asyncPix, cancelled);
    EXPECT_FALSE(cancelled);
    EXPECT_EQ(aw, 96);
    EXPECT_EQ(ah, 96);
    EXPECT_EQ(ancomp, 3);
    EXPECT_EQ(asyncPix, syncPix);
}

// Pins the cancellation contract: cancelRender() requests a cooperative stop and
// finishAsyncRender() must report it. Cancellation is checked at row/pass
// boundaries, so a fast render MAY complete before the first check -- the test
// accepts either outcome, but pins the invariant that a CANCELLED result yields
// no pixels (empty buffer, zero dimensions).
TEST(UmbreonExport, AsyncRenderCanBeCancelled)
{
    UmbreonDisplayContext ctx;
    initView(ctx, 6.0);

    ctx.startRender();
    ctx.startSection("c");
    ctx.color(gfx::SolidColor::createRGB(0.8, 0.8, 0.8));
    ctx.sphere(1.6, Vector4D(0.0, 0.0, 0.0));
    ctx.endSection();

    UmbreonRenderParams prm = frameParams(256);
    prm.supersample = 3;  // heavy enough that an immediate cancel usually lands

    ctx.startAsyncRender(prm);
    ctx.cancelRender();

    int ow = 99, oh = 99, ncomp = 99;
    std::vector<unsigned char> pix(123, 7);  // pre-filled to verify it is cleared
    bool cancelled = false;
    ctx.finishAsyncRender(ow, oh, ncomp, pix, cancelled);

    if (cancelled) {
        EXPECT_TRUE(pix.empty());
        EXPECT_EQ(ow, 0);
        EXPECT_EQ(oh, 0);
        EXPECT_EQ(ncomp, 0);
    } else {
        // Finished before the first cancel check: a normal complete frame.
        ASSERT_EQ(pix.size(), static_cast<std::size_t>(256 * 256 * 3));
    }
}

namespace {

const int kEdgeModeDim = 96;
const double kEdgeLineScale = 6.0 / kEdgeModeDim;  // view height 6 A

/// The view of the edge line scenes: a blue background and black edge lines of
/// the given type, 2 px wide.
void initEdgeView(UmbreonDisplayContext &ctx, int edgeLineType)
{
    initView(ctx, 6.0);
    ctx.setLineScale(kEdgeLineScale);
    ctx.setBgColor(gfx::SolidColor::createRGB(0.0, 0.0, 1.0));
    ctx.enableEdgeLines(true);
    ctx.setEdgeLineType(edgeLineType);
    ctx.setEdgeLineWidth(2.0 * kEdgeLineScale);
    ctx.setEdgeLineColor(gfx::SolidColor::createRGB(0.0, 0.0, 0.0));
}

// Report how much ink a kEdgeModeDim square frame carries: the total count of
// BLACK pixels, and the number of separate ink runs on the center row. The
// scenes below are white with the "nolighting" material (flat, full
// brightness) on a blue background, so black is the only color that is dark in
// every channel and the shading never approaches the ink threshold.
void countEdgeInk(const std::vector<unsigned char> &pix, std::size_t &outInk,
                  int &outRuns)
{
    outInk = countInk(pix);

    outRuns = 0;
    bool prev = false;
    for (int x = 0; x < kEdgeModeDim; ++x) {
        const std::size_t i =
            (static_cast<std::size_t>(kEdgeModeDim / 2) * kEdgeModeDim + x) * 3;
        const bool ink = pix[i] < 60 && pix[i + 1] < 60 && pix[i + 2] < 60;
        if (ink && !prev) ++outRuns;
        prev = ink;
    }
}

// Render TWO overlapping spheres of ONE section at different depths with the
// given CueMol edge line type, and report how much ink the frame carries (see
// countEdgeInk).
//
// Screen layout at the center row (view height 6 A over 96 px):
//   back sphere  x in [-2.4, 0.6] at eye z 0
//   front sphere x in [-0.6, 2.4] at eye z 2.5 (toward the camera)
// so the front sphere's left contour at x = -0.6 lies ON the back sphere -- a
// same-section self-occlusion boundary, which is exactly what the silhouette
// mode switches off.
void renderTwoSphereEdges(int edgeLineType, std::size_t &outInk, int &outRuns)
{
    UmbreonDisplayContext ctx;
    initEdgeView(ctx, edgeLineType);

    ctx.startRender();
    ctx.startSection("twosph");

    ctx.setMaterial("nolighting");
    ctx.color(gfx::SolidColor::createRGB(1.0, 1.0, 1.0));
    ctx.sphere(1.5, Vector4D(-0.9, 0.0, 0.0));
    ctx.sphere(1.5, Vector4D(0.9, 0.0, 2.5));

    ctx.endSection();

    UmbreonRenderParams prm = frameParams(kEdgeModeDim);
    prm.supersample = 2;
    const std::vector<unsigned char> pix = renderFrame(ctx, prm);

    countEdgeInk(pix, outInk, outRuns);
}

}  // namespace

// Pins the edge line TYPE -> umbreon silhouette MODE switch: ELT_SILHOUETTE
// maps to SilhouetteMode::Outline (outer contour of the section union only) and
// ELT_EDGES to SilhouetteMode::Full (every self-occlusion boundary inks too).
//
// This is CueMol's own distinction between the two modes: the GL view draws the
// inverted-hull edge fragments at the far plane in silhouette mode
// (gl_FragDepth = 0.9999), so an interior contour is hidden behind the surface
// it lies on, while edges mode writes the hull's true depth and inks it.
//
// The same two-sphere scene is rendered under both types, so the surface
// shading is identical and the whole difference is the interior line: the
// center row crosses three ink bands in edges mode (left outer contour, the
// front sphere's occluding contour, right outer contour) and only the two
// outer ones in silhouette mode.
TEST(UmbreonExport, SilhouetteModeInksOnlyTheOuterContour)
{
    std::size_t inkSil = 0, inkEdges = 0;
    int runsSil = 0, runsEdges = 0;

    renderTwoSphereEdges(gfx::DisplayContext::ELT_SILHOUETTE, inkSil, runsSil);
    renderTwoSphereEdges(gfx::DisplayContext::ELT_EDGES, inkEdges, runsEdges);

    // The outer contour survives in both modes.
    EXPECT_GT(inkSil, 40u);

    // Only edges mode inks the interior self-occlusion contour.
    EXPECT_EQ(runsSil, 2);
    EXPECT_EQ(runsEdges, 3);
    EXPECT_GT(inkEdges, inkSil + 30);
}

namespace {

/// Two INTERSECTING spheres in two sections, both in the silhouette edge mode.
/// They have radius 1.5 A at eye z 0, centred at x = -0.9 and +0.9, so on the
/// center row the visible surface swaps from the left to the right one at x = 0,
/// where their depths are EQUAL: surface contact, not occlusion. Besides that
/// line the row crosses only the two outer contours at x = -+2.4.
///
/// Each section is given an edge group NAME through setEdgeGroup (the renderer's egroup
/// property, as Scene::displayRendImpl does; empty = group by the edge
/// settings). `widthMulB` and `colorB` change the right section's edge
/// SETTINGS (its width / its color), which the default keying separates on;
/// the color also makes its ink invisible to countEdgeInk, so the width is
/// what the contact-run counts vary.
/// Returns the center-row ink count/runs and the frame.
void renderTwoSectionGroups(const char *egA, const char *egB, double widthMulB,
                            bool colorB, std::size_t &outInk, int &outRuns,
                            std::vector<unsigned char> &outPix,
                            bool contactEdges = true)
{
    UmbreonDisplayContext ctx;
    initEdgeView(ctx, gfx::DisplayContext::ELT_SILHOUETTE);

    ctx.startRender();

    ctx.setEdgeLineColor(gfx::SolidColor::createRGB(0.0, 0.0, 0.0));
    ctx.setEdgeGroup(egA);
    ctx.startSection("left");
    ctx.setMaterial("nolighting");
    ctx.color(gfx::SolidColor::createRGB(1.0, 1.0, 1.0));
    ctx.sphere(1.5, Vector4D(-0.9, 0.0, 0.0));
    ctx.endSection();

    ctx.setEdgeLineColor(colorB ? gfx::SolidColor::createRGB(1.0, 0.0, 0.0)
                                : gfx::SolidColor::createRGB(0.0, 0.0, 0.0));
    ctx.setEdgeLineWidth(widthMulB * 2.0 * kEdgeLineScale);
    ctx.setEdgeGroup(egB);
    ctx.startSection("right");
    ctx.setMaterial("nolighting");
    ctx.color(gfx::SolidColor::createRGB(1.0, 1.0, 1.0));
    ctx.sphere(1.5, Vector4D(0.9, 0.0, 0.0));
    ctx.endSection();

    UmbreonRenderParams prm = frameParams(kEdgeModeDim);
    prm.supersample = 2;
    prm.contactEdges = contactEdges;
    outPix = renderFrame(ctx, prm);

    countEdgeInk(outPix, outInk, outRuns);
}

}  // namespace

// Pins the EDGE GROUPS (Renderer egroup -> DisplayContext::setEdgeGroup ->
// Scene::edgeGroupOfGroup): renderers of one edge group are ONE section for
// umbreon's edge pass, so the depth-continuous contact contour between them
// never inks, while renderers of different groups get it (contactEdges is on
// by default).
//
// By DEFAULT the grouping is by the edge SETTINGS themselves -- the only
// grouping consistent with "one group, one style": renderers drawing the same
// lines are one section wherever they sit, renderers drawing different lines
// are separate. A non-empty egroup name overrides that either way.
TEST(UmbreonExport, EdgeGroupsDecideWhereContactContoursInk)
{
    std::size_t ink = 0;
    int runs = 0;
    std::vector<unsigned char> pix;

    // Same settings, no names: one edge group -> no contact line (2 runs).
    renderTwoSectionGroups("", "", 1.0, false, ink, runs, pix);
    EXPECT_EQ(runs, 2);

    // Different settings (the right sphere's edge is twice as wide): two
    // groups -> the contact line inks (3 runs).
    renderTwoSectionGroups("", "", 2.0, false, ink, runs, pix);
    EXPECT_EQ(runs, 3);

    // Different settings but the same egroup name: one group again.
    renderTwoSectionGroups("grp", "grp", 2.0, false, ink, runs, pix);
    EXPECT_EQ(runs, 2);

    // Same settings, different names: two groups.
    renderTwoSectionGroups("a", "b", 1.0, false, ink, runs, pix);
    EXPECT_EQ(runs, 3);

    // The contactEdges knob turned off: the line between the groups goes, the
    // outer contour of the union stays.
    std::size_t inkOff = 0;
    renderTwoSectionGroups("a", "b", 1.0, false, inkOff, runs, pix, false);
    EXPECT_EQ(runs, 2);
    EXPECT_GT(inkOff, 40u);
    EXPECT_GT(ink, inkOff + 30);
}

// One edge group has ONE edge style: the first member renderer with edge
// lines defines it and a later member's own settings are ignored. The right
// sphere asks for a red edge color: by default that is a different setting,
// so it is its own group and its outer contour is red; forced into the (black)
// left sphere's group by name, it is black.
TEST(UmbreonExport, EdgeGroupUsesTheFirstMembersEdgeStyle)
{
    std::size_t ink = 0;
    int runs = 0;
    std::vector<unsigned char> pixOwn, pixShared;

    renderTwoSectionGroups("", "", 1.0, true, ink, runs, pixOwn);
    EXPECT_GT(countRedInk(pixOwn), 20u);

    renderTwoSectionGroups("grp", "grp", 1.0, true, ink, runs, pixShared);
    EXPECT_EQ(countRedInk(pixShared), 0u);
    EXPECT_EQ(runs, 2);
}

namespace {

const int kHatchDim = 64;

/// Render one sphere with the NPR tone-hatching pass. `edgeLines` gives the
/// section renderer-side edge lines (red, so its ink is distinguishable from
/// the black default contour); `paperHex` empty keeps the style's own paper.
/// `tweak` may adjust the render params before the render (hatch overrides).
void renderHatchedSphere(
    bool edgeLines, bool defaultEdges, const char *style, float paperR,
    float paperG, float paperB, bool paperSet,
    std::vector<unsigned char> &outPix,
    const std::function<void(UmbreonRenderParams &)> &tweak = {})
{
    const double kViewH = 6.0;

    UmbreonDisplayContext ctx;
    initView(ctx, kViewH);
    ctx.setLineScale(kViewH / kHatchDim);
    // A blue scene background, so a paper-colored background is unmistakably
    // the hatch pass' doing and not the scene's.
    ctx.setBgColor(gfx::SolidColor::createRGB(0.0, 0.0, 1.0));

    ctx.enableEdgeLines(edgeLines);
    if (edgeLines) {
        ctx.setEdgeLineType(gfx::DisplayContext::ELT_SILHOUETTE);
        ctx.setEdgeLineWidth(2.0 * kViewH / kHatchDim);
        ctx.setEdgeLineColor(gfx::SolidColor::createRGB(1.0, 0.0, 0.0));
    }

    ctx.startRender();
    ctx.startSection("mol");
    ctx.color(gfx::SolidColor::createRGB(0.2, 0.8, 0.2));
    ctx.sphere(1.8, Vector4D(0.0, 0.0, 0.0));
    ctx.endSection();

    UmbreonRenderParams prm = frameParams(kHatchDim);
    prm.supersample = 2;
    prm.hatchEnable = true;
    prm.hatchStyle = style;
    prm.hatchDefaultEdges = defaultEdges;
    prm.hatchPaperColorSet = paperSet;
    prm.hatchPaperColor[0] = paperR;
    prm.hatchPaperColor[1] = paperG;
    prm.hatchPaperColor[2] = paperB;
    if (tweak) tweak(prm);
    outPix = renderFrame(ctx, prm);
}

/// Pixel at (x, y) of an RGB frame.
void pixelAt(const std::vector<unsigned char> &pix, int x, int y, int rgb[3])
{
    const std::size_t i = (static_cast<std::size_t>(y) * kHatchDim + x) * 3;
    for (int k = 0; k < 3; ++k) rgb[k] = pix[i + k];
}

}  // namespace

// The NPR pass repaints the picture as an ink drawing: the surface is no
// longer the shaded object color but the paper base with ink marks on it, and
// the paper reaches the BACKGROUND too. umbreon paints its paper over surface
// pixels only ("the paper color only fills the object interior"), which left a
// custom paper color looking inert against the scene background -- the display
// context therefore points the background (and the fog fading into it) at the
// resolved paper.
TEST(UmbreonExport, HatchInkModePaintsThePaperOverTheBackgroundToo)
{
    std::vector<unsigned char> pix;
    // A saturated magenta paper: no shading path could produce it by accident.
    renderHatchedSphere(false, true, "ink-cross", 1.0f, 0.0f, 1.0f, true, pix);

    int corner[3];
    pixelAt(pix, 1, 1, corner);
    EXPECT_GT(corner[0], 200);
    EXPECT_LT(corner[1], 60);
    EXPECT_GT(corner[2], 200);

    // The sphere's interior is drawn on that paper rather than left green:
    // paper between the marks, ink on them, so no pixel keeps the object hue.
    std::size_t nGreen = 0;
    for (std::size_t i = 0; i + 2 < pix.size(); i += 3) {
        if (pix[i + 1] > pix[i] + 20 && pix[i + 1] > pix[i + 2] + 20) ++nGreen;
    }
    EXPECT_EQ(nGreen, 0u);
}

// Contour edges under NPR: the manual pairs the tone pass with contour lines,
// so a section whose renderer asks for none still gets a default contour in
// the ink color. A section that DOES configure edge lines keeps its own style
// -- the default must not overwrite the renderer's color or width.
TEST(UmbreonExport, HatchDefaultEdgesRespectTheRendererEdgeStyle)
{
    // Only the renderer's own edge color is red: the default contour is black
    // and the paper white.

    // No renderer-side edges: the default contour supplies the outline.
    std::vector<unsigned char> pixDefault;
    renderHatchedSphere(false, true, "ink-cross", 1.0f, 1.0f, 1.0f, true,
                        pixDefault);
    EXPECT_GT(countInk(pixDefault), 40u);
    EXPECT_EQ(countRedInk(pixDefault), 0u);

    // Renderer-side red edges: its color survives the default-contour pass.
    std::vector<unsigned char> pixRenderer;
    renderHatchedSphere(true, true, "ink-cross", 1.0f, 1.0f, 1.0f, true,
                        pixRenderer);
    EXPECT_GT(countRedInk(pixRenderer), 40u);

    // Turning the default off leaves an unconfigured section without a
    // contour, so the outline ink disappears (the hatch marks stay).
    std::vector<unsigned char> pixOff;
    renderHatchedSphere(false, false, "ink-cross", 1.0f, 1.0f, 1.0f, true,
                        pixOff);
    EXPECT_LT(countInk(pixOff), countInk(pixDefault));
}

// An unknown style name must not silently fall back to umbreon's built-in
// defaults (a different picture from any style the UI offers): the context
// warns and renders richardson, so the frame matches an explicit richardson.
TEST(UmbreonExport, UnknownHatchStyleFallsBackToRichardson)
{
    std::vector<unsigned char> pixBogus, pixRichardson;
    renderHatchedSphere(false, true, "no-such-style", 0.0f, 0.0f, 0.0f, false,
                        pixBogus);
    renderHatchedSphere(false, true, "richardson", 0.0f, 0.0f, 0.0f, false,
                        pixRichardson);
    EXPECT_EQ(pixBogus, pixRichardson);
}

// The two ink sliders. The width reaches the dot screens too: umbreon scales a
// Dot layer's dotScale where it scales a Line layer's width.
TEST(UmbreonExport, HatchWidthAndToneScaleTheInk)
{
    auto level = [](const char *style, double width, double tone) {
        std::vector<unsigned char> pix;
        renderHatchedSphere(false, false, style, 1.0f, 1.0f, 1.0f, true, pix,
                            [=](UmbreonRenderParams &p) {
                                p.hatchWidthScale = width;
                                p.hatchToneStrength = tone;
                            });
        return meanLevel(pix);
    };
    EXPECT_GT(level("screentone-60", 1.0, 1.0), level("screentone-60", 2.0, 1.0));
    EXPECT_GT(level("ink-cross", 1.0, 0.5), level("ink-cross", 1.0, 1.0));
    EXPECT_GT(level("ink-cross", 1.0, 1.0), level("ink-cross", 1.0, 2.0));
}

// A hand-edited layer spec replaces the style's layers; a malformed one is
// reported into the render log and ignored, so the render still runs with
// the style itself.
TEST(UmbreonExport, HatchLayersSpecOverridesTheStyleLayers)
{
    std::vector<unsigned char> pixPlain, pixSpec, pixBad;
    renderHatchedSphere(false, false, "ink-cross", 1.0f, 1.0f, 1.0f, true,
                        pixPlain);
    renderHatchedSphere(false, false, "ink-cross", 1.0f, 1.0f, 1.0f, true,
                        pixSpec, [](UmbreonRenderParams &p) {
                            p.hatchLayersSpec =
                                "layer: kind=line,angle=0,spacing=8,subdiv=0,"
                                "width=3,tonehi=1,tonelo=0.9,fade=0";
                        });
    EXPECT_NE(pixPlain, pixSpec);

    UmbreonDisplayContext::drainLog();
    renderHatchedSphere(false, false, "ink-cross", 1.0f, 1.0f, 1.0f, true,
                        pixBad, [](UmbreonRenderParams &p) {
                            p.hatchLayersSpec = "layer: bogus=1";
                        });
    EXPECT_EQ(pixPlain, pixBad);
    const LString log = UmbreonDisplayContext::drainLog();
    EXPECT_NE(log.indexOf("hatch layers spec ignored"), -1) << log.c_str();
}

// The style template a host loads (hatchStyleSpec) sent back unedited
// reproduces the style's own picture, for the layers and for the tone / ink
// model alike.
TEST(UmbreonExport, HatchStyleSpecRoundTripsToTheSamePixels)
{
    const LString spec = UmbreonDisplayContext::hatchStyleSpec("richardson");
    ASSERT_FALSE(spec.isEmpty());
    int nLayers = 0;
    const std::string text = spec.c_str();
    for (std::size_t pos = text.find("layer:"); pos != std::string::npos;
         pos = text.find("layer:", pos + 1))
        ++nLayers;
    EXPECT_EQ(nLayers, 3);
    EXPECT_NE(spec.indexOf("tone:"), -1);
    EXPECT_NE(spec.indexOf("ink:"), -1);
    EXPECT_TRUE(UmbreonDisplayContext::hatchStyleSpec("no-such-style").isEmpty());

    // The paper is pinned explicitly on both sides: the spec carries colors
    // as #rrggbb, and richardson's warm paper is not exactly representable.
    std::vector<unsigned char> pixPlain, pixLayers, pixTone;
    renderHatchedSphere(false, true, "richardson", 0.94f, 0.92f, 0.86f, true,
                        pixPlain);
    renderHatchedSphere(false, true, "richardson", 0.94f, 0.92f, 0.86f, true,
                        pixLayers, [&](UmbreonRenderParams &p) {
                            p.hatchLayersSpec = spec;
                        });
    EXPECT_EQ(pixPlain, pixLayers);
    renderHatchedSphere(false, true, "richardson", 0.94f, 0.92f, 0.86f, true,
                        pixTone, [&](UmbreonRenderParams &p) {
                            p.hatchToneSpec = spec;
                        });
    EXPECT_EQ(pixPlain, pixTone);
}

namespace {

/// One ELT_SILHOUETTE section with a NEAR sphere (eye z 0 = view-z 100,
/// unfogged) whose left contour lies on a FAR sphere (eye z -4; its surface
/// under that contour sits at view-z ~102.5). Slab 40 puts the fog at
/// 100..120, so the far sphere is at f ~0.87 and its own rim still counts as
/// ink. outlineFarDepth maps the fog range: 0.1 -> d = 102, the far surface
/// lies beyond it and the near sphere's contour inks (3 center-row runs);
/// 0.95 -> d = 119, within, the contour stays a suppressed self-occlusion (2
/// runs: the two outer rims).
void renderOutlineFarDepth(double depth, std::size_t &outInk, int &outRuns)
{
    UmbreonDisplayContext ctx;
    initEdgeView(ctx, gfx::DisplayContext::ELT_SILHOUETTE);
    ctx.setSlabDepth(40.0);  // fog 100..120, far clip at 120

    ctx.startRender();
    ctx.startSection("fogsph");
    ctx.setMaterial("nolighting");
    ctx.color(gfx::SolidColor::createRGB(1.0, 1.0, 1.0));
    ctx.sphere(1.5, Vector4D(-0.9, 0.0, -4.0));  // far, into the fog
    ctx.sphere(1.5, Vector4D(0.9, 0.0, 0.0));    // near, unfogged
    ctx.endSection();

    UmbreonRenderParams prm = frameParams(kEdgeModeDim);
    prm.supersample = 2;
    prm.outlineFarDepth = depth;
    const std::vector<unsigned char> pix = renderFrame(ctx, prm);

    countEdgeInk(pix, outInk, outRuns);
}

/// A translucent BLUE front (section alpha 0.5, eye z 0 = view-z 100) over an
/// opaque RED back at eye z `zBack`, black background, slab 2: fog 100..101
/// and the far clip plane at 102 (view center + slab, as in the GL view).
std::vector<unsigned char> renderTranslucentOverBack(double zBack)
{
    UmbreonDisplayContext ctx;
    initView(ctx, 6.0);
    ctx.setSlabDepth(2.0);
    ctx.setBgColor(gfx::SolidColor::createRGB(0.0, 0.0, 0.0));

    ctx.startRender();

    ctx.startSection("back");
    ctx.setMaterial("nolighting");
    ctx.color(gfx::SolidColor::createRGB(1.0, 0.0, 0.0));
    faceTriangle(ctx, 2.0, zBack);
    ctx.endSection();

    ctx.setAlpha(0.5);
    ctx.startSection("front");
    ctx.setMaterial("nolighting");
    ctx.color(gfx::SolidColor::createRGB(0.0, 0.0, 1.0));
    faceTriangle(ctx, 2.0, 0.0);
    ctx.endSection();

    return renderFrame(ctx, frameParams(64));
}

}  // namespace

// The outline far depth: in the silhouette edge mode a nearer object's contour
// over a surface of its own group is normally suppressed (only the group's
// outer contour draws), but once that surface lies deeper in the fog than
// outlineFarDepth the contour draws as in the edges mode.
TEST(UmbreonExport, OutlineFarDepthInksContoursOverFoggedSurfaces)
{
    std::size_t inkBeyond = 0, inkWithin = 0, inkOff = 0;
    int runsBeyond = 0, runsWithin = 0, runsOff = 0;

    renderOutlineFarDepth(0.1, inkBeyond, runsBeyond);   // d = 102 < 102.5
    renderOutlineFarDepth(0.95, inkWithin, runsWithin);  // d = 119
    renderOutlineFarDepth(1.0, inkOff, runsOff);         // d = fog end

    EXPECT_EQ(runsBeyond, 3);
    EXPECT_EQ(runsWithin, 2);
    EXPECT_EQ(runsOff, 2);
    EXPECT_GT(inkBeyond, inkWithin + 30);
}

// The far clip plane at the GL view's far plane (view center + slab depth):
// geometry beyond it is not rendered at all. Visible only through a
// translucent surface in front of it -- the fog is applied at the first hit's
// depth, so an opaque back beyond the plane used to blend through an unfogged
// translucent front.
TEST(UmbreonExport, FarClipRemovesGeometryBeyondTheSlab)
{
    // Back at eye z -3 = view-z 103, beyond the far plane (102): clipped away.
    const std::vector<unsigned char> beyond = renderTranslucentOverBack(-3.0);
    EXPECT_LT(beyond[kCenterPx], 30);  // no red blends through
    EXPECT_GT(beyond[kCenterPx + 2], 30);  // the translucent front still shows

    // Control: back at eye z -0.2 = view-z 100.2, inside the fog range.
    const std::vector<unsigned char> inside = renderTranslucentOverBack(-0.2);
    EXPECT_GT(inside[kCenterPx], 30);  // red blends through
}

namespace {

/// A roof-shaped sheet in one ELT_EDGES section: two faces meeting along the
/// y axis at x = 0 (the ridge, nearest the camera), each receding by 25 deg,
/// so the shading normals fold by 50 deg across the ridge. The center row
/// crosses the sheet's two outer silhouettes (x = -+2) and, when the crease
/// limit lies below 50 deg, the ridge crease as a third run.
void renderFoldedSheet(double creaseLimit, std::size_t &outInk, int &outRuns)
{
    const double t = std::tan(25.0 * M_PI / 180.0);
    const double nl = std::sqrt(1.0 + t * t);

    UmbreonDisplayContext ctx;
    initEdgeView(ctx, gfx::DisplayContext::ELT_EDGES);
    ctx.setCreaseLimit(creaseLimit);

    ctx.startRender();
    ctx.startSection("roof");
    ctx.setMaterial("nolighting");
    ctx.color(gfx::SolidColor::createRGB(1.0, 1.0, 1.0));
    ctx.startTriangles();
    // left face z = x * t (x < 0): normal (-t, 0, 1) / |.|
    const Vector4D nL(-t / nl, 0.0, 1.0 / nl);
    ctx.normal(nL); ctx.vertex(Vector4D(-2.0, -2.0, -2.0 * t));
    ctx.normal(nL); ctx.vertex(Vector4D(0.0, -2.0, 0.0));
    ctx.normal(nL); ctx.vertex(Vector4D(0.0, 2.0, 0.0));
    ctx.normal(nL); ctx.vertex(Vector4D(-2.0, -2.0, -2.0 * t));
    ctx.normal(nL); ctx.vertex(Vector4D(0.0, 2.0, 0.0));
    ctx.normal(nL); ctx.vertex(Vector4D(-2.0, 2.0, -2.0 * t));
    // right face z = -x * t (x > 0): normal (t, 0, 1) / |.|
    const Vector4D nR(t / nl, 0.0, 1.0 / nl);
    ctx.normal(nR); ctx.vertex(Vector4D(0.0, -2.0, 0.0));
    ctx.normal(nR); ctx.vertex(Vector4D(2.0, -2.0, -2.0 * t));
    ctx.normal(nR); ctx.vertex(Vector4D(2.0, 2.0, -2.0 * t));
    ctx.normal(nR); ctx.vertex(Vector4D(0.0, -2.0, 0.0));
    ctx.normal(nR); ctx.vertex(Vector4D(2.0, 2.0, -2.0 * t));
    ctx.normal(nR); ctx.vertex(Vector4D(0.0, 2.0, 0.0));
    ctx.end();
    ctx.endSection();

    UmbreonRenderParams prm = frameParams(kEdgeModeDim);
    prm.supersample = 2;
    const std::vector<unsigned char> pix = renderFrame(ctx, prm);

    countEdgeInk(pix, outInk, outRuns);
}

}  // namespace

// The crease limit is the fold angle in degrees: a 50 deg ridge inks under a
// 30 deg limit and not under a 70 deg one (the limit used to be an on/off
// gate only, umbreon's own 30 deg threshold applying whatever it said).
TEST(UmbreonExport, CreaseLimitIsTheFoldAngle)
{
    std::size_t ink30 = 0, ink70 = 0, inkOff = 0;
    int runs30 = 0, runs70 = 0, runsOff = 0;

    renderFoldedSheet(30.0, ink30, runs30);
    renderFoldedSheet(70.0, ink70, runs70);
    renderFoldedSheet(-1.0, inkOff, runsOff);

    EXPECT_EQ(runs30, 3);   // two outer silhouettes + the ridge crease
    EXPECT_EQ(runs70, 2);   // the 50 deg fold is below the limit
    EXPECT_EQ(runsOff, 2);  // no crease lines at all
    EXPECT_GT(ink30, ink70 + 30);
}

namespace {

/// The pHYs pixels-per-unit (x, y, unit) of a PNG file, or false without one.
bool readPngPhys(const std::string &path, uint32_t &x, uint32_t &y, int &unit)
{
    std::ifstream in(path, std::ios::binary);
    std::vector<unsigned char> b((std::istreambuf_iterator<char>(in)),
                                 std::istreambuf_iterator<char>());
    auto be32 = [&b](std::size_t i) {
        return (uint32_t(b[i]) << 24) | (uint32_t(b[i + 1]) << 16) |
               (uint32_t(b[i + 2]) << 8) | uint32_t(b[i + 3]);
    };
    // chunks follow the 8-byte signature: length, type, data, CRC
    for (std::size_t i = 8; i + 8 <= b.size();) {
        const uint32_t len = be32(i);
        const std::string type(b.begin() + i + 4, b.begin() + i + 8);
        if (type == "pHYs" && len == 9 && i + 17 <= b.size()) {
            x = be32(i + 8);
            y = be32(i + 12);
            unit = b[i + 16];
            return true;
        }
        if (type == "IDAT") return false;  // pHYs must precede the image data
        i += 12 + len;
    }
    return false;
}

}  // namespace

// The render settings' dpi reaches the saved PNG as its resolution, as the
// File > Export PNG path writes it (39.37 * dpi pixels per meter).
TEST(UmbreonExport, WritesRenderSettingsDpiAsPngResolution)
{
    qlib::LScrSp<render::RenderSettings> rs(MB_NEW render::RenderSettings());
    ASSERT_TRUE(rs->setPropStr("unit", "px"));
    ASSERT_TRUE(rs->setPropReal("dpi", 300.0));
    ASSERT_TRUE(rs->setPropReal("width", 16.0));
    ASSERT_TRUE(rs->setPropReal("height", 16.0));

    qsys::ScenePtr pScene = qsys::SceneManager::getInstance()->createScene();
    const std::string path =
        (std::filesystem::temp_directory_path() / "umbreon_dpi_test.png").string();
    std::remove(path.c_str());

    render::UmbreonSceneExporter ex;
    ex.applyRenderSettings(rs, "umbreon");
    ex.attach(pScene);
    ex.setCamera(qsys::CameraPtr(MB_NEW qsys::Camera()));
    ex.setPath(path.c_str());
    ex.write();
    ex.detach();

    const qlib::uid_t uid = pScene->getUID();
    pScene = qsys::ScenePtr();
    qsys::SceneManager::getInstance()->destroyScene(uid);

    uint32_t x = 0, y = 0;
    int unit = -1;
    ASSERT_TRUE(readPngPhys(path, x, y, unit));
    EXPECT_EQ(x, 11811u);  // 300 dpi
    EXPECT_EQ(y, 11811u);
    EXPECT_EQ(unit, 1);    // PNG_RESOLUTION_METER
    std::remove(path.c_str());
}

