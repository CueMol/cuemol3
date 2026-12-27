// -*-Mode: C++;-*-
//
//  A render pass: what the draws go to, and what is there when it starts
//
//  Keep it to C++11, as DisplayContext.hpp (see RenderState.hpp).
//

#ifndef GFX_RENDER_PASS_HPP_INCLUDED
#define GFX_RENDER_PASS_HPP_INCLUDED

#include "DisplayContext.hpp"

namespace gfx {

class RenderTarget;

/// The target of a pass and how it starts. What is not cleared is kept from
/// before the pass.
struct PassDesc
{
    /// nullptr = the screen (the view's own framebuffer)
    RenderTarget *target;
    bool clearColor;
    /// Clear the depth to the far plane.
    bool clearDepth;
    /// The clear value of the colour. The alpha is explicit, so that a capture
    /// can have a transparent background. The other attachments (normal,
    /// material) and an integer target are cleared to 0 = "nothing drawn".
    float color[4];

    explicit PassDesc(RenderTarget *p = nullptr)
        : target(p), clearColor(false), clearDepth(false)
    {
        color[0] = color[1] = color[2] = color[3] = 0.0f;
    }

    /// Start with the colour cleared and the depth kept.
    PassDesc withClearColor(float r, float g, float b, float a) const
    {
        PassDesc d(*this);
        d.clearColor = true;
        d.color[0] = r;
        d.color[1] = g;
        d.color[2] = b;
        d.color[3] = a;
        return d;
    }

    /// Start with the depth cleared and the colour kept.
    PassDesc withClearDepth() const
    {
        PassDesc d(*this);
        d.clearDepth = true;
        return d;
    }

    /// Start with both the colour and the depth cleared.
    PassDesc withClear(float r, float g, float b, float a) const
    {
        PassDesc d(withClearColor(r, g, b, a));
        d.clearDepth = true;
        return d;
    }
};

/// A pass for the time of a scope: it also ends when a renderer throws.
class RenderPass
{
private:
    DisplayContext *m_pdc;

    RenderPass(const RenderPass &);
    RenderPass &operator=(const RenderPass &);

public:
    RenderPass(DisplayContext *pdc, const PassDesc &desc) : m_pdc(pdc)
    {
        m_pdc->beginPass(desc);
    }
    ~RenderPass()
    {
        m_pdc->endPass();
    }
};

}  // namespace gfx

#endif
