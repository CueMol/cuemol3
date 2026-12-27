// -*-Mode: C++;-*-
//
// gfx::UniformBlock lays a block's members out as std140 does, and the
// blocks the post-process passes declare match their shaders.
//
// A wrong offset does not fail anywhere: the pass draws with the wrong
// values. So the declarations in gfx/PostProcGpuPrim.cpp are held here to
// the DrawParamsBlock of each fragment shader, member for member.
//

#include <gtest/gtest.h>
#include <common.h>

#include "gfx/PostProcGpuPrim.hpp"
#include "gfx/UniformBlock.hpp"

#include <cstring>
#include <fstream>
#include <regex>
#include <sstream>
#include <string>
#include <vector>

using gfx::UniformBlock;

// The offsets std140 gives: a vec3 takes a 16 byte slot but the scalar after
// it fills the fourth component; an array element is padded to 16 bytes.
TEST(UniformBlock, LaysMembersOutAsStd140)
{
    const UniformBlock::Member members[] = {
        {"a", UniformBlock::FLOAT, 0},  {"v2", UniformBlock::VEC2, 0},
        {"v3", UniformBlock::VEC3, 0},  {"i", UniformBlock::INT, 0},
        {"iv2", UniformBlock::IVEC2, 0}, {"m", UniformBlock::MAT4, 0},
        {"arr", UniformBlock::IVEC3, 2}, {"tail", UniformBlock::FLOAT, 0},
    };
    UniformBlock b(members, 8);
    EXPECT_EQ(b.offsetOf("a"), 0);
    EXPECT_EQ(b.offsetOf("v2"), 8);
    EXPECT_EQ(b.offsetOf("v3"), 16);
    EXPECT_EQ(b.offsetOf("i"), 28);
    EXPECT_EQ(b.offsetOf("iv2"), 32);
    EXPECT_EQ(b.offsetOf("m"), 48);
    EXPECT_EQ(b.offsetOf("arr"), 112);
    EXPECT_EQ(b.offsetOf("tail"), 144);
    EXPECT_EQ(b.size(), 160u);

    b.setF("v3", 1.0f, 2.0f, 3.0f);
    b.setI("i", 7);
    float v3[3];
    int i;
    std::memcpy(v3, static_cast<const char *>(b.data()) + 16, sizeof v3);
    std::memcpy(&i, static_cast<const char *>(b.data()) + 28, sizeof i);
    EXPECT_EQ(v3[2], 3.0f);
    EXPECT_EQ(i, 7);
}

namespace {

struct Decl
{
    std::string type, name;
};

/// The members of the shader's DrawParamsBlock, in order.
std::vector<Decl> blockOf(const std::string &frag)
{
    std::ifstream in(std::string(CUEMOL2_SHADER_SRC_DIR) + "/" + frag);
    std::stringstream ss;
    ss << in.rdbuf();
    const std::string src = ss.str();
    std::vector<Decl> out;
    const size_t a = src.find("uniform DrawParamsBlock");
    if (a == std::string::npos) return out;
    const size_t b = src.find("};", a);
    const std::string body = src.substr(a, b - a);
    const std::regex re("\\n\\s*(float|int|vec[234]|ivec[234]|mat4)\\s+(\\w+)\\s*;");
    for (std::sregex_iterator it(body.begin(), body.end(), re), end; it != end; ++it)
        out.push_back({(*it)[1], (*it)[2]});
    return out;
}

const char *glslType(UniformBlock::Type t)
{
    switch (t) {
        case UniformBlock::FLOAT: return "float";
        case UniformBlock::INT: return "int";
        case UniformBlock::VEC2: return "vec2";
        case UniformBlock::VEC3: return "vec3";
        case UniformBlock::VEC4: return "vec4";
        case UniformBlock::IVEC2: return "ivec2";
        case UniformBlock::IVEC3: return "ivec3";
        case UniformBlock::IVEC4: return "ivec4";
        case UniformBlock::MAT4: return "mat4";
    }
    return "?";
}

}  // namespace

TEST(UniformBlock, PostProcessDeclarationsMatchTheirShaders)
{
    const char *programs[][2] = {
        {"depthvis", "depthvis_frag.glsl"},       {"ao_composite", "ao_composite_frag.glsl"},
        {"probe_bake", "probe_bake_frag.glsl"},   {"probe_fill", "probe_fill_frag.glsl"},
        {"gtao", "gtao_frag.glsl"},               {"ao_denoise", "ao_denoise_frag.glsl"},
        {"fxaa", "fxaa_frag.glsl"},               {"smaa_edges", "smaa_edges_frag.glsl"},
        {"smaa_weights", "smaa_weights_frag.glsl"}, {"smaa_blend", "smaa_blend_frag.glsl"},
        {"jitter_compose", "jitter_compose_frag.glsl"}, {"veil_accum", "veil_accum_frag.glsl"},
        {"hover_mask", "hover_mask_frag.glsl"},   {"hover_blur", "hover_blur_frag.glsl"},
        {"hover_hl", "hover_hl_frag.glsl"},
    };
    for (const auto &p : programs) {
        SCOPED_TRACE(p[0]);
        const UniformBlock *blk = gfx::PostProcGpuPrim::paramsOf(p[0]);
        ASSERT_NE(blk, nullptr);
        const std::vector<Decl> decls = blockOf(p[1]);
        ASSERT_EQ(int(decls.size()), blk->memberCount());
        for (int i = 0; i < blk->memberCount(); ++i) {
            EXPECT_EQ(decls[i].name, blk->memberName(i));
            EXPECT_EQ(decls[i].type, glslType(blk->memberType(i)));
        }
    }
}
