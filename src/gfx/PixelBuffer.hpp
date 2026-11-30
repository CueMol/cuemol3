// -*-Mode: C++;-*-
//
// Pixel buffer object
//

#pragma once

#include "gfx.hpp"

#include <qlib/LString.hpp>

namespace gfx {

using qlib::LString;

class GFX_API PixRep
{
public:
    virtual ~PixRep() {}
    virtual void bind(int texUnit) = 0;
    virtual void unbind() = 0;
};

/// Abstract interface for buffer texture (GL_TEXTURE_BUFFER equivalent).
/// Paired with a CPU-side data holder (e.g., xtal::MapBufTex).
class GFX_API BufTexRep
{
public:
    virtual ~BufTexRep() {}

    /// Allocate GPU buffer and upload data (called on first use or size change).
    virtual void create(size_t sz, const void *data) = 0;

    /// Update GPU buffer in-place (same size as create()).
    virtual void update(size_t sz, const void *data) = 0;

    /// Bind the buffer texture to the given texture unit.
    virtual void bind(int texUnit) = 0;

    /// Unbind the buffer texture.
    virtual void unbind() = 0;
};

class GFX_API PixelBuffer
{
private:
    int m_nWidth;
    int m_nHeight;
    int m_nDepth;
    typedef std::vector<QUE_BYTE> data_t;

    data_t *m_pData;

    /// buffer ID (for impl)
    mutable PixRep *m_pPixRep;

    /// Point of the image placed at the draw position, as fractions of the
    /// width / height: (0,0) is the bottom-left corner, (1,1) the top-right.
    float m_anchorX = 0.0f;
    float m_anchorY = 0.0f;

    /// The text box inside the image (pixels, (0,0) = bottom-left): an image
    /// with an outline / shadow / background around the text is larger than
    /// the text. A negative width / height means the whole image.
    int m_boxX = 0;
    int m_boxY = 0;
    int m_boxW = -1;
    int m_boxH = -1;

public:
    PixelBuffer()
        : m_nWidth(0), m_nHeight(0), m_nDepth(8), m_pData(nullptr), m_pPixRep(nullptr)
    {
    }

    /// copy ctor (deep copy of the pixels; the GPU rep is not shared)
    PixelBuffer(const PixelBuffer &src);

    PixelBuffer &operator=(const PixelBuffer &src);

    ~PixelBuffer();

    PixRep *getRep() const
    {
        return m_pPixRep;
    }
    void setRep(PixRep *p) const
    {
        m_pPixRep = p;
    }

    int getWidth() const
    {
        return m_nWidth;
    }
    int getHeight() const
    {
        return m_nHeight;
    }
    void setAnchor(float x, float y)
    {
        m_anchorX = x;
        m_anchorY = y;
    }
    float getAnchorX() const
    {
        return m_anchorX;
    }
    float getAnchorY() const
    {
        return m_anchorY;
    }

    void setTextBox(int x, int y, int w, int h)
    {
        m_boxX = x;
        m_boxY = y;
        m_boxW = w;
        m_boxH = h;
    }
    int getTextBoxX() const
    {
        return m_boxW < 0 ? 0 : m_boxX;
    }
    int getTextBoxY() const
    {
        return m_boxH < 0 ? 0 : m_boxY;
    }
    int getTextBoxW() const
    {
        return m_boxW < 0 ? m_nWidth : m_boxW;
    }
    int getTextBoxH() const
    {
        return m_boxH < 0 ? m_nHeight : m_boxH;
    }

    /// Set the anchor as a point of the text box (fractions of the text box,
    /// (0,0) = its bottom-left), converted to fractions of the whole image.
    void setAnchorInTextBox(float ax, float ay)
    {
        const float w = float(m_nWidth), h = float(m_nHeight);
        m_anchorX = w > 0.0f ? (float(getTextBoxX()) + ax * float(getTextBoxW())) / w : ax;
        m_anchorY = h > 0.0f ? (float(getTextBoxY()) + ay * float(getTextBoxH())) / h : ay;
    }

    int getDepth() const
    {
        return m_nDepth;
    }

    void setHeight(int aValue)
    {
        m_nHeight = aValue;
    }
    void setWidth(int aValue)
    {
        m_nWidth = aValue;
    }
    void setDepth(int aValue)
    {
        m_nDepth = aValue;
    }

    QUE_BYTE *data()
    {
        if (m_pData == NULL) return NULL;
        return &(m_pData->operator[](0));
    }

    const QUE_BYTE *data() const
    {
        if (m_pData == NULL) return NULL;
        return &(m_pData->operator[](0));
    }

    size_t size() const
    {
        if (m_pData == NULL) return 0;
        return m_pData->size();
    }

    void resize(size_t n);

    QUE_BYTE at(int index) const
    {
        return m_pData->at(index);
    }

    void clear();
};

}  // namespace gfx
