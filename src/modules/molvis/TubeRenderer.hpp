// -*-Mode: C++;-*-
//
//  Backbone tube renderer
//

#ifndef TUBE_RENDERER_HPP_INCLUDED
#define TUBE_RENDERER_HPP_INCLUDED

#include "molvis.hpp"

#include "SplineRenderer.hpp"
#include "TubeSection.hpp"
#include "SplineTubeRenderer.hpp"
#include <modules/molstr/ScalarScheme.hpp>

#include <unordered_map>

namespace molvis {

  using molstr::ScalarScheme;
  using molstr::ScalarSchemePtr;

  class TubeRenderer : public SplineTubeRenderer
  {
    MC_SCRIPTABLE;
    MC_CLONEABLE;

  private:

    typedef SplineTubeRenderer super_t;

    /// Tube section data
    TubeSectionPtr m_pts;

    //////////////////////////////////////////////////////

  public:
    TubeRenderer();
    ~TubeRenderer() override;

    // virtual Renderer *create();

    const char *getTypeName() const override;

    void preRender(DisplayContext *pdc) override;

    //////////////////////////////////////////////////////

    void beginRend(DisplayContext *pdl) override;

    // virtual void endSegment(DisplayCommand *pdl, MolResidue *pRes);
    // virtual void display(DisplayContext *pdc);
    // virtual void rendHitResid(DisplayCommand *phl, MolResidue *pRes);

    //////////////////////////////////////////////////////

    /// Draw one segment to pmb (see SplineTubeRenderer).
    /// Uses no renderer state, so segments can be drawn concurrently.
    void renderSplineTo(TubeMeshBuilder *pmb, SplineCoeff *pCoeff,
                        const MolResiduePtr &pStartRes, double fstart,
                        const MolResiduePtr &pEndRes, double fend) override;

    ////////////////////////////////////////////
    // property handling

    void propChanged(qlib::LPropEvent &ev) override;


    TubeSectionPtr getTubeSection() const {
      return m_pts;
    }

    //void setTubeSection(TubeSectionPtr pts) {
    //m_pts = pts;
    //}

    void setWidth(double f) {
      m_pts->setWidth(f);
    }

    double getWidth() const {
      return m_pts->getWidth();
    }

    void setTuber(double f) {
      m_pts->setTuber(f);
    }

    ///////////////////////////////

  private:
    /// Width per pivot atom. The numeric properties (section.width, putty_*)
    /// decide the atoms it has no value for (all atoms, with the default
    /// scheme).
    ScalarSchemePtr m_pWidthScheme;

    /// Scheme made from the numeric properties
    ScalarSchemePtr createNumericScheme() const;

    /// Width of the tube at each pivot atom (by atom ID), made by beginRend().
    /// The parallel coordinate update only looks it up: a scheme cannot be
    /// evaluated there (smart pointers, selections).
    std::unordered_map<int, double> m_widthTab;

    void setupWidthTable();

    /// Width at a drawing point, interpolated between the residues
    double getWidthAt(double par, SplineCoeff *pCoeff) const;

  public:
    ScalarSchemePtr getWidthScheme() const { return m_pWidthScheme; }
    void setWidthScheme(const ScalarSchemePtr &p) { m_pWidthScheme = p; }

    ///////////////////////////////

  private:
    int m_nPuttyMode;

  public:
    static const int TBR_PUTTY_OFF = 0;
    static const int TBR_PUTTY_SCALE1 = 1;
    static const int TBR_PUTTY_LINEAR1 = 2;

    void setPuttyMode(int nmode) {
      m_nPuttyMode = nmode;
      invalidateDisplayCache();
    }
    int getPuttyMode() const { return m_nPuttyMode; }

    ///////////////////////////////

  private:
    int m_nPuttyTgt;

  public:
    static const int TBR_PUTTY_BFAC = 1;
    static const int TBR_PUTTY_OCC = 2;

    void setPuttyTgt(int ntgt) {
      m_nPuttyTgt = ntgt;
      invalidateDisplayCache();
    }
    int getPuttyTgt() const { return m_nPuttyTgt; }

    ///////////////////////////////

  private:
    double m_dPuttyScl;
    double m_dPuttyLoScl;

  public:
    void setPuttyHiScl(double d) {
      m_dPuttyScl = d;
      invalidateDisplayCache();
    }
    double getPuttyHiScl() const { return m_dPuttyScl; }

    void setPuttyLoScl(double d) {
      m_dPuttyLoScl = d;
      invalidateDisplayCache();
    }
    double getPuttyLoScl() const { return m_dPuttyLoScl; }

  };

} // namespace molvis

#endif

