#pragma once

//
// The methods the addon calls on the JS graphics peer (the worker's
// GfxManager), by name. This list is the C++ side of the contract: the
// TypeScript interface GfxPeer has to have exactly these members
// (gfxManagerContract.test.ts reads this file).
//
// A name is looked up on the peer once (ElecGfxPeer::peerFn), not at every
// call.
//

#define ELEC_PEER_API(X) \
    X(beginPass) \
    X(bindFBOTexture) \
    X(bindTexture) \
    X(clearStencil) \
    X(copyDepth) \
    X(createBuffer) \
    X(createDataTexture) \
    X(createFloatDataTexture) \
    X(createFramebuffer) \
    X(createShader) \
    X(createTexture) \
    X(deleteBuffer) \
    X(deleteFramebuffer) \
    X(deleteShader) \
    X(deleteTexture) \
    X(disableShader) \
    X(drawBuffer) \
    X(enableShader) \
    X(endFrame) \
    X(getCaps) \
    X(initDrawParamsUBO) \
    X(requestReadPixels) \
    X(requestReadPixelsUInt) \
    X(setRenderState) \
    X(setMatrix) \
    X(setUniformF) \
    X(setUniformI) \
    X(setViewport) \
    X(takeReadPixels) \
    X(takeReadPixelsUInt) \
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
