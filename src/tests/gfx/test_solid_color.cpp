#include <gtest/gtest.h>
#include <common.h>
#include "qlib/qlib.hpp"
#include "gfx/gfx.hpp"
#include "gfx/SolidColor.hpp"
#include "qlib/Vector4D.hpp"

#include <memory>

using gfx::SolidColor;

// Initialize qlib and gfx scripting infrastructure for all tests in this binary.
class GfxEnvironment : public ::testing::Environment {
public:
    void SetUp() override {
        qlib::init();
        gfx::init();
    }
    void TearDown() override {
        gfx::fini();
        qlib::fini();
    }
};

int main(int argc, char **argv) {
    ::testing::InitGoogleTest(&argc, argv);
    ::testing::AddGlobalTestEnvironment(new GfxEnvironment());
    return RUN_ALL_TESTS();
}

// The uint code is AARRGGBB. The int constructors and the per-channel
// setters write the same bytes, and a setter touches only its own byte.
TEST(SolidColorTest, CodePacksAlphaRedGreenBlue)
{
    SolidColor c(0xFF804020u);
    EXPECT_EQ(c.a(), 0xFF);
    EXPECT_EQ(c.r(), 0x80);
    EXPECT_EQ(c.g(), 0x40);
    EXPECT_EQ(c.b(), 0x20);

    EXPECT_EQ(SolidColor(10, 20, 30, 128).getCode(), 0x800A141Eu);
    // alpha defaults to opaque
    EXPECT_EQ(SolidColor(10, 20, 30).getCode(), 0xFF0A141Eu);

    c.setR(0x11);
    EXPECT_EQ(c.getCode(), 0xFF114020u);
    c.setG(0x22);
    EXPECT_EQ(c.getCode(), 0xFF112220u);
    c.setB(0x33);
    EXPECT_EQ(c.getCode(), 0xFF112233u);
    c.setA(0x44);
    EXPECT_EQ(c.getCode(), 0x44112233u);

    // only the low 8 bits are taken, nothing spills into the next channel
    c.setR(0x1AA);
    c.setG(0x1BB);
    c.setB(0x1CC);
    c.setA(0x1DD);
    EXPECT_EQ(c.getCode(), 0xDDAABBCCu);
}

// A double channel in [0,1] becomes the nearest byte (0.5 -> 128), and a
// value outside the range is clamped. Every double entry point converts the
// same way.
TEST(SolidColorTest, DoubleChannelsRoundToTheNearestByteAndClamp)
{
    EXPECT_EQ(SolidColor(1.0, 0.5, 0.0).getCode(), 0xFFFF8000u);
    EXPECT_EQ(SolidColor(0.2, 0.4, 0.6, 0.8).getCode(), 0xCC336699u);
    EXPECT_EQ(SolidColor(-0.5, 0.5, 2.0).getCode(), 0xFF0080FFu);
    EXPECT_EQ(SolidColor(qlib::Vector4D(1.0, 0.0, 0.5, 0.2)).getCode(), 0x33FF0080u);
    EXPECT_EQ(SolidColor::createRGB(0.0, 1.0, 0.5, 1.0)->getCode(), 0xFF00FF80u);

    SolidColor c;
    c.setRGBA(-1.0, 2.0, 0.5, -0.1);
    EXPECT_EQ(c.getCode(), 0x0000FF80u);
    c.setAlpha(0.5);
    EXPECT_EQ(c.getCode(), 0x8000FF80u);
    EXPECT_NEAR(c.getAlpha(), 128.0 / 255.0, 1e-12);
}

// HSB takes the hue as a fraction of the full turn.
TEST(SolidColorTest, HSBConvertsToRGB)
{
    SolidColor c;
    c.setHSBA(0.0, 1.0, 1.0, 1.0);
    EXPECT_EQ(c.getCode(), 0xFFFF0000u);
    // halfway between yellow and green, and alpha is passed through
    c.setHSBA(90.0 / 360.0, 1.0, 1.0, 0.75);
    EXPECT_EQ(c.getCode(), 0xBF80FF00u);

    EXPECT_EQ(SolidColor::createHSB(120.0 / 360.0, 1.0, 1.0, 1.0)->getCode(), 0xFF00FF00u);
    EXPECT_EQ(SolidColor::createHSB(240.0 / 360.0, 1.0, 1.0, 0.0)->getCode(), 0x000000FFu);
    // orange-brown: (0.8, 0.6, 0.4)
    EXPECT_EQ(SolidColor::createHSB(30.0 / 360.0, 0.5, 0.8, 1.0)->getCode(), 0xFFCC9966u);
}

// The string form is what a scene file stores. A colour given as RGB is
// "#RRGGBB" when opaque, and "rgba(r,g,b,a)" with channels in [0,1]
// otherwise.
TEST(SolidColorTest, ToStringOfAnRGBColour)
{
    EXPECT_EQ(SolidColor(10, 20, 255, 255).toString(), "#0A14FF");
    EXPECT_EQ(SolidColor(255, 0, 51, 128).toString(), "rgba(1,0,0.2,0.501961)");
}

// A colour given as HSB keeps that form: "hsb(h,s,b)" with the hue in
// degrees, and "hsba(h,s,b,a)" when it is not opaque.
TEST(SolidColorTest, ToStringOfAnHSBColour)
{
    std::unique_ptr<SolidColor> opaque(SolidColor::createRawHSB(120.0 / 360.0, 1.0, 1.0, 1.0));
    EXPECT_EQ(opaque->toString(), "hsb(120,1,1)");

    std::unique_ptr<SolidColor> translucent(SolidColor::createRawHSB(240.0 / 360.0, 1.0, 0.6, 0.2));
    EXPECT_EQ(translucent->toString(), "hsba(240,1,0.6,0.2)");
}
