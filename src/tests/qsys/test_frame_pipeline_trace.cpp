// -*-Mode: C++;-*-
//
// The order of what FrameRenderPipeline::render() asks of the display
// context for one frame: the passes (target, clears), which program
// is used, when the scene and each fullscreen pass are drawn, and where the
// depth is copied. Recorded with a display context that draws nothing.
//
// The traces are pinned as text. A change to how a frame is expressed (the
// state calls, the pass boundaries) changes them on purpose: read the
// difference and update the text. A change that was meant to keep the
// frame as it is must leave them alone.
//

#include <gtest/gtest.h>
#include <common.h>

#include "gfx/DataTexture.hpp"
#include "gfx/DisplayContext.hpp"
#include "gfx/RenderPass.hpp"
#include "gfx/RenderTarget.hpp"
#include "gfx/ShaderObject.hpp"
#include "qsys/FrameRenderPipeline.hpp"
#include "qsys/Object.hpp"
#include "qsys/Renderer.hpp"
#include "qsys/Scene.hpp"
#include "qsys/SceneManager.hpp"
#include "qsys/View.hpp"
#include "qsys/ViewCap.hpp"

#include <map>
#include <memory>
#include <string>
#include <vector>

using qlib::LString;
using qlib::Vector4D;

namespace {

typedef std::vector<std::string> Trace;

std::string onOff(bool b) { return b ? "on" : "off"; }

class RecShader : public gfx::ShaderObject
{
public:
    Trace *m_pTrace;
    std::string m_name;

    RecShader(Trace *pTrace, const std::string &name) : m_pTrace(pTrace), m_name(name) {}

    bool loadShaders(const qlib::MapTable<LString> &) override { return true; }
    void enable() override { m_pTrace->push_back("use " + m_name); }
    void disable() override {}
    void setUniform(const LString &, int) override {}
    void setUniform(const LString &, int, int) override {}
    void setUniform(const LString &, int, int, int) override {}
    void setUniform(const LString &, int, int, int, int) override {}
    void setUniformF(const LString &, float) override {}
    void setUniformF(const LString &, float, float) override {}
    void setUniformF(const LString &, float, float, float) override {}
    void setUniformF(const LString &, float, float, float, float) override {}
    void setMatrix(const LString &, const qlib::Matrix4D &) override {}
    void setMatrix(const LString &, const qlib::Matrix3D &) override {}
    int getAttribLocation(const char *) override { return 0; }
    void setupFog(gfx::DisplayContext *) override {}
    void setupMat(gfx::DisplayContext *) override {}
};

class RecTarget : public gfx::RenderTarget
{
public:
    Trace *m_pTrace;
    std::string m_name;
    int m_w, m_h, m_flags;

    RecTarget(Trace *pTrace, int id, int w, int h, int flags)
        : m_pTrace(pTrace), m_name("rt" + std::to_string(id)), m_w(w), m_h(h), m_flags(flags)
    {
    }

    void resize(int w, int h) override
    {
        m_w = w;
        m_h = h;
    }
    void bindColorTex(int idx, int texUnit) override
    {
        m_pTrace->push_back("tex " + std::to_string(texUnit) + " = " + m_name + ".color" +
                            std::to_string(idx));
    }
    void bindDepthTex(int texUnit) override
    {
        m_pTrace->push_back("tex " + std::to_string(texUnit) + " = " + m_name + ".depth");
    }
    void unbindTextures() override {}
    bool hasNormal() const override { return (m_flags & gfx::RT_NORMAL_RGBA16F) != 0; }
    int getWidth() const override { return m_w; }
    int getHeight() const override { return m_h; }
};

/// A lookup table of a pass (the SMAA area and search textures).
class RecDataTexture : public gfx::DataTexture
{
public:
    Trace *m_pTrace;
    int m_w, m_h;

    RecDataTexture(Trace *pTrace, int w, int h) : m_pTrace(pTrace), m_w(w), m_h(h) {}

    void bind(int texUnit) override
    {
        m_pTrace->push_back("tex " + std::to_string(texUnit) + " = table " + std::to_string(m_w) +
                            "x" + std::to_string(m_h));
    }
    void unbind() override {}
    int getWidth() const override { return m_w; }
    int getHeight() const override { return m_h; }
};

/// A display context that draws nothing and writes down what it was asked.
class RecDC : public gfx::DisplayContext
{
public:
    Trace m_trace;
    std::map<std::string, std::unique_ptr<RecShader>> m_shaders;
    int m_nTargets = 0;

    bool setCurrent() override { return true; }
    bool isCurrent() const override { return true; }
    bool isFile() const override { return false; }
    void vertex(const Vector4D &) override {}
    void normal(const Vector4D &) override {}
    void setPolygonMode(int) override {}
    void startPoints() override {}
    void startPolygon() override {}
    void startLines() override {}
    void startLineStrip() override {}
    void startTriangles() override {}
    void startTriangleStrip() override {}
    void startTriangleFan() override {}
    void startQuadStrip() override {}
    void startQuads() override {}
    void end() override {}

    gfx::ShaderObject *loadShaderObject(const LString &name, const LString &,
                                        const LString &) override
    {
        const std::string key(name.c_str());
        auto it = m_shaders.find(key);
        if (it == m_shaders.end())
            it = m_shaders.emplace(key, std::make_unique<RecShader>(&m_trace, key)).first;
        return it->second.get();
    }

    gfx::RenderTarget *createRenderTarget(int w, int h, int flags) override
    {
        // Not traced: which targets exist is setSize()'s business, and their
        // numbers (in order of creation) say enough in the frame.
        return new RecTarget(&m_trace, ++m_nTargets, w, h, flags);
    }

    gfx::DataTexture *createDataTextureFromFile(const LString &, int w, int h, int,
                                                bool) override
    {
        return new RecDataTexture(&m_trace, w, h);
    }

    void drawElem(const gfx::AbstDrawElem &) override { m_trace.push_back("draw"); }

    /// The draw state, as the fields that change from the state before.
    void applyRenderState(const gfx::RenderState &st) override
    {
        static const char *const modes[] = {"over", "add", "veil", "invert"};
        if (st.depthTest != m_applied.depthTest) m_trace.push_back("depth test " + onOff(st.depthTest));
        if (st.depthWrite != m_applied.depthWrite) m_trace.push_back("depth write " + onOff(st.depthWrite));
        if (st.blend != m_applied.blend) m_trace.push_back("blend " + onOff(st.blend));
        if (st.blendMode != m_applied.blendMode)
            m_trace.push_back(std::string("blend mode ") + modes[st.blendMode]);
        if (st.cull != m_applied.cull) m_trace.push_back("cull " + onOff(st.cull));
        m_applied = st;
    }
    gfx::RenderState m_applied;

    static std::string nameOf(gfx::RenderTarget *p)
    {
        return p != nullptr ? static_cast<RecTarget *>(p)->m_name : "screen";
    }
    void applyBeginPass(const gfx::PassDesc &d) override
    {
        std::string s = "pass " + nameOf(d.target);
        if (d.clearColor) s += " clear color";
        if (d.clearDepth) s += " clear depth";
        m_trace.push_back(s);
    }
    void applyEndPass(gfx::RenderTarget *p) override { m_trace.push_back("end " + nameOf(p)); }
    void copyDepth(gfx::RenderTarget *pSrc, gfx::RenderTarget *pDst) override
    {
        m_trace.push_back("depth " + nameOf(pSrc) + " -> " + nameOf(pDst));
    }

    /// The trace so far, one entry a line, and start a new one.
    std::string take()
    {
        // Starts with a newline, so a pinned trace can start on its own line.
        std::string s = "\n";
        for (const auto &e : m_trace) s += e + "\n";
        m_trace.clear();
        return s;
    }
};

class TraceObject : public qsys::Object
{
public:
    qlib::LCloneableObject *clone() const override { return nullptr; }
};

/// A renderer that writes its name where it is drawn.
class TraceRenderer : public qsys::Renderer
{
public:
    Trace *m_pTrace;
    std::string m_name;

    TraceRenderer(Trace *pTrace, const std::string &name) : m_pTrace(pTrace), m_name(name) {}

    const char *getTypeName() const override { return "tracetest"; }
    bool isCompatibleObj(qsys::ObjectPtr) const override { return true; }
    Vector4D getCenter() const override { return Vector4D(); }
    void display(gfx::DisplayContext *) override { m_pTrace->push_back("  renderer " + m_name); }
    void unloading() override {}
    qlib::LCloneableObject *clone() const override { return nullptr; }
};

}  // namespace

class FramePipelineTrace : public ::testing::Test
{
protected:
    qsys::ScenePtr m_pScene;
    qsys::ObjectPtr m_pObj;
    RecDC m_dc;
    qsys::FrameRenderPipeline m_pipe;
    bool m_bWarm = false;

    /// The backend of the traces has the targets every pass needs.
    class Cap : public qsys::ViewCap
    {
    public:
        bool hasFBO() const override { return true; }
        bool hasFloatColorTarget() const override { return true; }
    };
    Cap m_cap;
    qsys::ViewCap *m_pPrevCap = nullptr;

    void SetUp() override
    {
        m_pPrevCap = qsys::View::getViewCap();
        qsys::View::setViewCap(&m_cap);
        m_pScene = qsys::SceneManager::getInstance()->createScene();
        m_pObj = qsys::ObjectPtr(MB_NEW TraceObject());
        m_pScene->addObject(m_pObj);
        m_pScene->setAAJitterLevel(0);
    }

    void TearDown() override
    {
        qsys::View::setViewCap(m_pPrevCap);
        m_pipe.dispose();
        const qlib::uid_t uid = m_pScene->getUID();
        m_pObj = qsys::ObjectPtr();
        m_pScene = qsys::ScenePtr();
        qsys::SceneManager::getInstance()->destroyScene(uid);
    }

    void attach(const std::string &name, double alpha)
    {
        auto *p = MB_NEW TraceRenderer(&m_dc.m_trace, name);
        qsys::RendererPtr pRend(p);
        m_pObj->attachRenderer(pRend);
        pRend->setDefaultAlpha(alpha);
    }

    /// One live frame, as GUIView::drawScene asks for it. The first call
    /// draws the frame once unrecorded, so that the trace is of a frame with
    /// its programs already loaded (loading one uses it to point its
    /// samplers at their slots).
    std::string frame(bool ao, int jitterIndex = -1, int jitterCount = 1)
    {
        if (!m_bWarm) {
            m_bWarm = true;
            frame(ao, jitterIndex, jitterCount);
        }
        m_pipe.setSize(&m_dc, 64, 48, false, ao);
        m_dc.take();
        qsys::FrameRenderParams params;
        params.enableAO = ao;
        params.enablePostAA = true;
        params.jitterActive = jitterIndex >= 0;
        params.jitterIndex = jitterIndex < 0 ? 0 : jitterIndex;
        params.jitterCount = jitterCount;
        const bool ok = m_pipe.render(&m_dc, m_pScene, params, [this]() {
            m_dc.m_trace.push_back("scene");
            m_pScene->display(&m_dc);
        });
        EXPECT_TRUE(ok);
        // Then the screen, as GUIView::drawPipelineFrame.
        {
            gfx::RenderPass pass(&m_dc, gfx::PassDesc().withClearDepth());
            EXPECT_TRUE(m_pipe.presentLast(&m_dc));
        }
        // Every draw is in a pass, and the depth is copied between passes: a
        // backend that records passes (WebGPU) cannot do it otherwise.
        bool inPass = false;
        for (const auto &e : m_dc.m_trace) {
            if (e.compare(0, 5, "pass ") == 0) inPass = true;
            if (e.compare(0, 4, "end ") == 0) inPass = false;
            if (e == "draw" || e == "scene") EXPECT_TRUE(inPass) << e << " outside a pass";
            if (e.compare(0, 6, "depth ") == 0 && e.find("->") != std::string::npos)
                EXPECT_FALSE(inPass) << e << " in a pass";
        }
        // A pass puts its textures on their slots after it has made its
        // program the current one, and before it draws: a backend that binds
        // textures to the program (not to global units) relies on that.
        bool used = false;
        for (const auto &e : m_dc.m_trace) {
            if (e.compare(0, 4, "use ") == 0) used = true;
            if (e.compare(0, 4, "tex ") == 0) EXPECT_TRUE(used) << e << " before its program";
            if (e == "draw") used = false;
        }
        return m_dc.take();
    }
};

// AA only: the scene goes to its target, is copied through the composite and
// FXAA'd onto the screen; the depth follows for the overlays.
TEST_F(FramePipelineTrace, AaOnlyFrame)
{
    attach("a", 1.0);
    m_pScene->setAOEnabled(false);
    m_pScene->setAAMethod(qsys::Scene::AA_FXAA);
    EXPECT_EQ(frame(false), R"(
pass rt1 clear color clear depth
scene
  renderer a
end rt1
depth test off
blend off
pass rt2
use ao_composite
tex 0 = rt1.color0
draw
end rt2
depth test on
blend on
pass screen clear depth
depth test off
blend off
use fxaa
tex 0 = rt2.color0
draw
depth test on
blend on
end screen
)");
}

// GTAO and SMAA: the AO term and its denoise passes sit between the scene
// and the composite, and SMAA takes three passes to the screen.
TEST_F(FramePipelineTrace, GtaoSmaaFrame)
{
    attach("a", 1.0);
    m_pScene->setAOEnabled(true);
    m_pScene->setAOMethod(qsys::Scene::AOM_GTAO);
    m_pScene->setAAMethod(qsys::Scene::AA_SMAA);
    EXPECT_EQ(frame(true), R"(
pass rt1 clear color clear depth
scene
  renderer a
end rt1
pass rt2 clear color clear depth
use gtao
tex 1 = rt1.depth
tex 2 = rt1.color1
draw
end rt2
pass rt3
use ao_denoise
tex 0 = rt2.color0
draw
end rt3
depth test off
blend off
pass rt4
use ao_composite
tex 0 = rt1.color0
tex 2 = rt3.color0
tex 1 = rt1.depth
tex 3 = rt1.color1
draw
end rt4
pass rt5 clear color clear depth
use smaa_edges
tex 0 = rt4.color0
draw
end rt5
pass rt6 clear color clear depth
use smaa_weights
tex 0 = rt5.color0
tex 4 = table 160x560
tex 5 = table 66x33
draw
end rt6
depth test on
blend on
pass screen clear depth
depth test off
blend off
use smaa_blend
tex 0 = rt4.color0
tex 2 = rt6.color0
draw
depth test on
blend on
end screen
)");
}

// Temporal jitter: each sample is accumulated and the running average shown;
// the first sample starts the accumulation, a later one adds to it.
TEST_F(FramePipelineTrace, JitterSamples)
{
    attach("a", 1.0);
    m_pScene->setAOEnabled(false);
    m_pScene->setAAMethod(qsys::Scene::AA_FXAA);
    m_pScene->setAAJitterLevel(1);
    EXPECT_EQ(frame(false, 0, 2), R"(
pass rt1 clear color clear depth
scene
  renderer a
end rt1
depth test off
blend off
pass rt2
use ao_composite
tex 0 = rt1.color0
draw
end rt2
pass rt5
use fxaa
tex 0 = rt2.color0
draw
end rt5
blend on
blend mode add
pass rt6 clear color clear depth
use jitter_compose
tex 0 = rt5.color0
draw
end rt6
blend off
blend mode over
depth test on
blend on
pass screen clear depth
depth test off
blend off
use jitter_compose
tex 0 = rt6.color0
draw
depth test on
blend on
end screen
)");
    EXPECT_EQ(frame(false, 1, 2), R"(
pass rt1 clear color clear depth
scene
  renderer a
end rt1
depth test off
blend off
pass rt2
use ao_composite
tex 0 = rt1.color0
draw
end rt2
pass rt5
use fxaa
tex 0 = rt2.color0
draw
end rt5
blend on
blend mode add
pass rt6
use jitter_compose
tex 0 = rt5.color0
draw
end rt6
blend off
blend mode over
depth test on
blend on
pass screen clear depth
depth test off
blend off
use jitter_compose
tex 0 = rt6.color0
draw
depth test on
blend on
end screen
)");
}

// A half transparent renderer is a veil: the opaque ones are the
// background, each veil is drawn on its own from the background's depth and
// blended over it.
TEST_F(FramePipelineTrace, VeilFrame)
{
    attach("opaque", 1.0);
    attach("veil", 0.5);
    m_pScene->setAOEnabled(false);
    m_pScene->setAAMethod(qsys::Scene::AA_FXAA);
    EXPECT_EQ(frame(false), R"(
pass rt1 clear color clear depth
scene
  renderer opaque
end rt1
depth test off
blend off
pass rt2
use ao_composite
tex 0 = rt1.color0
draw
end rt2
depth rt1 -> rt7
depth test on
blend on
pass rt7 clear color
scene
  renderer veil
end rt7
depth test off
blend mode add
pass rt8 clear color clear depth
use veil_accum
tex 0 = rt7.color0
draw
end rt8
pass rt9 clear color clear depth
use veil_accum
tex 0 = rt7.color0
draw
end rt9
blend mode over
pass rt2
blend mode veil
use veil_composite
tex 0 = rt8.color0
tex 2 = rt9.color0
draw
blend mode over
scene
end rt2
blend off
depth test on
blend on
pass screen clear depth
depth test off
blend off
use fxaa
tex 0 = rt2.color0
draw
depth test on
blend on
end screen
)");
}
