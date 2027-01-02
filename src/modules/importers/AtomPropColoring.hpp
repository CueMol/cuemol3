// -*-Mode: C++;-*-
//
//  Coloring by a numeric atom property
//

#ifndef ATOM_PROP_COLORING_HPP_
#define ATOM_PROP_COLORING_HPP_

#include "importers.hpp"

#include <gfx/AbstractColor.hpp>
#include <qlib/mcutils.hpp>
#include <qsys/MultiGradient.hpp>

#include <modules/molstr/ColoringScheme.hpp>

class AtomPropColoring_wrap;

namespace importers {

  using molstr::MolAtomPtr;

  /// The counterpart of BfacColoring for an atom property of any name, which
  /// unlike a B-factor some atoms may not have: they get no color from here
  /// (the renderer's defaultcolor shows) and do not count for the range.
  class IMPORTERS_API AtomPropColoring : public molstr::ColoringScheme
  {
    MC_SCRIPTABLE;
    MC_CLONEABLE;

    friend class ::AtomPropColoring_wrap;

  public:
    /// Where the range of the property is taken from
    enum {
      APC_AUTO_NONE = 0,  ///< lowpar / highpar
      APC_AUTO_MOL = 1,   ///< all atoms of the molecule
      APC_AUTO_REND = 2,  ///< the atoms the renderer draws
    };

  private:
    LString m_propname;
    int m_nAuto;
    gfx::ColorPtr m_colLow;
    gfx::ColorPtr m_colHigh;
    double m_parLow;
    double m_parHigh;

    /// Colors the atoms when it has two nodes or more (absolute values)
    qsys::MultiGradientPtr m_pGrad;

    /// Range of the property in the current pass (automatic range)
    double m_dAutoLo = 0.0;
    double m_dAutoHi = 0.0;

  protected:
    /// Pass the root and the dotted name on to multi_grad
    void parentDataChanged() override;

  public:
    AtomPropColoring();
    AtomPropColoring(const AtomPropColoring &r);
    ~AtomPropColoring() override;

    bool start(molstr::MolCoordPtr pMol, qsys::Renderer *pRend) override;

    /// False for an atom without the property
    bool getAtomColor(MolAtomPtr pAtom, gfx::ColorPtr &color) override;

    qsys::MultiGradientPtr getMultiGrad() const { return m_pGrad; }
  };

}

#endif
