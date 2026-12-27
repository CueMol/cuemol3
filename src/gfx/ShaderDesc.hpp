// -*-Mode: C++;-*-
//
//  What a shader program is, said once: its sources and the textures it reads
//

#ifndef GFX_SHADER_DESC_HPP_INCLUDED
#define GFX_SHADER_DESC_HPP_INCLUDED

namespace gfx {

/// One texture a program reads. The slot is where a draw puts the texture
/// (the texture unit, for the OpenGL backends); it is fixed here and not set
/// at each draw.
struct SamplerSlot
{
    /// How the program reads the texture. A backend that describes its
    /// bindings up front (WebGPU) needs this to make the layout.
    enum Kind {
        /// A colour texture read through a sampler (RGBA8, RGBA16F).
        FILTERABLE = 0,
        /// A 32 bit float data texture, read texel by texel (texelFetch).
        UNFILTERABLE,
        /// A depth attachment.
        DEPTH,
        /// An unsigned integer texture (the pick buffer), read texel by texel.
        UINT,
    };

    /// The sampler's name in the GLSL source.
    const char *name;
    int slot;
    Kind kind;
};

/// A program: the name it is cached under, its two sources and its texture
/// slots. Static data, declared next to the primitive that draws with it.
struct ShaderDesc
{
    const char *name;
    const char *vertPath;
    const char *fragPath;
    const SamplerSlot *slots;
    int nSlots;
};

/// The slot of the atom coordinate texture, in every program that reads one.
const int kCoordTexSlot = 0;

}  // namespace gfx

#endif
