// -*-Mode: C++;-*-
//
// PostProcGpuPrim implementation
//

#include <common.h>

#include "PostProcGpuPrim.hpp"
#include "ShaderObject.hpp"
#include "DisplayContext.hpp"
#include "RenderTarget.hpp"
#include "DataTexture.hpp"
#include "ShaderDesc.hpp"
#include "UniformBlock.hpp"

#include <qlib/LTypes.hpp>

#include <algorithm>
#include <cstring>

using namespace gfx;

// --- The programs of the passes ---
//
// Each with the textures it reads and the slot a pass puts them on. The slot
// is the texture unit for the OpenGL backends (RT_TU_*).

namespace {
const gfx::SamplerSlot kDepthVisSlots[] = {
    {"u_depthTex", gfx::RT_TU_DEPTH, gfx::SamplerSlot::DEPTH},
};
const gfx::ShaderDesc kDepthVisDesc = {
    "depthvis", "%%CONFDIR%%/data/shaders/postproc_vert.glsl", "%%CONFDIR%%/data/shaders/depthvis_frag.glsl",
    kDepthVisSlots, 1};
const gfx::SamplerSlot kCompSlots[] = {
    {"u_colorTex", gfx::RT_TU_COLOR, gfx::SamplerSlot::FILTERABLE},
    {"u_aoTex", gfx::RT_TU_NORMAL, gfx::SamplerSlot::FILTERABLE},
    {"u_depthTex", gfx::RT_TU_DEPTH, gfx::SamplerSlot::DEPTH},
    {"u_sceneNormalTex", gfx::RT_TU_NOISE, gfx::SamplerSlot::FILTERABLE},
    {"u_bounceTex", gfx::RT_TU_SMAA_AREA, gfx::SamplerSlot::FILTERABLE},
    {"u_sceneMaterialTex", gfx::RT_TU_SMAA_SEARCH, gfx::SamplerSlot::FILTERABLE},
};
const gfx::ShaderDesc kCompDesc = {
    "ao_composite", "%%CONFDIR%%/data/shaders/postproc_vert.glsl", "%%CONFDIR%%/data/shaders/ao_composite_frag.glsl",
    kCompSlots, 6};
const gfx::SamplerSlot kProbeBakeSlots[] = {
    {"u_depthAtlas", gfx::RT_TU_DEPTH, gfx::SamplerSlot::DEPTH},
};
const gfx::ShaderDesc kProbeBakeDesc = {
    "probe_bake", "%%CONFDIR%%/data/shaders/postproc_vert.glsl", "%%CONFDIR%%/data/shaders/probe_bake_frag.glsl",
    kProbeBakeSlots, 1};
const gfx::SamplerSlot kProbeFillSlots[] = {
    {"u_src", gfx::RT_TU_COLOR, gfx::SamplerSlot::FILTERABLE},
};
const gfx::ShaderDesc kProbeFillDesc = {
    "probe_fill", "%%CONFDIR%%/data/shaders/postproc_vert.glsl", "%%CONFDIR%%/data/shaders/probe_fill_frag.glsl",
    kProbeFillSlots, 1};
const gfx::SamplerSlot kGtaoSlots[] = {
    {"u_depthTex", gfx::RT_TU_DEPTH, gfx::SamplerSlot::DEPTH},
    {"u_normalTex", gfx::RT_TU_NORMAL, gfx::SamplerSlot::FILTERABLE},
    {"u_probeAtlas", gfx::RT_TU_SMAA_SEARCH, gfx::SamplerSlot::FILTERABLE},
    {"u_sceneColorTex", gfx::RT_TU_COLOR, gfx::SamplerSlot::FILTERABLE},
};
const gfx::ShaderDesc kGtaoDesc = {
    "gtao", "%%CONFDIR%%/data/shaders/postproc_vert.glsl", "%%CONFDIR%%/data/shaders/gtao_frag.glsl",
    kGtaoSlots, 4};
const gfx::SamplerSlot kDenoiseSlots[] = {
    {"u_aoTex", gfx::RT_TU_COLOR, gfx::SamplerSlot::FILTERABLE},
};
const gfx::ShaderDesc kDenoiseDesc = {
    "ao_denoise", "%%CONFDIR%%/data/shaders/postproc_vert.glsl", "%%CONFDIR%%/data/shaders/ao_denoise_frag.glsl",
    kDenoiseSlots, 1};
const gfx::SamplerSlot kFxaaSlots[] = {
    {"u_colorTex", gfx::RT_TU_COLOR, gfx::SamplerSlot::FILTERABLE},
};
const gfx::ShaderDesc kFxaaDesc = {
    "fxaa", "%%CONFDIR%%/data/shaders/postproc_vert.glsl", "%%CONFDIR%%/data/shaders/fxaa_frag.glsl",
    kFxaaSlots, 1};
const gfx::SamplerSlot kSmaaEdgeSlots[] = {
    {"u_colorTex", gfx::RT_TU_COLOR, gfx::SamplerSlot::FILTERABLE},
};
const gfx::ShaderDesc kSmaaEdgeDesc = {
    "smaa_edges", "%%CONFDIR%%/data/shaders/postproc_vert.glsl", "%%CONFDIR%%/data/shaders/smaa_edges_frag.glsl",
    kSmaaEdgeSlots, 1};
const gfx::SamplerSlot kSmaaWeightSlots[] = {
    {"u_edgesTex", gfx::RT_TU_COLOR, gfx::SamplerSlot::FILTERABLE},
    {"u_areaTex", gfx::RT_TU_SMAA_AREA, gfx::SamplerSlot::FILTERABLE},
    {"u_searchTex", gfx::RT_TU_SMAA_SEARCH, gfx::SamplerSlot::FILTERABLE},
};
const gfx::ShaderDesc kSmaaWeightDesc = {
    "smaa_weights", "%%CONFDIR%%/data/shaders/postproc_vert.glsl", "%%CONFDIR%%/data/shaders/smaa_weights_frag.glsl",
    kSmaaWeightSlots, 3};
const gfx::SamplerSlot kSmaaBlendSlots[] = {
    {"u_colorTex", gfx::RT_TU_COLOR, gfx::SamplerSlot::FILTERABLE},
    {"u_weightsTex", gfx::RT_TU_NORMAL, gfx::SamplerSlot::FILTERABLE},
};
const gfx::ShaderDesc kSmaaBlendDesc = {
    "smaa_blend", "%%CONFDIR%%/data/shaders/postproc_vert.glsl", "%%CONFDIR%%/data/shaders/smaa_blend_frag.glsl",
    kSmaaBlendSlots, 2};
const gfx::SamplerSlot kJitterComposeSlots[] = {
    {"u_colorTex", gfx::RT_TU_COLOR, gfx::SamplerSlot::FILTERABLE},
};
const gfx::ShaderDesc kJitterComposeDesc = {
    "jitter_compose", "%%CONFDIR%%/data/shaders/postproc_vert.glsl", "%%CONFDIR%%/data/shaders/jitter_compose_frag.glsl",
    kJitterComposeSlots, 1};
const gfx::SamplerSlot kVeilAccumSlots[] = {
    {"u_veilTex", gfx::RT_TU_COLOR, gfx::SamplerSlot::FILTERABLE},
};
const gfx::ShaderDesc kVeilAccumDesc = {
    "veil_accum", "%%CONFDIR%%/data/shaders/postproc_vert.glsl", "%%CONFDIR%%/data/shaders/veil_accum_frag.glsl",
    kVeilAccumSlots, 1};
const gfx::SamplerSlot kVeilCompositeSlots[] = {
    {"u_accTex", gfx::RT_TU_COLOR, gfx::SamplerSlot::FILTERABLE},
    {"u_logTex", gfx::RT_TU_NORMAL, gfx::SamplerSlot::FILTERABLE},
};
const gfx::ShaderDesc kVeilCompositeDesc = {
    "veil_composite", "%%CONFDIR%%/data/shaders/postproc_vert.glsl", "%%CONFDIR%%/data/shaders/veil_composite_frag.glsl",
    kVeilCompositeSlots, 2};
const gfx::SamplerSlot kHoverMaskSlots[] = {
    {"u_pickTex", gfx::RT_TU_NOISE, gfx::SamplerSlot::UINT},
};
const gfx::ShaderDesc kHoverMaskDesc = {
    "hover_mask", "%%CONFDIR%%/data/shaders/postproc_vert.glsl", "%%CONFDIR%%/data/shaders/hover_mask_frag.glsl",
    kHoverMaskSlots, 1};
const gfx::SamplerSlot kHoverBlurSlots[] = {
    {"u_maskTex", gfx::RT_TU_COLOR, gfx::SamplerSlot::FILTERABLE},
};
const gfx::ShaderDesc kHoverBlurDesc = {
    "hover_blur", "%%CONFDIR%%/data/shaders/postproc_vert.glsl", "%%CONFDIR%%/data/shaders/hover_blur_frag.glsl",
    kHoverBlurSlots, 1};
const gfx::SamplerSlot kHoverSlots[] = {
    {"u_maskTex", gfx::RT_TU_COLOR, gfx::SamplerSlot::FILTERABLE},
};
const gfx::ShaderDesc kHoverDesc = {
    "hover_hl", "%%CONFDIR%%/data/shaders/postproc_vert.glsl", "%%CONFDIR%%/data/shaders/hover_hl_frag.glsl",
    kHoverSlots, 1};
}  // namespace

// --- The parameter block of each pass ---
//
// Declared member for member as the DrawParamsBlock of the pass's fragment
// shader declares them (std140). test_uniformblock.cpp holds them to the
// shader sources.

namespace {
typedef gfx::UniformBlock UB;
const UB::Member kDepthVisMembers[] = {
    {"u_near", UB::FLOAT, 0},
    {"u_far", UB::FLOAT, 0},
};
const UB::Member kCompMembers[] = {
    {"u_depthUnpack", UB::VEC2, 0},
    {"u_aoTexelSize", UB::VEC2, 0},
    {"u_hasAO", UB::INT, 0},
    {"u_upsample", UB::INT, 0},
    {"u_fogEnd", UB::FLOAT, 0},
    {"u_fogScale", UB::FLOAT, 0},
    {"u_fogColor", UB::VEC3, 0},
    {"u_isOrtho", UB::INT, 0},
    {"u_debugView", UB::INT, 0},
    {"u_ambientOnly", UB::INT, 0},
    {"u_hasSceneNormal", UB::INT, 0},
    {"u_specOcclusion", UB::INT, 0},
    {"u_lightAmbient", UB::FLOAT, 0},
    {"u_lightDiffuse", UB::FLOAT, 0},
    {"u_lightDir", UB::VEC3, 0},
    {"u_keyShadow", UB::INT, 0},
    {"u_hasBounce", UB::INT, 0},
    {"u_bounceScale", UB::FLOAT, 0},
    {"u_hasMaterial", UB::INT, 0},
};
const UB::Member kProbeBakeMembers[] = {
    {"u_center", UB::VEC3, 0},
    {"u_radius", UB::FLOAT, 0},
    {"u_camDist", UB::FLOAT, 0},
    {"u_nearFar", UB::VEC2, 0},
    {"u_tileSize", UB::INT, 0},
    {"u_tilesPerRow", UB::INT, 0},
    {"u_dim", UB::IVEC3, 0},
    {"u_origin", UB::VEC3, 0},
    {"u_spacing", UB::FLOAT, 0},
    {"u_depthBias", UB::FLOAT, 0},
    {"u_numDirs", UB::INT, 0},
};
const UB::Member kProbeFillMembers[] = {
    {"u_dim", UB::IVEC3, 0},
};
const UB::Member kGtaoMembers[] = {
    {"u_depthUnpack", UB::VEC2, 0},
    {"u_ndcToViewMul", UB::VEC2, 0},
    {"u_ndcToViewAdd", UB::VEC2, 0},
    {"u_viewportPixelSize", UB::VEC2, 0},
    {"u_effectRadius", UB::FLOAT, 0},
    {"u_finalValuePower", UB::FLOAT, 0},
    {"u_sliceCount", UB::INT, 0},
    {"u_stepCount", UB::INT, 0},
    {"u_hasNormal", UB::INT, 0},
    {"u_debugMode", UB::INT, 0},
    {"u_aoNoiseOffset", UB::FLOAT, 0},
    {"u_maxScreenspaceRadius", UB::FLOAT, 0},
    {"u_isOrtho", UB::INT, 0},
    {"u_method", UB::INT, 0},
    {"u_thicknessNear", UB::FLOAT, 0},
    {"u_fullPixelSize", UB::VEC2, 0},
    {"u_hasProbe", UB::INT, 0},
    {"u_probeDim", UB::IVEC3, 0},
    {"u_probeSpacing", UB::FLOAT, 0},
    {"u_viewToWorld", UB::MAT4, 0},
    {"u_probeOrigin", UB::VEC3, 0},
    {"u_probeBias", UB::FLOAT, 0},
    {"u_probeStrength", UB::FLOAT, 0},
    {"u_lightDirEye", UB::VEC3, 0},
    {"u_keyShadow", UB::FLOAT, 0},
    {"u_keyShadowPower", UB::FLOAT, 0},
    {"u_bounce", UB::INT, 0},
    {"u_fogEnd", UB::FLOAT, 0},
    {"u_fogScale", UB::FLOAT, 0},
    {"u_fogColor", UB::VEC3, 0},
};
const UB::Member kDenoiseMembers[] = {
    {"u_viewportPixelSize", UB::VEC2, 0},
};
const UB::Member kFxaaMembers[] = {
    {"u_rcpFrame", UB::VEC2, 0},
};
const UB::Member kSmaaEdgeMembers[] = {
    {"u_rcpFrame", UB::VEC2, 0},
    {"u_threshold", UB::FLOAT, 0},
};
const UB::Member kSmaaWeightMembers[] = {
    {"u_rcpFrame", UB::VEC2, 0},
};
const UB::Member kSmaaBlendMembers[] = {
    {"u_rcpFrame", UB::VEC2, 0},
};
const UB::Member kJitterComposeMembers[] = {
    {"u_weight", UB::FLOAT, 0},
    {"u_unpremul", UB::INT, 0},
};
const UB::Member kVeilAccumMembers[] = {
    {"u_alpha", UB::FLOAT, 0},
    {"u_mode", UB::INT, 0},
};
const UB::Member kHoverMaskMembers[] = {
    {"u_hlId", UB::IVEC3, 0},
    {"u_size", UB::IVEC2, 0},
    {"u_sigma", UB::FLOAT, 0},
    {"u_radius", UB::INT, 0},
};
const UB::Member kHoverBlurMembers[] = {
    {"u_size", UB::IVEC2, 0},
    {"u_sigma", UB::FLOAT, 0},
    {"u_radius", UB::INT, 0},
};
const UB::Member kHoverMembers[] = {
    {"u_fillColor", UB::VEC4, 0},
    {"u_edgeInner", UB::VEC4, 0},
    {"u_edgeOuter", UB::VEC4, 0},
};
template <int N> int countOf(const UB::Member (&)[N]) { return N; }
}  // namespace

struct gfx::PostProcGpuPrim::Params
{
    UB depthVis{kDepthVisMembers, countOf(kDepthVisMembers)};
    UB comp{kCompMembers, countOf(kCompMembers)};
    UB probeBake{kProbeBakeMembers, countOf(kProbeBakeMembers)};
    UB probeFill{kProbeFillMembers, countOf(kProbeFillMembers)};
    UB gtao{kGtaoMembers, countOf(kGtaoMembers)};
    UB denoise{kDenoiseMembers, countOf(kDenoiseMembers)};
    UB fxaa{kFxaaMembers, countOf(kFxaaMembers)};
    UB smaaEdge{kSmaaEdgeMembers, countOf(kSmaaEdgeMembers)};
    UB smaaWeight{kSmaaWeightMembers, countOf(kSmaaWeightMembers)};
    UB smaaBlend{kSmaaBlendMembers, countOf(kSmaaBlendMembers)};
    UB jitterCompose{kJitterComposeMembers, countOf(kJitterComposeMembers)};
    UB veilAccum{kVeilAccumMembers, countOf(kVeilAccumMembers)};
    UB hoverMask{kHoverMaskMembers, countOf(kHoverMaskMembers)};
    UB hoverBlur{kHoverBlurMembers, countOf(kHoverBlurMembers)};
    UB hover{kHoverMembers, countOf(kHoverMembers)};
};

const gfx::UniformBlock *PostProcGpuPrim::paramsOf(const char *program)
{
    static const Params s_params;
    if (std::strcmp(program, "depthvis") == 0) return &s_params.depthVis;
    if (std::strcmp(program, "ao_composite") == 0) return &s_params.comp;
    if (std::strcmp(program, "probe_bake") == 0) return &s_params.probeBake;
    if (std::strcmp(program, "probe_fill") == 0) return &s_params.probeFill;
    if (std::strcmp(program, "gtao") == 0) return &s_params.gtao;
    if (std::strcmp(program, "ao_denoise") == 0) return &s_params.denoise;
    if (std::strcmp(program, "fxaa") == 0) return &s_params.fxaa;
    if (std::strcmp(program, "smaa_edges") == 0) return &s_params.smaaEdge;
    if (std::strcmp(program, "smaa_weights") == 0) return &s_params.smaaWeight;
    if (std::strcmp(program, "smaa_blend") == 0) return &s_params.smaaBlend;
    if (std::strcmp(program, "jitter_compose") == 0) return &s_params.jitterCompose;
    if (std::strcmp(program, "veil_accum") == 0) return &s_params.veilAccum;
    if (std::strcmp(program, "hover_mask") == 0) return &s_params.hoverMask;
    if (std::strcmp(program, "hover_blur") == 0) return &s_params.hoverBlur;
    if (std::strcmp(program, "hover_hl") == 0) return &s_params.hover;
    return nullptr;
}

PostProcGpuPrim::PostProcGpuPrim() : m_pParams(MB_NEW Params()) {}

PostProcGpuPrim::~PostProcGpuPrim()
{
    invalidate();
    delete m_pParams;
}


// static
AoConstants AoConstants::fromCamera(double camDist, double zoom, double slabDepth,
                                    double aspect, int bcx, int bcy, bool perspec)
{
    // Camera slab planes, matching GUIView::setUpProjMat's near/far derivation.
    if (slabDepth <= 0.1) slabDepth = 0.1;
    double slabNear = camDist - slabDepth / 2.0;
    if (slabNear < 0.1) slabNear = 0.1;
    const double slabFar = camDist + slabDepth;

    // makePersProjMat uses t = camDist / (zoom/2), so tanHalfFOVY = (zoom/2)/camDist
    // and the orthographic half-extents are width = zoom/2 (see makeOrthoProjMat).
    const double width = zoom / 2.0;

    AoConstants c;
    c.isOrtho = perspec ? 0 : 1;
    if (perspec) {
        // Perspective: hyperbolic window depth, XY unprojected by viewZ.
        c.depthLinearizeMul = float(slabFar * slabNear / (slabFar - slabNear));
        c.depthLinearizeAdd = float(slabFar / (slabFar - slabNear));
        const double tanHalfFovY = width / camDist;
        const double tanHalfFovX = tanHalfFovY * aspect;
        c.ndcToViewMul[0] = float(2.0 * tanHalfFovX);
        c.ndcToViewMul[1] = float(2.0 * tanHalfFovY);
        c.ndcToViewAdd[0] = float(-tanHalfFovX);
        c.ndcToViewAdd[1] = float(-tanHalfFovY);
    } else {
        // Orthographic: window depth is linear, viewZ = near + d*(far - near),
        // so store (near, far - near). XY is depth-independent and spans
        // makeOrthoProjMat's extents ([-width*aspect, width*aspect] x [-width, width]).
        c.depthLinearizeMul = float(slabNear);
        c.depthLinearizeAdd = float(slabFar - slabNear);
        c.ndcToViewMul[0] = float(2.0 * width * aspect);
        c.ndcToViewMul[1] = float(2.0 * width);
        c.ndcToViewAdd[0] = float(-width * aspect);
        c.ndcToViewAdd[1] = float(-width);
    }
    c.viewportPixelSize[0] = (bcx > 0) ? 1.0f / float(bcx) : 0.0f;
    c.viewportPixelSize[1] = (bcy > 0) ? 1.0f / float(bcy) : 0.0f;
    return c;
}

bool PostProcGpuPrim::init(DisplayContext *pDC)
{
    if (m_pPO != nullptr) return true;

    m_pPO = pDC->loadShaderObject(kDepthVisDesc);
    if (m_pPO == nullptr) {
        LOG_DPRINTLN("PostProcGpuPrim> ERROR: cannot load depthvis shader.");
        return false;
    }
    m_pPO->initDrawParamsUBO(m_pParams->depthVis.size());

    return ensureDrawElem(pDC);
}

bool PostProcGpuPrim::ensureDrawElem(DisplayContext *pDC)
{
    if (m_pDrawElem == nullptr) alloc(pDC);
    return m_pDrawElem != nullptr;
}

void PostProcGpuPrim::alloc(DisplayContext *pDC)
{
    MB_ASSERT(pDC != nullptr);

    m_pDrawElem = MB_NEW TriArray();
    TriArray &data = *m_pDrawElem;

    data.setAttrSize(1);
    data.setAttrInfo(0, ATTRLOC_VERTEX, 2, qlib::type_consts::QTC_FLOAT32,
                     offsetof(Elem, x));

    pDC->allocBuffer(data, 3, 0);
    data.setDrawMode(AbstDrawElem::DRAW_TRIANGLES);

    // Oversized triangle that covers the whole NDC viewport.
    data.at(0) = {-1.0f, -1.0f};
    data.at(1) = {3.0f, -1.0f};
    data.at(2) = {-1.0f, 3.0f};
}

void PostProcGpuPrim::drawDepthVis(DisplayContext *pDC, RenderTarget *prt,
                                   float vnear, float vfar)
{
    MB_ASSERT(m_pPO != nullptr);
    MB_ASSERT(m_pDrawElem != nullptr);
    if (prt == nullptr) return;

    m_pPO->enable();
    prt->bindDepthTex(RT_TU_DEPTH);

    m_pParams->depthVis.setF("u_near", vnear);
    m_pParams->depthVis.setF("u_far", vfar);

    m_pPO->updateDrawParamsUBO(m_pParams->depthVis.data(), m_pParams->depthVis.size());
    pDC->drawElem(*m_pDrawElem);

    m_pPO->disable();

    prt->unbindTextures();
}

void PostProcGpuPrim::drawComposite(DisplayContext *pDC, RenderTarget *sceneRT,
                                    RenderTarget *aoRT, const AoConstants &consts,
                                    RenderTarget *bounceRT)
{
    if (sceneRT == nullptr) return;
    if (!ensureDrawElem(pDC)) return;

    if (m_pCompPO == nullptr) {
        m_pCompPO = pDC->loadShaderObject(kCompDesc);
        if (m_pCompPO == nullptr) {
            LOG_DPRINTLN("PostProcGpuPrim> ERROR: cannot load ao_composite shader.");
            return;
        }
        m_pCompPO->initDrawParamsUBO(m_pParams->comp.size());
    }

    m_pCompPO->enable();
    sceneRT->bindColorTex(0, RT_TU_COLOR);
    // Bitmask AO (aoMethod 1) darkens the ambient light only: the scene
    // normal target's .w carries the ambient fraction of each pixel.
    const bool ambientOnly =
        aoRT != nullptr && consts.aoMethod == 1 && sceneRT->hasNormal();
    if (aoRT != nullptr) {
        aoRT->bindColorTex(0, RT_TU_NORMAL);   // AO term on unit 2
        sceneRT->bindDepthTex(RT_TU_DEPTH);    // scene depth for the upsample
    }
    // Full-resolution scene normal: the ambient fraction (bitmask AO) and,
    // for both AO methods, the pixels drawn without a normal (no AO, no tone
    // curve).
    const bool hasSceneNormal = aoRT != nullptr && sceneRT->hasNormal();
    if (hasSceneNormal) sceneRT->bindColorTex(1, RT_TU_NOISE);
    // Material of each pixel (unit 5; the SMAA search texture is not in use).
    const bool hasMaterial = aoRT != nullptr && sceneRT->hasMaterial();
    if (hasMaterial) sceneRT->bindColorTex(2, RT_TU_SMAA_SEARCH);
    // Gathered indirect light (the AO pass target's second attachment).
    const bool hasBounce = ambientOnly && bounceRT != nullptr && bounceRT->hasNormal();
    if (hasBounce) bounceRT->bindColorTex(1, RT_TU_SMAA_AREA);

    // hasAO lets the shader fall back to a plain copy when no AO is supplied.
    m_pParams->comp.setI("u_hasAO", (aoRT != nullptr) ? 1 : 0);
    m_pParams->comp.setF("u_depthUnpack", consts.depthLinearizeMul,
                           consts.depthLinearizeAdd);
    m_pParams->comp.setF("u_aoTexelSize", consts.aoTexelSize[0],
                           consts.aoTexelSize[1]);
    // Fog factor reconstruction: fade the AO term out where fog has taken over
    // so a fully-fogged (background-color) pixel is not darkened by AO.
    m_pParams->comp.setF("u_fogEnd", consts.fogEnd);
    m_pParams->comp.setF("u_fogScale", consts.fogScale);
    m_pParams->comp.setF("u_fogColor", consts.fogColor[0], consts.fogColor[1],
                           consts.fogColor[2]);
    m_pParams->comp.setI("u_isOrtho", consts.isOrtho);
    // Upsample only when the AO buffer is coarser than the output (half res).
    const bool upsample = consts.aoTexelSize[0] > consts.viewportPixelSize[0] * 1.5f;
    m_pParams->comp.setI("u_upsample", upsample ? 1 : 0);
    m_pParams->comp.setI("u_debugView", consts.debugView);
    m_pParams->comp.setI("u_ambientOnly", ambientOnly ? 1 : 0);
    m_pParams->comp.setI("u_hasSceneNormal", hasSceneNormal ? 1 : 0);
    m_pParams->comp.setI("u_hasMaterial", hasMaterial ? 1 : 0);
    m_pParams->comp.setI("u_specOcclusion", consts.specOcclusion ? 1 : 0);
    m_pParams->comp.setF("u_lightAmbient", consts.lightAmbient);
    m_pParams->comp.setF("u_lightDiffuse", consts.lightDiffuse);
    m_pParams->comp.setF("u_lightDir", consts.lightDir[0], consts.lightDir[1], consts.lightDir[2]);
    m_pParams->comp.setI("u_keyShadow", (ambientOnly && consts.keyShadow) ? 1 : 0);
    m_pParams->comp.setI("u_hasBounce", hasBounce ? 1 : 0);
    m_pParams->comp.setF("u_bounceScale",
                           hasBounce ? consts.bounceStrength / std::max(consts.lightAmbient, 1e-3f)
                                     : 0.0f);

    m_pCompPO->updateDrawParamsUBO(m_pParams->comp.data(), m_pParams->comp.size());
    pDC->drawElem(*m_pDrawElem);

    m_pCompPO->disable();

    sceneRT->unbindTextures();
    if (aoRT != nullptr) aoRT->unbindTextures();
    if (hasBounce) bounceRT->unbindTextures();
}

void PostProcGpuPrim::drawProbeBake(DisplayContext *pDC, RenderTarget *depthAtlasRT,
                                    const ProbeBakeParams &bp)
{
    if (depthAtlasRT == nullptr || !ensureDrawElem(pDC)) return;
    if (m_pProbeBakePO == nullptr) {
        m_pProbeBakePO = pDC->loadShaderObject(kProbeBakeDesc);
        if (m_pProbeBakePO == nullptr) {
            LOG_DPRINTLN("PostProcGpuPrim> ERROR: cannot load probe_bake shader.");
            return;
        }
        m_pProbeBakePO->initDrawParamsUBO(m_pParams->probeBake.size());
    }
    m_pProbeBakePO->enable();
    depthAtlasRT->bindDepthTex(RT_TU_DEPTH);
    m_pParams->probeBake.setF("u_center", bp.center[0], bp.center[1], bp.center[2]);
    m_pParams->probeBake.setF("u_radius", bp.radius);
    m_pParams->probeBake.setF("u_camDist", bp.camDist);
    m_pParams->probeBake.setF("u_nearFar", bp.nearFar[0], bp.nearFar[1]);
    m_pParams->probeBake.setI("u_tileSize", bp.tileSize);
    m_pParams->probeBake.setI("u_tilesPerRow", bp.tilesPerRow);
    m_pParams->probeBake.setI("u_dim", bp.dim[0], bp.dim[1], bp.dim[2]);
    m_pParams->probeBake.setF("u_origin", bp.origin[0], bp.origin[1], bp.origin[2]);
    m_pParams->probeBake.setF("u_spacing", bp.spacing);
    m_pParams->probeBake.setF("u_depthBias", bp.depthBias);
    m_pParams->probeBake.setI("u_numDirs", bp.numDirs);
    m_pProbeBakePO->updateDrawParamsUBO(m_pParams->probeBake.data(), m_pParams->probeBake.size());
    pDC->drawElem(*m_pDrawElem);
    m_pProbeBakePO->disable();
    depthAtlasRT->unbindTextures();
}

void PostProcGpuPrim::drawProbeFill(DisplayContext *pDC, RenderTarget *srcRT,
                                    const ProbeBakeParams &bp)
{
    if (srcRT == nullptr || !ensureDrawElem(pDC)) return;
    if (m_pProbeFillPO == nullptr) {
        m_pProbeFillPO = pDC->loadShaderObject(kProbeFillDesc);
        if (m_pProbeFillPO == nullptr) {
            LOG_DPRINTLN("PostProcGpuPrim> ERROR: cannot load probe_fill shader.");
            return;
        }
        m_pProbeFillPO->initDrawParamsUBO(m_pParams->probeFill.size());
    }
    m_pProbeFillPO->enable();
    srcRT->bindColorTex(0, RT_TU_COLOR);
    m_pParams->probeFill.setI("u_dim", bp.dim[0], bp.dim[1], bp.dim[2]);
    m_pProbeFillPO->updateDrawParamsUBO(m_pParams->probeFill.data(), m_pParams->probeFill.size());
    pDC->drawElem(*m_pDrawElem);
    m_pProbeFillPO->disable();
    srcRT->unbindTextures();
}

void PostProcGpuPrim::drawGtao(DisplayContext *pDC, RenderTarget *sceneRT,
                              const AoConstants &consts, int debugMode,
                              const AoProbeParams *probe)
{
    if (sceneRT == nullptr) return;
    if (!ensureDrawElem(pDC)) return;

    if (m_pGtaoPO == nullptr) {
        m_pGtaoPO = pDC->loadShaderObject(kGtaoDesc);
        if (m_pGtaoPO == nullptr) {
            LOG_DPRINTLN("PostProcGpuPrim> ERROR: cannot load gtao shader.");
            return;
        }
        m_pGtaoPO->initDrawParamsUBO(m_pParams->gtao.size());
    }

    m_pGtaoPO->enable();
    sceneRT->bindDepthTex(RT_TU_DEPTH);

    // Use the MRT geometry normal when the scene target carries one; otherwise
    // the shader reconstructs the normal from depth (u_hasNormal == 0).
    const bool hasNormal = sceneRT->hasNormal();
    if (hasNormal) sceneRT->bindColorTex(1, RT_TU_NORMAL);

    m_pParams->gtao.setI("u_hasNormal", hasNormal ? 1 : 0);
    m_pParams->gtao.setF("u_depthUnpack", consts.depthLinearizeMul,
                           consts.depthLinearizeAdd);
    m_pParams->gtao.setF("u_ndcToViewMul", consts.ndcToViewMul[0],
                           consts.ndcToViewMul[1]);
    m_pParams->gtao.setF("u_ndcToViewAdd", consts.ndcToViewAdd[0],
                           consts.ndcToViewAdd[1]);
    m_pParams->gtao.setF("u_viewportPixelSize", consts.viewportPixelSize[0],
                           consts.viewportPixelSize[1]);
    m_pParams->gtao.setF("u_effectRadius", consts.effectRadius);
    m_pParams->gtao.setF("u_finalValuePower", consts.finalValuePower);
    m_pParams->gtao.setI("u_sliceCount", consts.sliceCount);
    m_pParams->gtao.setI("u_stepCount", consts.stepsPerSlice);
    m_pParams->gtao.setI("u_debugMode", debugMode);
    m_pParams->gtao.setF("u_aoNoiseOffset", consts.aoNoiseOffset);
    m_pParams->gtao.setF("u_maxScreenspaceRadius", consts.maxScreenspaceRadius);
    m_pParams->gtao.setI("u_isOrtho", consts.isOrtho);
    m_pParams->gtao.setI("u_method", consts.aoMethod);
    const bool hasProbe = probe != nullptr && probe->atlas != nullptr;
    m_pParams->gtao.setI("u_hasProbe", hasProbe ? 1 : 0);
    // Its own unit, clear of the scene colour / depth / normal units.
    if (hasProbe) {
        probe->atlas->bindColorTex(0, RT_TU_SMAA_SEARCH);
        m_pParams->gtao.setI("u_probeDim", probe->dim[0], probe->dim[1], probe->dim[2]);
        m_pParams->gtao.setF("u_probeSpacing", probe->spacing);
        m_pParams->gtao.setM("u_viewToWorld", probe->viewToWorld);
        m_pParams->gtao.setF("u_probeOrigin", probe->origin[0], probe->origin[1],
                               probe->origin[2]);
        m_pParams->gtao.setF("u_probeBias", probe->bias);
        m_pParams->gtao.setF("u_probeStrength", probe->strength);
        m_pParams->gtao.setF("u_lightDirEye", probe->lightDir[0], probe->lightDir[1],
                               probe->lightDir[2]);
    }
    m_pParams->gtao.setF("u_keyShadow", hasProbe ? probe->keyShadow : 0.0f);
    m_pParams->gtao.setF("u_keyShadowPower", hasProbe ? probe->keyShadowPower : 1.0f);
    m_pParams->gtao.setF("u_fullPixelSize", consts.fullPixelSize[0], consts.fullPixelSize[1]);
    m_pParams->gtao.setF("u_thicknessNear", consts.thicknessNear);
    // Near-field indirect light (bitmask): the lit scene colour is the
    // radiance of the occluders; the fog is taken out of it per sample.
    const bool bounce = consts.aoMethod == 1 && consts.bounceStrength > 0.0f;
    m_pParams->gtao.setI("u_bounce", bounce ? 1 : 0);
    if (bounce) {
        sceneRT->bindColorTex(0, RT_TU_COLOR);
        m_pParams->gtao.setF("u_fogEnd", consts.fogEnd);
        m_pParams->gtao.setF("u_fogScale", consts.fogScale);
        m_pParams->gtao.setF("u_fogColor", consts.fogColor[0], consts.fogColor[1],
                               consts.fogColor[2]);
    }

    m_pGtaoPO->updateDrawParamsUBO(m_pParams->gtao.data(), m_pParams->gtao.size());
    pDC->drawElem(*m_pDrawElem);

    m_pGtaoPO->disable();
    if (hasProbe) probe->atlas->unbindTextures();

    sceneRT->unbindTextures();
}

void PostProcGpuPrim::drawDenoise(DisplayContext *pDC, RenderTarget *aoRT,
                                 const AoConstants &consts)
{
    if (aoRT == nullptr) return;
    if (!ensureDrawElem(pDC)) return;

    if (m_pDenoisePO == nullptr) {
        m_pDenoisePO = pDC->loadShaderObject(kDenoiseDesc);
        if (m_pDenoisePO == nullptr) {
            LOG_DPRINTLN("PostProcGpuPrim> ERROR: cannot load ao_denoise shader.");
            return;
        }
        m_pDenoisePO->initDrawParamsUBO(m_pParams->denoise.size());
    }

    m_pDenoisePO->enable();
    aoRT->bindColorTex(0, RT_TU_COLOR);

    m_pParams->denoise.setF("u_viewportPixelSize", consts.viewportPixelSize[0],
                              consts.viewportPixelSize[1]);

    m_pDenoisePO->updateDrawParamsUBO(m_pParams->denoise.data(), m_pParams->denoise.size());
    pDC->drawElem(*m_pDrawElem);

    m_pDenoisePO->disable();

    aoRT->unbindTextures();
}

void PostProcGpuPrim::drawFxaa(DisplayContext *pDC, RenderTarget *srcColorRT,
                              const AoConstants &consts)
{
    if (srcColorRT == nullptr) return;
    if (!ensureDrawElem(pDC)) return;

    if (m_pFxaaPO == nullptr) {
        m_pFxaaPO = pDC->loadShaderObject(kFxaaDesc);
        if (m_pFxaaPO == nullptr) {
            LOG_DPRINTLN("PostProcGpuPrim> ERROR: cannot load fxaa shader.");
            return;
        }
        m_pFxaaPO->initDrawParamsUBO(m_pParams->fxaa.size());
    }

    m_pFxaaPO->enable();
    srcColorRT->bindColorTex(0, RT_TU_COLOR);

    m_pParams->fxaa.setF("u_rcpFrame", consts.viewportPixelSize[0],
                           consts.viewportPixelSize[1]);

    m_pFxaaPO->updateDrawParamsUBO(m_pParams->fxaa.data(), m_pParams->fxaa.size());
    pDC->drawElem(*m_pDrawElem);

    m_pFxaaPO->disable();

    srcColorRT->unbindTextures();
}

bool PostProcGpuPrim::ensureSmaaTextures(DisplayContext *pDC)
{
    if (m_pSmaaAreaTex != nullptr && m_pSmaaSearchTex != nullptr) return true;

    // AreaTex: 160x560 RG8 LINEAR. SearchTex: 66x33 R8 NEAREST. Decoded from
    // Mol*'s SMAA area/search PNGs (see docs / data/textures).
    if (m_pSmaaAreaTex == nullptr) {
        m_pSmaaAreaTex = pDC->createDataTextureFromFile(
            "%%CONFDIR%%/data/textures/smaa_area.dat", 160, 560, 2, true);
    }
    if (m_pSmaaSearchTex == nullptr) {
        m_pSmaaSearchTex = pDC->createDataTextureFromFile(
            "%%CONFDIR%%/data/textures/smaa_search.dat", 66, 33, 1, false);
    }
    if (m_pSmaaAreaTex == nullptr || m_pSmaaSearchTex == nullptr) {
        LOG_DPRINTLN("PostProcGpuPrim> ERROR: cannot load SMAA lookup textures.");
        return false;
    }
    return true;
}

void PostProcGpuPrim::drawSmaaEdges(DisplayContext *pDC, RenderTarget *srcColorRT,
                                   const AoConstants &consts)
{
    if (srcColorRT == nullptr) return;
    if (!ensureDrawElem(pDC)) return;

    if (m_pSmaaEdgePO == nullptr) {
        m_pSmaaEdgePO = pDC->loadShaderObject(kSmaaEdgeDesc);
        if (m_pSmaaEdgePO == nullptr) {
            LOG_DPRINTLN("PostProcGpuPrim> ERROR: cannot load smaa_edges shader.");
            return;
        }
        m_pSmaaEdgePO->initDrawParamsUBO(m_pParams->smaaEdge.size());
    }

    m_pSmaaEdgePO->enable();
    srcColorRT->bindColorTex(0, RT_TU_COLOR);

    m_pParams->smaaEdge.setF("u_rcpFrame", consts.viewportPixelSize[0],
                               consts.viewportPixelSize[1]);
    m_pParams->smaaEdge.setF("u_threshold", consts.smaaThreshold);

    m_pSmaaEdgePO->updateDrawParamsUBO(m_pParams->smaaEdge.data(), m_pParams->smaaEdge.size());
    pDC->drawElem(*m_pDrawElem);

    m_pSmaaEdgePO->disable();
    srcColorRT->unbindTextures();
}

void PostProcGpuPrim::drawSmaaWeights(DisplayContext *pDC, RenderTarget *edgesRT,
                                     const AoConstants &consts)
{
    if (edgesRT == nullptr) return;
    if (!ensureDrawElem(pDC)) return;
    if (!ensureSmaaTextures(pDC)) return;

    if (m_pSmaaWeightPO == nullptr) {
        m_pSmaaWeightPO = pDC->loadShaderObject(kSmaaWeightDesc);
        if (m_pSmaaWeightPO == nullptr) {
            LOG_DPRINTLN("PostProcGpuPrim> ERROR: cannot load smaa_weights shader.");
            return;
        }
        m_pSmaaWeightPO->initDrawParamsUBO(m_pParams->smaaWeight.size());
    }

    m_pSmaaWeightPO->enable();
    edgesRT->bindColorTex(0, RT_TU_COLOR);
    m_pSmaaAreaTex->bind(RT_TU_SMAA_AREA);
    m_pSmaaSearchTex->bind(RT_TU_SMAA_SEARCH);

    m_pParams->smaaWeight.setF("u_rcpFrame", consts.viewportPixelSize[0],
                                 consts.viewportPixelSize[1]);

    m_pSmaaWeightPO->updateDrawParamsUBO(m_pParams->smaaWeight.data(), m_pParams->smaaWeight.size());
    pDC->drawElem(*m_pDrawElem);

    m_pSmaaWeightPO->disable();
    edgesRT->unbindTextures();
}

void PostProcGpuPrim::drawSmaaBlend(DisplayContext *pDC, RenderTarget *srcColorRT,
                                   RenderTarget *weightsRT, const AoConstants &consts)
{
    if (srcColorRT == nullptr || weightsRT == nullptr) return;
    if (!ensureDrawElem(pDC)) return;

    if (m_pSmaaBlendPO == nullptr) {
        m_pSmaaBlendPO = pDC->loadShaderObject(kSmaaBlendDesc);
        if (m_pSmaaBlendPO == nullptr) {
            LOG_DPRINTLN("PostProcGpuPrim> ERROR: cannot load smaa_blend shader.");
            return;
        }
        m_pSmaaBlendPO->initDrawParamsUBO(m_pParams->smaaBlend.size());
    }

    m_pSmaaBlendPO->enable();
    srcColorRT->bindColorTex(0, RT_TU_COLOR);
    weightsRT->bindColorTex(0, RT_TU_NORMAL);  // weights on unit 2

    m_pParams->smaaBlend.setF("u_rcpFrame", consts.viewportPixelSize[0],
                                consts.viewportPixelSize[1]);

    m_pSmaaBlendPO->updateDrawParamsUBO(m_pParams->smaaBlend.data(), m_pParams->smaaBlend.size());
    pDC->drawElem(*m_pDrawElem);

    m_pSmaaBlendPO->disable();
    srcColorRT->unbindTextures();
    weightsRT->unbindTextures();
}

void PostProcGpuPrim::drawJitterCompose(DisplayContext *pDC, RenderTarget *srcRT,
                                       float weight, bool unpremul)
{
    if (srcRT == nullptr) return;
    if (!ensureDrawElem(pDC)) return;

    if (m_pJitterComposePO == nullptr) {
        m_pJitterComposePO = pDC->loadShaderObject(kJitterComposeDesc);
        if (m_pJitterComposePO == nullptr) {
            LOG_DPRINTLN("PostProcGpuPrim> ERROR: cannot load jitter_compose shader.");
            return;
        }
        m_pJitterComposePO->initDrawParamsUBO(m_pParams->jitterCompose.size());
    }

    m_pJitterComposePO->enable();
    srcRT->bindColorTex(0, RT_TU_COLOR);

    m_pParams->jitterCompose.setF("u_weight", weight);
    m_pParams->jitterCompose.setI("u_unpremul", unpremul ? 1 : 0);

    m_pJitterComposePO->updateDrawParamsUBO(m_pParams->jitterCompose.data(), m_pParams->jitterCompose.size());
    pDC->drawElem(*m_pDrawElem);

    m_pJitterComposePO->disable();
    srcRT->unbindTextures();
}

void PostProcGpuPrim::drawVeilAccum(DisplayContext *pDC, RenderTarget *veilRT, float alpha,
                                    int mode)
{
    if (veilRT == nullptr) return;
    if (!ensureDrawElem(pDC)) return;
    if (m_pVeilAccumPO == nullptr) {
        m_pVeilAccumPO = pDC->loadShaderObject(kVeilAccumDesc);
        if (m_pVeilAccumPO == nullptr) {
            LOG_DPRINTLN("PostProcGpuPrim> ERROR: cannot load veil_accum shader.");
            return;
        }
        m_pVeilAccumPO->initDrawParamsUBO(m_pParams->veilAccum.size());
    }
    m_pVeilAccumPO->enable();
    veilRT->bindColorTex(0, RT_TU_COLOR);
    m_pParams->veilAccum.setF("u_alpha", alpha);
    m_pParams->veilAccum.setI("u_mode", mode);
    m_pVeilAccumPO->updateDrawParamsUBO(m_pParams->veilAccum.data(), m_pParams->veilAccum.size());
    pDC->drawElem(*m_pDrawElem);
    m_pVeilAccumPO->disable();
    veilRT->unbindTextures();
}

void PostProcGpuPrim::drawVeilComposite(DisplayContext *pDC, RenderTarget *accRT,
                                        RenderTarget *logRT)
{
    if (accRT == nullptr || logRT == nullptr) return;
    if (!ensureDrawElem(pDC)) return;
    if (m_pVeilCompositePO == nullptr) {
        m_pVeilCompositePO = pDC->loadShaderObject(kVeilCompositeDesc);
        if (m_pVeilCompositePO == nullptr) {
            LOG_DPRINTLN("PostProcGpuPrim> ERROR: cannot load veil_composite shader.");
            return;
        }
    }
    m_pVeilCompositePO->enable();
    accRT->bindColorTex(0, RT_TU_COLOR);
    logRT->bindColorTex(0, RT_TU_NORMAL);
    pDC->drawElem(*m_pDrawElem);
    m_pVeilCompositePO->disable();
    accRT->unbindTextures();
    logRT->unbindTextures();
}

void PostProcGpuPrim::drawHoverMask(DisplayContext *pDC, RenderTarget *pickRT,
                                    const int id[3], float sigma, int radius)
{
    if (pickRT == nullptr) return;
    if (!ensureDrawElem(pDC)) return;

    if (m_pHoverMaskPO == nullptr) {
        m_pHoverMaskPO = pDC->loadShaderObject(kHoverMaskDesc);
        if (m_pHoverMaskPO == nullptr) {
            LOG_DPRINTLN("PostProcGpuPrim> ERROR: cannot load hover_mask shader.");
            return;
        }
        m_pHoverMaskPO->initDrawParamsUBO(m_pParams->hoverMask.size());
    }

    // The integer pick texture is bound on its own unit (usampler2D); the IDs
    // are passed as ivec3 (the shader converts) since ShaderObject has no
    // unsigned setters.
    m_pHoverMaskPO->enable();
    pickRT->bindColorTex(0, RT_TU_NOISE);

    m_pParams->hoverMask.setI("u_hlId", id[0], id[1], id[2]);
    m_pParams->hoverMask.setI("u_size", pickRT->getWidth(), pickRT->getHeight());
    m_pParams->hoverMask.setF("u_sigma", sigma);
    m_pParams->hoverMask.setI("u_radius", radius);

    m_pHoverMaskPO->updateDrawParamsUBO(m_pParams->hoverMask.data(), m_pParams->hoverMask.size());
    pDC->drawElem(*m_pDrawElem);

    m_pHoverMaskPO->disable();
    pickRT->unbindTextures();
}

void PostProcGpuPrim::drawHoverMaskBlur(DisplayContext *pDC, RenderTarget *maskRT,
                                        float sigma, int radius)
{
    if (maskRT == nullptr) return;
    if (!ensureDrawElem(pDC)) return;

    if (m_pHoverBlurPO == nullptr) {
        m_pHoverBlurPO = pDC->loadShaderObject(kHoverBlurDesc);
        if (m_pHoverBlurPO == nullptr) {
            LOG_DPRINTLN("PostProcGpuPrim> ERROR: cannot load hover_blur shader.");
            return;
        }
        m_pHoverBlurPO->initDrawParamsUBO(m_pParams->hoverBlur.size());
    }

    m_pHoverBlurPO->enable();
    maskRT->bindColorTex(0, RT_TU_COLOR);

    m_pParams->hoverBlur.setI("u_size", maskRT->getWidth(), maskRT->getHeight());
    m_pParams->hoverBlur.setF("u_sigma", sigma);
    m_pParams->hoverBlur.setI("u_radius", radius);

    m_pHoverBlurPO->updateDrawParamsUBO(m_pParams->hoverBlur.data(), m_pParams->hoverBlur.size());
    pDC->drawElem(*m_pDrawElem);

    m_pHoverBlurPO->disable();
    maskRT->unbindTextures();
}

void PostProcGpuPrim::drawHoverHighlight(DisplayContext *pDC, RenderTarget *maskRT,
                                         const float fillRGBA[4],
                                         const float edgeInnerRGBA[4],
                                         const float edgeOuterRGBA[4])
{
    if (maskRT == nullptr) return;
    if (!ensureDrawElem(pDC)) return;

    if (m_pHoverPO == nullptr) {
        m_pHoverPO = pDC->loadShaderObject(kHoverDesc);
        if (m_pHoverPO == nullptr) {
            LOG_DPRINTLN("PostProcGpuPrim> ERROR: cannot load hover_hl shader.");
            return;
        }
        m_pHoverPO->initDrawParamsUBO(m_pParams->hover.size());
    }

    m_pHoverPO->enable();
    maskRT->bindColorTex(0, RT_TU_COLOR);

    m_pParams->hover.setF("u_fillColor", fillRGBA[0], fillRGBA[1], fillRGBA[2],
                            fillRGBA[3]);
    m_pParams->hover.setF("u_edgeInner", edgeInnerRGBA[0], edgeInnerRGBA[1],
                            edgeInnerRGBA[2], edgeInnerRGBA[3]);
    m_pParams->hover.setF("u_edgeOuter", edgeOuterRGBA[0], edgeOuterRGBA[1],
                            edgeOuterRGBA[2], edgeOuterRGBA[3]);

    m_pHoverPO->updateDrawParamsUBO(m_pParams->hover.data(), m_pParams->hover.size());
    pDC->drawElem(*m_pDrawElem);

    m_pHoverPO->disable();
    maskRT->unbindTextures();
}

void PostProcGpuPrim::invalidate()
{
    if (m_pDrawElem != nullptr) {
        delete m_pDrawElem;
        m_pDrawElem = nullptr;
    }
    // Shader programs are owned by the shader-object cache (loadShaderObject);
    // not deleted here.
    m_pPO = nullptr;
    m_pCompPO = nullptr;
    m_pGtaoPO = nullptr;
    m_pDenoisePO = nullptr;
    m_pProbeBakePO = nullptr;
    m_pProbeFillPO = nullptr;
    m_pHoverMaskPO = nullptr;
    m_pHoverBlurPO = nullptr;
    m_pHoverPO = nullptr;
    m_pFxaaPO = nullptr;
    m_pSmaaEdgePO = nullptr;
    m_pSmaaWeightPO = nullptr;
    m_pSmaaBlendPO = nullptr;
    m_pJitterComposePO = nullptr;
    m_pVeilAccumPO = nullptr;
    m_pVeilCompositePO = nullptr;

    // SMAA lookup textures are owned here (unlike the cached shader programs).
    if (m_pSmaaAreaTex != nullptr) {
        delete m_pSmaaAreaTex;
        m_pSmaaAreaTex = nullptr;
    }
    if (m_pSmaaSearchTex != nullptr) {
        delete m_pSmaaSearchTex;
        m_pSmaaSearchTex = nullptr;
    }
}
