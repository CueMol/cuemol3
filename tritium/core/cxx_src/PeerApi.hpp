#pragma once

//
// The methods the addon calls on the JS graphics peer (the worker's
// GfxManager), by name. This list is the C++ side of the contract: the
// TypeScript interface GfxPeer has to have exactly these members
// (gfxManagerContract.test.ts reads this file).
//
// A name is looked up on the peer once per view (ElecView::peerFn), not at
// every call.
//

#define ELEC_PEER_API(X) \
    X(bindDefaultFramebuffer) \
    X(bindFBOTexture) \
    X(bindFramebuffer) \
    X(bindTexture) \
    X(blitDepthTo) \
    X(blitDepthToDefault) \
    X(clear) \
    X(clearRenderTarget) \
    X(createBuffer) \
    X(createDataTexture) \
    X(createFloatDataTexture) \
    X(createFramebuffer) \
    X(createShader) \
    X(createTexture) \
    X(deleteBuffer) \
    X(deleteFramebuffer) \
    X(deleteTexture) \
    X(disableShader) \
    X(drawBuffer) \
    X(enableShader) \
    X(endFrame) \
    X(initDrawParamsUBO) \
    X(readPixels) \
    X(readPixelsUInt) \
    X(setBlendEnabled) \
    X(setBlendModeAdd) \
    X(setBlendModeVeil) \
    X(setClipCapPass) \
    X(setCullFace) \
    X(setDepthMask) \
    X(setDepthTestEnabled) \
    X(setFrontFace) \
    X(setInvertColorBlend) \
    X(setMatrix) \
    X(setUniformF) \
    X(setUniformI) \
    X(setViewport) \
    X(unbindTexture) \
    X(updateDrawParamsUBO) \
    X(updateFloatDataTexture) \
    X(updateFogUBO) \
    X(updateMatricesUBO)

namespace node_jsbr {

enum class PeerFn {
#define ELEC_PEER_ENUM(name) name,
    ELEC_PEER_API(ELEC_PEER_ENUM)
#undef ELEC_PEER_ENUM
    COUNT
};

/// The name of a peer method, as the JS side spells it.
inline const char *peerFnName(PeerFn fn)
{
    static const char *const names[] = {
#define ELEC_PEER_NAME(name) #name,
        ELEC_PEER_API(ELEC_PEER_NAME)
#undef ELEC_PEER_NAME
    };
    return names[static_cast<int>(fn)];
}

}  // namespace node_jsbr
