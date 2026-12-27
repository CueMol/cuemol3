// -*-Mode: C++;-*-
//
//  The values of one uniform block, laid out as std140 lays them out
//

#ifndef GFX_UNIFORM_BLOCK_HPP_INCLUDED
#define GFX_UNIFORM_BLOCK_HPP_INCLUDED

#include "gfx.hpp"

#include <cstddef>
#include <string>
#include <vector>

#include <qlib/Matrix4D.hpp>

namespace gfx {

///
///  The CPU side of a shader's uniform block: the members are declared once,
///  in the order and with the types the GLSL block declares them, and set by
///  name; the bytes are then uploaded in one piece
///  (ShaderObject::updateDrawParamsUBO).
///
///  This is how a program takes its parameters. A uniform set one at a time
///  by name (ShaderObject::setUniform) exists only in OpenGL; a block of
///  bytes is what every backend can take.
///
///  The layout is std140's, for the member types below. The declaration has
///  to match the GLSL block member for member: a mismatch does not fail, it
///  draws with the wrong values (test_uniformblock.cpp holds the blocks of
///  the post-process programs to their shaders).
///
class GFX_API UniformBlock
{
public:
    enum Type { FLOAT, INT, VEC2, VEC3, VEC4, IVEC2, IVEC3, IVEC4, MAT4 };

    struct Member
    {
        const char *name;
        Type type;
        /// Number of elements of an array member; 0 for a member that is not one.
        int count;
    };

    UniformBlock(const Member *pMembers, int nMembers);

    /// Set a member by name: setF a float or a float vector, setI an int or
    /// an int vector, setM a mat4. A name the block does not have, or a
    /// member of another type, is an error in the caller and is logged.
    void setF(const char *name, float v);
    void setF(const char *name, float x, float y);
    void setF(const char *name, float x, float y, float z);
    void setF(const char *name, float x, float y, float z, float w);
    void setI(const char *name, int v);
    void setI(const char *name, int x, int y);
    void setI(const char *name, int x, int y, int z);
    void setM(const char *name, const qlib::Matrix4D &m);

    const void *data() const
    {
        return m_data.data();
    }

    /// Byte size of the block (a multiple of 16).
    size_t size() const
    {
        return m_data.size();
    }

    /// Byte offset of a member, or -1 when the block has none of that name.
    int offsetOf(const char *name) const;

    int memberCount() const
    {
        return int(m_members.size());
    }

    const char *memberName(int i) const
    {
        return m_members[i].name.c_str();
    }

    Type memberType(int i) const
    {
        return m_members[i].type;
    }

private:
    struct Entry
    {
        std::string name;
        Type type;
        int count;
        int offset;
        int stride;
    };

    /// The member, checked to hold ncomp floats (or ints); nullptr if not.
    const Entry *find(const char *name, int ncomp, bool isInt) const;
    void put(const char *name, int ncomp, bool isInt, const void *src);

    std::vector<Entry> m_members;
    std::vector<unsigned char> m_data;
};

}  // namespace gfx

#endif
