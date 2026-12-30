// -*-Mode: C++;-*-
//
//  Ball & Stick model renderer class
//

#ifndef BALL_STICK_RENDERER_HPP_INCLUDED
#define BALL_STICK_RENDERER_HPP_INCLUDED

#include "molvis.hpp"
#include <modules/molstr/MolAtomRenderer.hpp>
#include <modules/molstr/CoordTexSupport.hpp>
#include <modules/molstr/ScalarScheme.hpp>
#include <gfx/GpuPrim.hpp>
#include "AtomClipCap.hpp"
#include <gfx/SphereIdxGpuPrim.hpp>
#include <gfx/CylinderIdxGpuPrim.hpp>

#include <memory>
#include <vector>
#include <unordered_map>

namespace molstr { class MolCoord; }

class BallStickRenderer_wrap;

namespace molvis {

  class TubeMeshBuilder;

  using namespace molstr;
  using gfx::DisplayContext;

  class MOLVIS_API BallStickRenderer : public MolAtomRenderer,
                                       public molstr::CoordTexSupport
  {
    MC_SCRIPTABLE;
    MC_CLONEABLE;

    friend class ::BallStickRenderer_wrap;

    typedef MolAtomRenderer super_t;

  private:

    /////////////
    // Properties

    double m_bondw;

    double m_sphr;

    /// Atom -> sphere radius. m_sphr is the radius of the atoms it has no
    /// value for (all atoms, with the default scheme).
    ScalarSchemePtr m_pSphrScheme;

    int m_nDetail;

    double m_tickness;

    bool m_fRing;

    gfx::ColorPtr m_ringcol;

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


    double getSphr() const { return m_sphr; }
    void setSphr(double s) { m_sphr = s; }

    ScalarSchemePtr getSphrScheme() const { return m_pSphrScheme; }
    void setSphrScheme(const ScalarSchemePtr &p) { m_pSphrScheme = p; }

    double getBondw() const { return m_bondw; }
    void setBondw(double s) { m_bondw = s; }

    int getDetail() const { return m_nDetail; }
    void setDetail(int n) { m_nDetail = n; }

    bool isShowRing() const { return m_fRing; }
    void setShowRing(bool b) { m_fRing = b; }

    void setRingColor(const gfx::ColorPtr &col) { m_ringcol = col; }

    double getRingThick() const { return m_tickness; }
    void setRingThick(double s) { m_tickness = s; }

    /// Ring plates drawn by another renderer (NARenderer): mark an atom as a
    /// ring member candidate (no-op unless rings are shown) ...
    void collectRingAtom(int aid) { checkRing(aid); }

    /// ... and draw the plates of the rings whose members were all collected,
    /// clearing the collection.
    void drawCollectedRings(TubeMeshBuilder *pmb);

    /// Forget the plates recorded for the slab cap (drawRingImpl records
    /// every plate it draws; a renderer that draws plates through this one
    /// clears them when it starts a build)
    void clearRingCaps() { m_ringCaps.clear(); }

  private:
    /// Valence-Bond drawing mode
    int m_nVBMode;

  public:
    static const int VBMODE_OFF = 0;
    static const int VBMODE_TYPE1 = 1;

    int getVBMode() const { return m_nVBMode; }
    void setVBMode(int n) { m_nVBMode = n; }

    /////////////
    // workarea

    std::set<int> m_atoms;
    int m_nDetailOld;

  private:
    /// Evaluator of the sphere radius, valid during a drawing pass
    ScalarEvaluator m_sphrEval;

    void startSphrEval(const MolCoordPtr &pMol);

  protected:
    /// Sphere radius of an atom (between beginRend() and endRend())
    double getAtomRadius(const MolAtomPtr &pAtom) const { return m_sphrEval.getValue(pAtom); }

  public:
    BallStickRenderer();
    ~BallStickRenderer() override;

    const char *getTypeName() const override;

    //////////////////////////////////////////////////////

    void display(DisplayContext *pdc) override;

    void invalidateDisplayCache() override;

    void objectChanged(qsys::ObjectEvent &ev) override;

    //////////////////////////////////////////////////////

    void preRender(DisplayContext *pdc) override;
    void postRender(DisplayContext *pdc) override;

    bool isRendBond() const override;
    void beginRend(DisplayContext *pdl) override;
    void endRend(DisplayContext *pdl) override;
    void rendAtom(DisplayContext *pdl, MolAtomPtr pAtom, bool fbonded) override;
    void rendBond(DisplayContext *pdl, MolAtomPtr pAtom1, MolAtomPtr pAtom2, MolBond *pMB) override;

    //////////////////////////////////////////////////////

    void propChanged(qlib::LPropEvent &ev) override;

    //////////////////////////////////////////////////////

  private:
    void drawInterAtomLine(MolAtomPtr pAtom1, MolAtomPtr pAtom2,
                           DisplayContext *pdl);

    void drawVBondType1(MolAtomPtr pAtom1, MolAtomPtr pAtom2,
                        MolBond *pMB, DisplayContext *pdl);

    void drawRings(TubeMeshBuilder *pmb);
    void drawRingImpl(const std::list<int> atoms, TubeMeshBuilder *pmb);

    bool m_bDrawRingOnly;

    /// A ring plate as a closed prism, kept for its slab cap: the polygon
    /// moved by +dv (top) and by -dv (bottom), in the model coordinates
    struct RingCap
    {
      std::vector<qlib::Vector4D> top, bot;
      gfx::ColorPtr col;
    };
    /// The plates of the display list built last (filled by drawRingImpl)
    std::vector<RingCap> m_ringCaps;

    /// Cap of the ring plates: the plates that cross the cap plane are
    /// counted as closed prisms, one count mesh per colour
    gfx::ClipCapPrim m_ringCapPrim;
    struct CountPrims
    {
      std::vector<std::unique_ptr<gfx::TrigGpuPrim>> v;
      CountPrims() = default;
      // a copy of the renderer builds its own meshes
      CountPrims(const CountPrims &) {}
      CountPrims &operator=(const CountPrims &) { v.clear(); return *this; }
    };
    CountPrims m_ringCountPrims;

    void drawRingCaps(DisplayContext *pdc);

    /// The plates for a file context that draws the cap itself (umbreon)
    void exportRingCaps(DisplayContext *pdc);

    /// Grid spacing (angstrom) of the exported cap colours when the plates
    /// differ in colour
    static constexpr double RING_CAP_GRID = 0.2;

  protected:
    void checkRing(int aid) {
      if (m_fRing)
        m_atoms.insert(aid);
    }

    //////////////////////////
    // Shader-based implementations using GpuPrim

  private:
    bool m_bUseShader;
    bool m_bCheckShaderOK;

    gfx::SphereGpuPrim *m_pSphGpuPrim;
    gfx::CylinderGpuPrim *m_pCylGpuPrim;

    void renderShaderImpl(DisplayContext *pdc);

    //////////////////////////
    // coordinate texture path (direct update)


    /// Ball / stick primitives with texture-fetched positions (shared texture)
    gfx::SphereIdxGpuPrim m_sphIdxGpuPrim;
    gfx::CylinderIdxGpuPrim m_cylIdxGpuPrim;


    void renderCoordTexImpl(DisplayContext *pdc);
    bool updateCoordTex();

  private:
    int m_nGlRendMode;

  public:
    static const int REND_DEFAULT=0;
    static const int REND_SHADER=1;
    static const int REND_VBO=2;
    static const int REND_GLU=3;

    int getGLRenderMode() const { return m_nGlRendMode; }
    void setGLRenderMode(int n) { m_nGlRendMode = n; }

  };

}

#endif
