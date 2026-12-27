//
// Electron shader object implementation for Node.js bridge
//

#pragma once

#include <gfx/ShaderObject.hpp>

#include "ElecGfxPeer.hpp"
#include <qlib/MapTable.hpp>

#include <map>
#include <string>
#include <vector>

namespace node_jsbr {

class EcShaderObject : public gfx::ShaderObject
{
private:
    using super_t = gfx::ShaderObject;
    /// The peer the program lives on (the field keeps its old name).
    ElecGfxPeerPtr m_pView;
    /// The program was made (or found) on the peer and is counted there.
    bool m_bRetained = false;

    /// To make the program again after the peer has lost its device: the
    /// peer's device count it was made at (ElecGfxPeer::epoch()), its source
    /// files, the size of its block buffer and its integer uniforms.
    int m_nEpoch = -1;
    qlib::MapTable<qlib::LString> m_files;
    size_t m_nUboSize = 0;
    std::map<std::string, std::vector<int>> m_intUniforms;

    qlib::LString loadFile(const qlib::LString &filename);

public:
    explicit EcShaderObject(const ElecGfxPeerPtr &pPeer) : m_pView(pPeer) {}
    virtual ~EcShaderObject();

    virtual bool loadShaders(const qlib::MapTable<qlib::LString> &name) override;

    virtual void enable() override;

    virtual void disable() override;

    // Stub implementations for unused pure virtuals
    virtual void setUniform(const qlib::LString &, int) override;
    virtual void setUniform(const qlib::LString &, int, int) override;
    virtual void setUniform(const qlib::LString &, int, int, int) override;
    virtual void setUniform(const qlib::LString &, int, int, int, int) override;

    virtual void setUniformF(const qlib::LString &, float) override;
    virtual void setUniformF(const qlib::LString &, float, float) override;
    virtual void setUniformF(const qlib::LString &, float, float, float) override;
    virtual void setUniformF(const qlib::LString &, float, float, float, float) override;

    virtual void setMatrix(const qlib::LString &, const qlib::Matrix4D &) override;
    virtual void setMatrix(const qlib::LString &, const qlib::Matrix3D &) override;

    virtual int getAttribLocation(const char *) override;

    virtual void setupViewport(gfx::DisplayContext *pdc) override;
    virtual void updateMatricesUBO(const void *data, size_t size) override;
    virtual void updateFogUBO(const void *data, size_t size) override;
    virtual void initDrawParamsUBO(size_t size) override;
    virtual void updateDrawParamsUBO(const void *data, size_t size) override;
};

}  // namespace node_jsbr
