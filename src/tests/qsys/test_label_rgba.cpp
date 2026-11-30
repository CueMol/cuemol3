// Label images in RGBA: the label cache (anchor on the text box, the style as
// part of the cache key) and the expansion of an alpha mask before a texture
// is made.

#include <gtest/gtest.h>
#include <common.h>

#include "../gfx/mock_display_context.hpp"
#include <gfx/LabelCacheImpl.hpp>
#include <gfx/PixelBuffer.hpp>
#include <gfx/SolidColor.hpp>
#include <gfx/TextRenderManager.hpp>

#include <vector>

namespace {

/// Draws a fixed 10 x 8 text box with the margins its style asks for, as the
/// tritium worker does, and counts the calls.
class StubTextRender : public gfx::TextRenderImpl
{
public:
    gfx::TextStyle m_style;
    int m_nRender = 0;

    bool setupFont(double, const LString &, const LString &, const LString &) override
    {
        return true;
    }
    void setupStyle(const gfx::TextStyle &style) override { m_style = style; }

    bool renderText(const LString &, gfx::PixelBuffer &buf) override
    {
        ++m_nRender;
        const gfx::TextPad pad = gfx::calcTextPad(m_style);
        const int w = 10 + pad.left + pad.right;
        const int h = 8 + pad.top + pad.bottom;
        buf.resize(size_t(w) * h * 4);
        buf.setWidth(w);
        buf.setHeight(h);
        buf.setDepth(32);
        buf.setTextBox(pad.left, pad.bottom, 10, 8);
        return true;
    }
};

/// Records the label images drawn
class RecordingDC : public MockDisplayContext
{
public:
    struct Drawn
    {
        int w, h, boxX, boxY, boxW, boxH;
        float ax, ay;
    };
    std::vector<Drawn> m_drawn;

    void drawPixels(const Vector4D &, const gfx::PixelBuffer &b, const gfx::ColorPtr &) override
    {
        m_drawn.push_back({b.getWidth(), b.getHeight(), b.getTextBoxX(), b.getTextBoxY(),
                           b.getTextBoxW(), b.getTextBoxH(), b.getAnchorX(), b.getAnchorY()});
    }
};

/// Installs the stub as the text renderer for one test
class LabelCacheTest : public ::testing::Test
{
protected:
    StubTextRender m_tr;
    gfx::TextRenderImpl *m_pSaved = nullptr;

    void SetUp() override
    {
        gfx::TextRenderManager *pTRM = gfx::TextRenderManager::getInstance();
        m_pSaved = pTRM->getImpl();
        pTRM->setImpl(&m_tr);
    }
    void TearDown() override { gfx::TextRenderManager::getInstance()->setImpl(m_pSaved); }
};

}  // namespace

// The anchor (halign / valign) is a point of the text box: adding an outline
// and a shadow enlarges the image but leaves the text where it was.
TEST_F(LabelCacheTest, AnchorStaysOnTheTextBox)
{
    RecordingDC dc;
    dc.color(gfx::SolidColor::createRGB(1.0, 1.0, 0.0));

    gfx::LabelCacheImpl lc;
    lc.setFont(12.0, "sans-serif", "normal", "normal");
    lc.addString(Vector4D(), "A");
    lc.setAnchor(0.5f, 1.0f);
    lc.draw(&dc);

    gfx::LabelEffects eff;
    eff.outlineColor = gfx::SolidColor::createRGB(0.0, 0.0, 0.0);
    eff.outlineWidth = 2.0;
    eff.shadow = true;
    eff.shadowColor = gfx::SolidColor::createRGB(0.0, 0.0, 0.0);
    eff.shadowOffsetX = 3.0;
    eff.shadowOffsetY = 4.0;  // down: widens the bottom margin
    eff.shadowBlur = 0.0;
    lc.setEffects(eff);
    lc.draw(&dc);

    ASSERT_EQ(dc.m_drawn.size(), 2u);
    for (const RecordingDC::Drawn &d : dc.m_drawn) {
        // the anchor point, in pixels from the text box's bottom-left
        EXPECT_FLOAT_EQ(d.ax * d.w - d.boxX, 0.5f * 10.0f);
        EXPECT_FLOAT_EQ(d.ay * d.h - d.boxY, 1.0f * 8.0f);
    }
    const RecordingDC::Drawn &e = dc.m_drawn[1];
    EXPECT_EQ(e.boxX, 2);       // outline
    EXPECT_EQ(e.w, 2 + 10 + 5);  // outline + text + outline and offset x
    EXPECT_EQ(e.boxY, 6);       // outline and offset y at the bottom
    EXPECT_EQ(e.h, 6 + 8 + 2);
}

// The colours are drawn into the images, so the style is part of the cache
// key; drawing once at another scale (an image export) keeps the cache.
TEST_F(LabelCacheTest, StyleIsPartOfTheCacheKey)
{
    RecordingDC dc;
    dc.color(gfx::SolidColor::createRGB(1.0, 1.0, 0.0));

    gfx::LabelCacheImpl lc;
    lc.setFont(12.0, "sans-serif", "normal", "normal");
    lc.addString(Vector4D(), "A");

    lc.draw(&dc);
    lc.draw(&dc);
    EXPECT_EQ(m_tr.m_nRender, 1);

    dc.color(gfx::SolidColor::createRGB(1.0, 0.0, 0.0));
    lc.draw(&dc);
    EXPECT_EQ(m_tr.m_nRender, 2);
    EXPECT_EQ(m_tr.m_style.textColor, gfx::makeRGBACode(255, 0, 0, 255));

    dc.setPixSclFac(2.0);
    lc.draw(&dc);
    EXPECT_EQ(m_tr.m_nRender, 3);
    dc.setPixSclFac(1.0);
    lc.draw(&dc);
    EXPECT_EQ(m_tr.m_nRender, 3);
}

namespace {

class DummyPixRep : public gfx::PixRep
{
public:
    void bind(int) override {}
    void unbind() override {}
};

/// Records the image a texture is made from
class TexRecordingDC : public MockDisplayContext
{
public:
    gfx::PixelBuffer m_tex;
    gfx::PixRep *createPixRep(const gfx::PixelBuffer &pb) override
    {
        m_tex = pb;
        return new DummyPixRep();
    }
};

}  // namespace

// The backends make RGBA textures only: an alpha mask goes as white with its
// alpha (the colour is multiplied on it in the shader).
TEST(LabelRGBA, DrawPixelsExpandsAnAlphaMaskToRGBA)
{
    TexRecordingDC dc;
    gfx::PixelBuffer mask;
    mask.setWidth(2);
    mask.setHeight(1);
    mask.setDepth(8);
    mask.resize(2);
    mask.data()[0] = 0;
    mask.data()[1] = 128;

    dc.drawPixels(Vector4D(), mask, gfx::ColorPtr());

    ASSERT_EQ(dc.m_tex.getDepth(), 32);
    ASSERT_EQ(dc.m_tex.size(), 8u);
    const QUE_BYTE expected[8] = {255, 255, 255, 0, 255, 255, 255, 128};
    for (int i = 0; i < 8; ++i) EXPECT_EQ(dc.m_tex.data()[i], expected[i]) << i;
    // the buffer itself stays an alpha mask (it takes the colour when drawn)
    EXPECT_EQ(mask.getDepth(), 8);
}
