// -*-Mode: C++;-*-
//
//  CPK molecular renderer class (version 2)
//

#ifndef CPK2_RENDERER_HPP_INCLUDED
#define CPK2_RENDERER_HPP_INCLUDED

#include "molvis.hpp"
#include <gfx/DrawElem.hpp>
#include <gfx/GpuPrim.hpp>
#include "AtomClipCap.hpp"
#include <gfx/SphereIdxGpuPrim.hpp>

#include <modules/molstr/MolAtomRenderer.hpp>
#include <modules/molstr/CoordTexSupport.hpp>
#include <modules/molstr/ScalarScheme.hpp>

#include <vector>

class CPK2Renderer_wrap;

namespace molvis {

  using namespace molstr;
  using gfx::DisplayContext;

  class MOLVIS_API CPK2Renderer : public MolAtomRenderer,
                                  public molstr::CoordTexSupport
  {
    MC_SCRIPTABLE;
    MC_CLONEABLE;

    friend class ::CPK2Renderer_wrap;

    typedef MolAtomRenderer super_t;

  private:

    double m_vdwr_H;
    double m_vdwr_C;
    double m_vdwr_N;
    double m_vdwr_O;
    double m_vdwr_S;
    double m_vdwr_P;
    double m_vdwr_X;

    /// Atom -> radius. m_vdwr_* are the radii of the atoms it has no value for
    /// (all atoms, with the default scheme).
    ScalarSchemePtr m_pVdwrScheme;

    /// Evaluator of the radius, valid during a drawing pass
    ScalarEvaluator m_vdwrEval;

    /// Detail of mesh rendering
    int m_nDetail;

    int m_nDetailOld;

    bool m_bUseShader;

    bool m_bCheckShaderOK;

    gfx::SphereGpuPrim m_sphGpuPrim;

    // ---- coordinate texture path (direct update) ----

    /// Sphere primitive with texture-fetched positions (used when available)
    gfx::SphereIdxGpuPrim m_sphIdxGpuPrim;

  public:
    /// The pick pass reuses display(): every draw path (coordinate-texture
    /// primitives, the display-list fallback) switches to its pick program
    /// while DisplayContext::isPickDraw() is set.
    void displayPick(DisplayContext *pdc) override { display(pdc); }

  private:
    /// Slab cap of the spheres and cylinders (clip_cap_mode / clip_cap_color)
    AtomClipCap m_clipCap;

  public:
    int getClipCapMode() const { return m_clipCap.m_nMode; }
    void setClipCapMode(int n)
    {
      m_clipCap.m_nMode = n;
      AtomClipCap::redraw(this);
    }
    gfx::ColorPtr getClipCapColor() const { return m_clipCap.m_pColor; }
    void setClipCapColor(const gfx::ColorPtr &pcol)
    {
      m_clipCap.m_pColor = pcol;
      AtomClipCap::redraw(this);
    }


    CPK2Renderer();
    ~CPK2Renderer() override;

    const char *getTypeName() const override;

    // /// override to initialize the shader
    // virtual void setSceneID(qlib::uid_t nid);

    /// cleanup the shaders
    void unloading() override;

    //////////////////////////////////////////////////////

    void display(DisplayContext *pdc) override;

    void invalidateDisplayCache() override;

    void objectChanged(qsys::ObjectEvent &ev) override;

    void collectOccluderBounds(std::vector<qlib::Vector4D> &out) const override;

    //////////////////////////////////////////////////////

    bool isRendBond() const override;

    void beginRend(DisplayContext *pdl) override;
    void endRend(DisplayContext *pdl) override;

    void rendAtom(DisplayContext *pdl, MolAtomPtr pAtom, bool fbonded) override;
    void rendBond(DisplayContext *pdl, MolAtomPtr pAtom1, MolAtomPtr pAtom2, MolBond *pMB) override;

    //////////////////////////////////////////////////////
    // properties

    void propChanged(qlib::LPropEvent &ev) override;

    int getDetail() const { return m_nDetail; }
    void setDetail(int n) { m_nDetail = n; }

    ScalarSchemePtr getVdwrScheme() const { return m_pVdwrScheme; }
    void setVdwrScheme(const ScalarSchemePtr &p) { m_pVdwrScheme = p; }

  private:
    /// Start an evaluator of the radius (m_vdwrEval for the drawing passes)
    void startVdwrEval(ScalarEvaluator &eval, const MolCoordPtr &pMol);

    double getVdWRadius(const MolAtomPtr &pAtom) const { return m_vdwrEval.getValue(pAtom); }

    ///////////////////////////////////
    // VBO Rendering implementation

    /// cached vertex array/VBO
    // gfx::AbstDrawElem *m_pDrawElem;

    // void renderVBOImpl();

  private:
    ///////////////////////////////////
    // shader rendering implementations

    void renderShaderImpl(DisplayContext *pdc);

    ///////////////////////////////////
    // coordinate texture (direct update) implementations

    /// Build the immutable VBO (index/radius/colour) and the coordinate texture.
    /// Falls back (the mixin stops being usable) when the backend cannot provide a
    /// float data texture.
    void renderCoordTexImpl(DisplayContext *pdc);

    /// Re-gather atom positions into the coordinate texture. Only positions are
    /// touched; the VBO stays as is. Called from display() when the mixin is dirty.
    bool updateCoordTex();

  private:
    int m_nGlRendMode;

  public:
    static constexpr int REND_DEFAULT=0;
    static constexpr int REND_SHADER=1;
    static constexpr int REND_VBO=0;
    static constexpr int REND_GLU=0;

    int getGLRenderMode() const { return m_nGlRendMode; }
    void setGLRenderMode(int n) { m_nGlRendMode = n; } 
  };

}

#endif

