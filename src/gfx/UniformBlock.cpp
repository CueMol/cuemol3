// -*-Mode: C++;-*-
//
//  The values of one uniform block, laid out as std140 lays them out
//

#include <common.h>

#include "UniformBlock.hpp"

#include <cstring>

using namespace gfx;

namespace {

struct TypeInfo
{
    int align;
    int size;
    int ncomp;
    bool isInt;
};

// std140: alignment, size, component count
TypeInfo infoOf(UniformBlock::Type t)
{
    switch (t) {
        case UniformBlock::FLOAT: return {4, 4, 1, false};
        case UniformBlock::INT: return {4, 4, 1, true};
        case UniformBlock::VEC2: return {8, 8, 2, false};
        case UniformBlock::VEC3: return {16, 12, 3, false};
        case UniformBlock::VEC4: return {16, 16, 4, false};
        case UniformBlock::IVEC2: return {8, 8, 2, true};
        case UniformBlock::IVEC3: return {16, 12, 3, true};
        case UniformBlock::IVEC4: return {16, 16, 4, true};
        case UniformBlock::MAT4: return {16, 64, 16, false};
    }
    return {4, 4, 1, false};
}

int roundUp(int n, int align)
{
    return (n + align - 1) / align * align;
}

}  // namespace

UniformBlock::UniformBlock(const Member *pMembers, int nMembers)
{
    int off = 0;
    for (int i = 0; i < nMembers; ++i) {
        const Member &m = pMembers[i];
        TypeInfo ti = infoOf(m.type);
        int align = ti.align;
        int stride = ti.size;
        if (m.count > 0) {
            // An array: every element is aligned and padded to 16 bytes.
            align = 16;
            stride = roundUp(ti.size, 16);
        }
        off = roundUp(off, align);
        Entry e;
        e.name = m.name;
        e.type = m.type;
        e.count = m.count;
        e.offset = off;
        e.stride = stride;
        m_members.push_back(e);
        off += stride * (m.count > 0 ? m.count : 1);
    }
    m_data.assign(size_t(roundUp(off, 16)), 0);
}

int UniformBlock::offsetOf(const char *name) const
{
    for (const Entry &e : m_members)
        if (e.name == name) return e.offset;
    return -1;
}

const UniformBlock::Entry *UniformBlock::find(const char *name, int ncomp, bool isInt) const
{
    for (const Entry &e : m_members) {
        if (e.name != name) continue;
        const TypeInfo ti = infoOf(e.type);
        if (ti.ncomp == ncomp && ti.isInt == isInt) return &e;
        LOG_DPRINTLN("UniformBlock> ERROR: member %s is set as another type.", name);
        return nullptr;
    }
    LOG_DPRINTLN("UniformBlock> ERROR: no member named %s.", name);
    return nullptr;
}

void UniformBlock::put(const char *name, int ncomp, bool isInt, const void *src)
{
    const Entry *e = find(name, ncomp, isInt);
    if (e != nullptr) std::memcpy(&m_data[e->offset], src, size_t(ncomp) * 4);
}

void UniformBlock::setF(const char *name, float v)
{
    put(name, 1, false, &v);
}

void UniformBlock::setF(const char *name, float x, float y)
{
    const float v[2] = {x, y};
    put(name, 2, false, v);
}

void UniformBlock::setF(const char *name, float x, float y, float z)
{
    const float v[3] = {x, y, z};
    put(name, 3, false, v);
}

void UniformBlock::setF(const char *name, float x, float y, float z, float w)
{
    const float v[4] = {x, y, z, w};
    put(name, 4, false, v);
}

void UniformBlock::setI(const char *name, int v)
{
    put(name, 1, true, &v);
}

void UniformBlock::setI(const char *name, int x, int y)
{
    const int v[2] = {x, y};
    put(name, 2, true, v);
}

void UniformBlock::setI(const char *name, int x, int y, int z)
{
    const int v[3] = {x, y, z};
    put(name, 3, true, v);
}

void UniformBlock::setM(const char *name, const qlib::Matrix4D &m)
{
    // Column-major, as GLSL reads a mat4 (and as ShaderObject::setMatrix sent it).
    float v[16];
    for (int i = 0; i < 16; ++i) v[i] = float(m.ai(i + 1));
    put(name, 16, false, v);
}
