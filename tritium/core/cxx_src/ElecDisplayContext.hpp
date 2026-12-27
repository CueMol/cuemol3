#pragma once

#include <qsys/GUIDisplayContext.hpp>

namespace gfx {
class ShaderObject;
class RenderTarget;
class DataTexture;
class FloatDataTexture;
}  // namespace gfx

namespace node_jsbr {

class ElecView;

class ElecDisplayContext : public qsys::GUIDisplayContext
{
private:
    using super_t = qsys::GUIDisplayContext;

    /// Target View
    ElecView *m_pView;

public:
    ElecDisplayContext() : m_pView(nullptr)
    {
    }
    virtual ~ElecDisplayContext();

    void init(ElecView *pView);

    virtual void clearStencil() override;
    virtual bool hasClipCapPass() const override { return true; }

protected:
    virtual void applyRenderState(const gfx::RenderState &st) override;
    /// The end of a pass is not told to the WebGL2 peer: it has nothing to do
    /// there, as the next pass binds its own target.
    virtual void applyBeginPass(const gfx::PassDesc &desc) override;

public:
    virtual void copyDepth(gfx::RenderTarget *pSrc, gfx::RenderTarget *pDst) override;

    // Pure virtual overrides
    virtual bool setCurrent() override;
    virtual bool isCurrent() const override;

    // Shader/buffer object creation
    virtual gfx::ShaderObject *createShaderObject(const LString &name,
                                                  const LString &vert_path,
                                                  const LString &frag_path) override;

    virtual gfx::BufTexRep *createBufTexRep() override;

    virtual gfx::VBORep *createVBORep(const gfx::AbstDrawAttrs &ada) override;

    virtual gfx::PixRep *createPixRep(const gfx::PixelBuffer &pixbuf) override;

    virtual gfx::RenderTarget *createRenderTarget(int w, int h, int flags) override;

    /// Create an immutable lookup texture from CPU bytes (SMAA AreaTex/SearchTex).
    virtual gfx::DataTexture *createDataTexture(int w, int h, int ncomp, bool linear,
                                                const void *data) override;

    /// Load a lookup texture from a raw byte file (path resolved like shaders).
    virtual gfx::DataTexture *createDataTextureFromFile(const LString &path, int w,
                                                        int h, int ncomp,
                                                        bool linear) override;

    /// Create a mutable float data texture (per-atom coordinate lookup).
    virtual gfx::FloatDataTexture *createFloatDataTexture() override;

    /// Allocate vertex/index buffers in V8 cage memory so the C++ side
    /// can write directly into them via qlib::Array::refer(), and the
    /// JS side can hand the same backing store to gl.bufferData
    /// without any C++ to V8 memcpy.
    virtual void allocBuffer(gfx::AbstDrawAttrs &ada, int nvert, int nind) override;

    /// allocBuffer() takes one V8 ArrayBuffer per buffer. In the renderer's
    /// worker of Electron 42 an ArrayBuffer of 2 GiB - 2 MiB is allocated and
    /// one of 2 GiB - 1 byte fails (PartitionAlloc's single-allocation limit;
    /// probed on macOS / M4, 2026-10-21). Keep a margin below that.
    virtual size_t getMaxBufferBytes() const override
    {
        return (size_t(2) << 30) - (size_t(64) << 20);
    }
};

}  // namespace node_jsbr
