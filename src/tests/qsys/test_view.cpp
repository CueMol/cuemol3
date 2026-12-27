#include <gtest/gtest.h>
#include <common.h>
#include "qsys/TTYView.hpp"
#include "qsys/Camera.hpp"
#include "qsys/InDevEvent.hpp"
#include "qsys/MomentumScroll.hpp"
#include "qsys/ScrEventManager.hpp"
#include "qsys/ViewEvent.hpp"

#include "MockTimerImpl.hpp"

#include <qlib/EventManager.hpp>
#include <qlib/LTimeValue.hpp>

#include <chrono>
#include <cmath>
#include <vector>

using qlib::LString;
using qlib::LQuat;
using qlib::Vector4D;

// --- Zoom clamping ---

// A zoom (the width of the view in angstrom) must stay positive: zero and
// negative values become the smallest zoom.
TEST(ViewTest, ZoomClampedToEpsilonWhenTooSmall)
{
    qsys::TTYView v;
    v.setZoom(0.0);
    EXPECT_DOUBLE_EQ(v.getZoom(), F_EPS4);
    v.setZoom(50.0);
    v.setZoom(-10.0);
    EXPECT_DOUBLE_EQ(v.getZoom(), F_EPS4);
}

// --- ViewDist (camera distance) clamping ---

TEST(ViewTest, ViewDistClampedToItsRange)
{
    qsys::TTYView v;
    v.setViewDist(0.0);
    EXPECT_DOUBLE_EQ(v.getViewDist(), 0.1);
    v.setViewDist(99999.0);
    EXPECT_DOUBLE_EQ(v.getViewDist(), 10000.0);
}

// --- SlabDepth clamping ---

TEST(ViewTest, SlabDepthClampedToMinimum)
{
    qsys::TTYView v;
    v.setSlabDepth(0.0);
    EXPECT_DOUBLE_EQ(v.getSlabDepth(), 0.1);
}

// The slab is not limited by the view distance (the projection stops the
// front plane at the camera instead), and writing it leaves the distance alone.
TEST(ViewTest, SlabDepthIsNotLimitedByViewDist)
{
    qsys::TTYView v;
    const double dist = v.getViewDist();
    v.setSlabDepth(dist * 5.0);
    EXPECT_DOUBLE_EQ(v.getSlabDepth(), dist * 5.0);
    EXPECT_DOUBLE_EQ(v.getViewDist(), dist);
}

// --- Quaternion normalization in setRotQuat ---

TEST(ViewTest, RotQuatNormalizedOnSet)
{
    qsys::TTYView v;
    // Set an unnormalized quaternion (length 2)
    LQuat q(2.0, 0.0, 0.0, 0.0);
    v.setRotQuat(q);
    LQuat result = v.getRotQuat();
    double sqlen = result.sqlen();
    EXPECT_NEAR(sqlen, 1.0, 1e-6);
}

TEST(ViewTest, RotQuatFallbackOnZeroQuat)
{
    qsys::TTYView v;
    // Zero quaternion: division by zero guard sets rotQuat to LQuat() (zero quat)
    LQuat zero(0.0, 0.0, 0.0, 0.0);
    v.setRotQuat(zero);
    LQuat result = v.getRotQuat();
    EXPECT_NEAR(result.sqlen(), 0.0, 1e-8);
}

// --- rotateView ---

// rotateView turns the view by angles in degrees around its own x, y and z
// axes (in that order), multiplying the rotation from the right.
TEST(ViewTest, RotateViewTurnsByDegreesAroundTheViewAxes)
{
    const double s = std::sqrt(0.5);
    const struct {
        double dax, day, daz;
        double a, x, y, z;
    } table[] = {
        {90.0, 0.0, 0.0, s, s, 0.0, 0.0},
        {0.0, 90.0, 0.0, s, 0.0, s, 0.0},
        {0.0, 0.0, 90.0, s, 0.0, 0.0, s},
        // x first, then y: q = qx * qy
        {90.0, 90.0, 0.0, 0.5, 0.5, 0.5, 0.5},
    };
    for (const auto &row : table) {
        qsys::TTYView v;
        v.setRotQuat(LQuat(1.0, 0.0, 0.0, 0.0));
        v.rotateView(row.dax, row.day, row.daz);
        const LQuat q = v.getRotQuat();
        EXPECT_NEAR(q.a(), row.a, 1e-9) << row.dax << "," << row.day << "," << row.daz;
        EXPECT_NEAR(q.Vx(), row.x, 1e-9) << row.dax << "," << row.day << "," << row.daz;
        EXPECT_NEAR(q.Vy(), row.y, 1e-9) << row.dax << "," << row.day << "," << row.daz;
        EXPECT_NEAR(q.Vz(), row.z, 1e-9) << row.dax << "," << row.day << "," << row.daz;
    }

    // the rotation stays a unit quaternion however the angles combine
    qsys::TTYView v;
    v.rotateView(30.0, 45.0, 60.0);
    EXPECT_NEAR(v.getRotQuat().sqlen(), 1.0, 1e-6);
}

// --- View direction vectors at identity rotation ---

// At the identity rotation the screen axes are the world axes: right is +x
// and up is +y. The forward vector is the unit vector normal to both.
TEST(ViewTest, DirectionVectorsFollowTheScreenAxesAtIdentity)
{
    qsys::TTYView v;
    v.setRotQuat(LQuat(1.0, 0.0, 0.0, 0.0));
    Vector4D up = v.getUpVector();
    Vector4D right = v.getRightVector();
    Vector4D fwd = v.getForwardVector();

    EXPECT_TRUE(right.equals(Vector4D(1.0, 0.0, 0.0), 1e-9));
    EXPECT_TRUE(up.equals(Vector4D(0.0, 1.0, 0.0), 1e-9));
    EXPECT_NEAR(fwd.length(), 1.0, 1e-6);
    EXPECT_NEAR(up.dot(fwd), 0.0, 1e-6);
    EXPECT_NEAR(right.dot(fwd), 0.0, 1e-6);
}

// --- translateView ---
//
// The x and y amounts are pixels of a drag: the centre moves against the drag
// (the scene follows the pointer) by zoom/height angstrom per pixel, with the
// screen y axis pointing down. The z amount counts a quarter angstrom a unit.

TEST(ViewTest, TranslateViewMovesTheCenterAgainstTheDrag)
{
    qsys::TTYView v;
    v.setRotQuat(LQuat(1.0, 0.0, 0.0, 0.0));
    v.setViewSize(200, 100);
    v.setZoom(50.0);  // 0.5 angstrom a pixel
    v.setViewCenter(Vector4D(1.0, 2.0, 3.0));

    v.translateView(10.0, 0.0, 0.0);
    EXPECT_TRUE(v.getViewCenter().equals(Vector4D(-4.0, 2.0, 3.0), 1e-9));

    v.translateView(0.0, 10.0, 0.0);
    EXPECT_TRUE(v.getViewCenter().equals(Vector4D(-4.0, 7.0, 3.0), 1e-9));

    v.translateView(0.0, 0.0, 8.0);
    EXPECT_TRUE(v.getViewCenter().equals(Vector4D(-4.0, 7.0, 5.0), 1e-9));
}

// --- Projection change flag ---

// A new size needs a new projection; setting the size it already has does not.
TEST(ViewTest, ResizingMarksTheProjectionChanged)
{
    qsys::TTYView v;
    v.resetProjChgFlag();
    v.setViewSize(800, 600);
    EXPECT_TRUE(v.isProjChange());

    v.resetProjChgFlag();
    v.setViewSize(800, 600);
    EXPECT_FALSE(v.isProjChange());

    v.sizeChanged(320, 240);
    EXPECT_EQ(v.getWidth(), 320);
    EXPECT_EQ(v.getHeight(), 240);
    EXPECT_TRUE(v.isProjChange());
}

// --- Scaling factor ---

// The scaling factor maps view coordinates to backing-store pixels (HiDPI);
// without one, and after it is unset, the two are the same.
TEST(ViewTest, SclFacScalesBackingCoords)
{
    qsys::TTYView v;
    EXPECT_FALSE(v.useSclFac());
    EXPECT_EQ(v.convToBackingX(100), 100);
    EXPECT_EQ(v.convToBackingY(100), 100);

    v.setSclFac(2.0, 3.0);
    EXPECT_TRUE(v.useSclFac());
    EXPECT_EQ(v.convToBackingX(100), 200);
    EXPECT_EQ(v.convToBackingY(100), 300);

    v.unsetSclFac();
    EXPECT_FALSE(v.useSclFac());
    EXPECT_EQ(v.convToBackingX(100), 100);
    EXPECT_EQ(v.convToBackingY(100), 100);
}

// --- Camera get/set roundtrip ---

TEST(ViewTest, CameraRoundtripPreservesZoomAndCenter)
{
    qsys::TTYView v;
    v.setZoom(42.0);
    v.setViewCenter(Vector4D(1.0, 2.0, 3.0));

    qsys::CameraPtr cam = v.getCamera();
    EXPECT_NEAR(cam->getZoom(), 42.0, 1e-6);
    EXPECT_NEAR(cam->m_center.x(), 1.0, 1e-8);

    // Reset and restore via setCamera
    qsys::TTYView v2;
    v2.setCamera(cam);
    EXPECT_NEAR(v2.getZoom(), 42.0, 1e-6);
    EXPECT_NEAR(v2.getViewCenter().x(), 1.0, 1e-8);
}

// --- Center settle (wheel/gesture-driven center drags) ---
//
// Wheel/gesture pans have no end event of their own, so the view settles
// them into a non-drag "center" property change once the interaction goes
// idle. Listeners that only act on the final value (map renderers in
// autoupdate mode) depend on exactly that event.

namespace {

/// Counts non-drag "center" property changes.
class CenterChgCounter : public qsys::ViewEventListener
{
public:
    int nfired = 0;

    void viewChanged(qsys::ViewEvent &ev) override
    {
        if (ev.getType() == qsys::ViewEvent::VWE_PROPCHG &&
            ev.getDescr().equals("center"))
            ++nfired;
    }
};

/// RAII registration of a view-event listener matching any view.
class ScopedCenterChgCounter : public CenterChgCounter
{
public:
    ScopedCenterChgCounter()
    {
        qsys::ScrEventManager::getInstance()->addViewListener(qlib::invalid_uid,
                                                             this);
    }
    ~ScopedCenterChgCounter()
    {
        qsys::ScrEventManager::getInstance()->removeViewListener(this);
    }
};

qlib::time_value steadyNowNs()
{
    return qlib::time_value(
        std::chrono::duration_cast<std::chrono::nanoseconds>(
            std::chrono::steady_clock::now().time_since_epoch())
            .count());
}

const qlib::time_value ONE_MS_NS = 1000000LL;

}  // namespace

TEST(ViewCenterSettleTest, SettlesAfterIdleDelay)
{
    qsys::TTYView v;
    ScopedCenterChgCounter counter;

    const qlib::time_value t0 = steadyNowNs();
    v.setViewCenterDrag(Vector4D(1.0, 2.0, 3.0));
    EXPECT_EQ(counter.nfired, 0) << "the drag itself must not fire PROPCHG";

    // Still within the settle delay
    v.tickCenterSettle(t0);
    EXPECT_EQ(counter.nfired, 0);

    // Past the settle delay
    v.tickCenterSettle(t0 + 300 * ONE_MS_NS);
    EXPECT_EQ(counter.nfired, 1);

    // Pending is cleared: no repeats
    v.tickCenterSettle(t0 + 600 * ONE_MS_NS);
    EXPECT_EQ(counter.nfired, 1);
}

TEST(ViewCenterSettleTest, NoSettleWhileMouseDragActive)
{
    qsys::TTYView v;
    ScopedCenterChgCounter counter;

    qsys::InDevEvent ev;
    ev.setType(qsys::InDevEvent::INDEV_DRAG_START);
    v.mouseDragStart(ev);

    const qlib::time_value t0 = steadyNowNs();
    v.setViewCenterDrag(Vector4D(1.0, 2.0, 3.0));

    // A pause during a mouse drag must never settle: the drag has its own
    // end event.
    v.tickCenterSettle(t0 + 1000 * ONE_MS_NS);
    EXPECT_EQ(counter.nfired, 0);

    ev.setType(qsys::InDevEvent::INDEV_DRAG_END);
    v.mouseDragEnd(ev);
    EXPECT_EQ(counter.nfired, 1) << "drag end flushes the center change";
}

TEST(ViewCenterSettleTest, PendingSettleFlushedAtDragStart)
{
    qsys::TTYView v;
    ScopedCenterChgCounter counter;

    // Wheel/gesture pan, not yet settled...
    v.setViewCenterDrag(Vector4D(4.0, 5.0, 6.0));
    EXPECT_EQ(counter.nfired, 0);

    // ...followed immediately by a mouse drag: the pending change must be
    // flushed instead of being dropped by the drag-start state reset.
    qsys::InDevEvent ev;
    ev.setType(qsys::InDevEvent::INDEV_DRAG_START);
    v.mouseDragStart(ev);
    EXPECT_EQ(counter.nfired, 1);
}

// --- View animation timer (View + MomentumScroll + EventManager) ---
//
// These pin the time unit across the whole chain. View schedules its
// interpolation through EventManager::setTimer(), whose argument is the
// internal nano-second representation. Passing a raw milli-second count makes
// the timer expire within the first tick, so the animation degrades into a
// single jump to its end value -- which no unit-level test of any one of the
// three classes can detect.

namespace {

/// Advance the shared mock clock and service the timer queue.
void tickTimerAt(qlib::time_value now)
{
    qsystest::getSharedMockTimer()->m_now = now;
    qlib::EventManager::getInstance()->checkTimerQueue();
}

}  // namespace

TEST(ViewAnimTimerTest, SetViewCenterAnimInterpolatesOverHalfSecond)
{
    qsystest::getSharedMockTimer()->m_now = 0;

    qsys::TTYView v;
    v.setViewCenter(Vector4D(0.0, 0.0, 0.0));
    v.setViewCenterAnim(Vector4D(10.0, 0.0, 0.0));

    // 1 msec in: barely started. With milli-seconds fed to setTimer() the
    // "500" timer is already expired here and the center jumps to 10.0.
    tickTimerAt(1 * ONE_MS_NS);
    EXPECT_LT(v.getViewCenter().x(), 1.0)
        << "setViewCenterAnim() must schedule its timer in nano-seconds";

    // Half way: getQuadricXform(0.5) == 0.5
    tickTimerAt(250 * ONE_MS_NS);
    EXPECT_NEAR(v.getViewCenter().x(), 5.0, 1e-6);

    // Past the end
    tickTimerAt(600 * ONE_MS_NS);
    EXPECT_NEAR(v.getViewCenter().x(), 10.0, 1e-9);

    // Timer consumed: no further movement
    tickTimerAt(1000 * ONE_MS_NS);
    EXPECT_NEAR(v.getViewCenter().x(), 10.0, 1e-9);
}

TEST(ViewAnimTimerTest, SetCameraAnimInterpolatesOverHalfSecond)
{
    qsystest::getSharedMockTimer()->m_now = 0;

    qsys::TTYView v;
    v.setZoom(100.0);

    // The view distance moves with the rest: the destination may stand
    // farther back to see a deep slab.
    qsys::CameraPtr pDest(MB_NEW qsys::Camera());
    pDest->setZoom(200.0);
    pDest->setCamDist(600.0);
    v.setCameraAnim(pDest, true);

    tickTimerAt(1 * ONE_MS_NS);
    EXPECT_LT(v.getZoom(), 110.0)
        << "setCameraAnim() must schedule its timer in nano-seconds";

    tickTimerAt(250 * ONE_MS_NS);
    EXPECT_NEAR(v.getZoom(), 150.0, 1e-6);

    tickTimerAt(600 * ONE_MS_NS);
    EXPECT_NEAR(v.getZoom(), 200.0, 1e-9);
    EXPECT_NEAR(v.getViewDist(), 600.0, 1e-9);
}

TEST(ViewMomentumScrollTest, SetupXYReturnsNanoSeconds)
{
    qsys::TTYView v;
    qsys::MomentumScroll mms(&v);
    mms.setType(qsys::MomentumScroll::MMS_TRANSXY);

    qsys::InDevEvent ev;
    ev.setVeloX(2000.0);  // > TRANSXY_MINVEL
    ev.setVeloY(0.0);

    // The result is handed straight to EventManager::setTimer(), so it must
    // already be in the internal (ns) representation.
    EXPECT_EQ(mms.setupXY(ev), qlib::timeval::fromMilliSec(500));
}

// --- Property-change events for the menu-mirrored view attributes ---
//
// Every other View setter fires VWE_PROPCHG; setPerspec() and
// setCenterMark() did not, so a UI mirroring them (the View menu, the
// property inspector) had no way to learn about a change made anywhere
// else -- through a script, an undo, or another window -- and went stale.

namespace {

/// Records the descr of every non-drag property change on any view.
class PropChgRecorder : public qsys::ViewEventListener
{
public:
    std::vector<LString> descrs;

    PropChgRecorder()
    {
        qsys::ScrEventManager::getInstance()->addViewListener(qlib::invalid_uid,
                                                             this);
    }
    ~PropChgRecorder()
    {
        qsys::ScrEventManager::getInstance()->removeViewListener(this);
    }

    void viewChanged(qsys::ViewEvent &ev) override
    {
        if (ev.getType() == qsys::ViewEvent::VWE_PROPCHG)
            descrs.push_back(ev.getDescr());
    }

    int count(const char *descr) const
    {
        int n = 0;
        for (const LString &d : descrs)
            if (d.equals(descr)) ++n;
        return n;
    }
};

}  // namespace

TEST(ViewPropChgEventTest, SetPerspecFiresPropChange)
{
    qsys::TTYView v;
    v.setPerspec(false);
    PropChgRecorder rec;

    v.setPerspec(true);
    EXPECT_EQ(rec.count("perspective"), 1);
}

TEST(ViewPropChgEventTest, SetPerspecIsSilentWhenUnchanged)
{
    qsys::TTYView v;
    v.setPerspec(true);
    PropChgRecorder rec;

    v.setPerspec(true);
    EXPECT_EQ(rec.count("perspective"), 0);
}

TEST(ViewPropChgEventTest, SetCenterMarkFiresPropChange)
{
    qsys::TTYView v;
    v.setCenterMark(qsys::Camera::CCM_CROSS);
    PropChgRecorder rec;

    v.setCenterMark(qsys::Camera::CCM_AXIS);
    EXPECT_EQ(rec.count("centerMark"), 1);
}

TEST(ViewPropChgEventTest, SetCenterMarkIsSilentWhenUnchanged)
{
    qsys::TTYView v;
    v.setCenterMark(qsys::Camera::CCM_AXIS);
    PropChgRecorder rec;

    v.setCenterMark(qsys::Camera::CCM_AXIS);
    EXPECT_EQ(rec.count("centerMark"), 0);
}

// --- fitToBox ---

TEST(ViewFitToBoxTest, FramesTheBoxByTheWiderAxisForTheAspect)
{
    qsys::TTYView v;
    v.setViewSize(200, 100);
    // Identity rotation: the box is already in screen axes.
    v.fitToBox(Vector4D(0, 0, 0), Vector4D(100, 20, 1));
    const Vector4D c = v.getViewCenter();
    EXPECT_DOUBLE_EQ(c.x(), 50.0);
    EXPECT_DOUBLE_EQ(c.y(), 10.0);
    EXPECT_DOUBLE_EQ(c.z(), 0.5);
    // 100 wide on a 2:1 view needs a height of 50; the thin z axis is grown to the minimum.
    EXPECT_DOUBLE_EQ(v.getZoom(), 50.0);
    EXPECT_DOUBLE_EQ(v.getSlabDepth(), qsys::View::FIT_MIN_EXTENT);

    // An empty box leaves the view alone.
    v.fitToBox(Vector4D(1, 0, 0), Vector4D(0, 0, 0));
    EXPECT_DOUBLE_EQ(v.getZoom(), 50.0);
}

// A box deeper than twice the view distance does not fit in front of the
// camera: the fit moves the camera back to half the depth. A box that fits
// leaves the distance where it is, also when the camera is farther than needed.
TEST(ViewFitToBoxTest, MovesTheCameraBackForADeepBox)
{
    qsys::TTYView v;
    v.setViewSize(200, 100);
    const double dist0 = v.getViewDist();

    v.fitToBox(Vector4D(0, 0, 0), Vector4D(100, 100, dist0));
    EXPECT_DOUBLE_EQ(v.getViewDist(), dist0);

    v.fitToBox(Vector4D(0, 0, 0), Vector4D(100, 100, dist0 * 6.0));
    EXPECT_DOUBLE_EQ(v.getViewDist(), dist0 * 3.0);
    EXPECT_DOUBLE_EQ(v.getSlabDepth(), dist0 * 6.0);

    v.fitToBox(Vector4D(0, 0, 0), Vector4D(100, 100, dist0));
    EXPECT_DOUBLE_EQ(v.getViewDist(), dist0 * 3.0);
}

// --- Animated camera transition: end of the transition ---
//
// The interpolation steps fire drag-type events only; listeners that act on
// the settled value (map box mode, symmetry, the inspector) learn the result
// from the one settled "center" / "setCamera" pair fired when the transition
// ends. The ended transition must also let go of its target: it used to stay
// active after the timer expired, so a later finishCameraAnim() snapped the
// view back to that old target.

TEST(ViewCameraAnimTest, ExpiredTransitionSettlesOnceAndIsReleased)
{
    qsystest::getSharedMockTimer()->m_now = 0;

    qsys::TTYView v;
    v.setZoom(100.0);
    PropChgRecorder rec;

    qsys::CameraPtr pDest(MB_NEW qsys::Camera());
    pDest->setZoom(200.0);
    v.setCameraAnim(pDest, true);

    tickTimerAt(250 * ONE_MS_NS);
    EXPECT_EQ(rec.count("zoom"), 0);
    EXPECT_EQ(rec.count("setCamera"), 0);

    tickTimerAt(600 * ONE_MS_NS);
    EXPECT_EQ(rec.count("setCamera"), 1);
    EXPECT_FALSE(v.isCameraAnimActive());

    // A later change elsewhere is not undone by a settle.
    v.setZoom(50.0);
    v.finishCameraAnim();
    EXPECT_NEAR(v.getZoom(), 50.0, 1e-9);
}

TEST(ViewCameraAnimTest, FinishJumpsToTargetAndSettlesListeners)
{
    qsystest::getSharedMockTimer()->m_now = 0;

    qsys::TTYView v;
    v.setPerspec(false);
    v.setViewCenter(Vector4D(0.0, 0.0, 0.0));
    v.setZoom(100.0);
    PropChgRecorder rec;

    qsys::CameraPtr pDest(MB_NEW qsys::Camera());
    pDest->setPerspec(true);
    pDest->setCenter(Vector4D(10.0, 0.0, 0.0));
    pDest->setZoom(200.0);
    v.setCameraAnim(pDest, true);

    // Attributes that are not interpolated switch at once.
    EXPECT_TRUE(v.isPerspec());
    EXPECT_EQ(rec.count("perspective"), 1);
    EXPECT_TRUE(v.isCameraAnimActive());

    // Finished before any timer tick: no step has run, and the settled
    // events must still go out.
    v.finishCameraAnim();
    EXPECT_FALSE(v.isCameraAnimActive());
    EXPECT_NEAR(v.getViewCenter().x(), 10.0, 1e-9);
    EXPECT_NEAR(v.getZoom(), 200.0, 1e-9);
    EXPECT_EQ(rec.count("center"), 1);
    EXPECT_EQ(rec.count("setCamera"), 1);
}
