// -*-Mode: C++;-*-
//
// Image scene output class
//

#ifndef IMG_SCENE_EXPORTER_HPP_INCLUDED_
#define IMG_SCENE_EXPORTER_HPP_INCLUDED_

#include "render.hpp"

#include <qsys/SceneExporter.hpp>
#include <qlib/mcutils.hpp>

class ImgSceneExporter_wrap;

namespace qlib {
  class FileOutStream;
}

namespace render {

  class RENDER_API ImgSceneExporter : public qsys::SceneExporter
  {
    MC_SCRIPTABLE;

    friend class ::ImgSceneExporter_wrap;
    typedef qsys::SceneExporter super_t;

  private:

    /// Image width
    int m_nWidth;

    /// Image height
    int m_nHeight;

    /// Resolution in DPI unit
    double m_dResDPI;

    /// Use RGBA pixel format
    bool m_bUseAlpha;

    /// Export a depth visualization (grayscale) instead of the rendered color
    bool m_bUseDepth;

    /// Draw the selection highlight (*selection renderers) into the image
    bool m_bShowSel = true;

    /// Antialiasing option
    int m_nAAOpt;

    /// line counter
    int m_nIter;

    qlib::FileOutStream *m_pfos;

    /// Between beginWrite() and endWrite(): the off-screen view that holds
    /// the image, and the ticket of its read-back.
    qsys::View *m_pImgView = nullptr;
    int m_nReadTicket = 0;

  public:
    ImgSceneExporter();
    ~ImgSceneExporter() override;

    /// write to the stream
    void write() override;

    /// write() in two steps, for a host whose backend delivers the image
    /// only after the caller has returned to its event loop (WebGPU): draw
    /// the scene off screen and ask for the image; then, once the host says
    /// its read-backs have arrived, take it, encode it to the file and clean
    /// up. endWrite() must follow every beginWrite() that returned, also
    /// after a failure in between: it releases the off-screen view.
    void beginWrite();
    void endWrite();

    /////////////////////////////////

    /// Get name of the writer
    const char *getName() const override;

    /// Get file-type description
    const char *getTypeDescr() const override;

    /// Get file extension
    const char *getFileExt() const override;

    ////////////////////////////////////////

    virtual int prepare(const char *filename);
    virtual bool request(int &posx, int &posy, int &width, int &height);
    virtual void writeData(const char *pbuf, int nsize);
    virtual void completed();

    ////////////////////////////////////////

    double getResDPI() const { return m_dResDPI; }
    void setResDPI(double val) { m_dResDPI = val; }

    bool getUseAlpha() const { return m_bUseAlpha; }
    void setUseAlpha(bool val) { m_bUseAlpha = val; }

    bool getUseDepth() const { return m_bUseDepth; }
    void setUseDepth(bool val) { m_bUseDepth = val; }

    bool getShowSel() const { return m_bShowSel; }
    void setShowSel(bool val) { m_bShowSel = val; }

    int getWidth() const { return m_nWidth; }
    int getHeight() const { return m_nHeight; }
    int getAAOpt() const { return m_nAAOpt; }

    void setWidth(int n) { m_nWidth = n; }
    void setHeight(int n) { m_nHeight = n; }
    void setAAOpt(int n) { m_nAAOpt = n; }

    qlib::OutStream *getOutStream() const;

  };

}

#endif

