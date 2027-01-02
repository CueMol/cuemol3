// -*-Mode: C++;-*-
//
//  Coloring by a numeric atom property
//

#include <common.h>

#include "AtomPropColoring.hpp"

#include <cmath>

#include <gfx/GradientColor.hpp>
#include <gfx/SolidColor.hpp>

#include <modules/molstr/AtomIterator.hpp>
#include <modules/molstr/MolAtom.hpp>
#include <modules/molstr/MolCoord.hpp>
#include <modules/molstr/MolRenderer.hpp>

using namespace importers;

AtomPropColoring::AtomPropColoring()
{
  resetAllProps();
  m_pGrad = qsys::MultiGradientPtr(MB_NEW qsys::MultiGradient());
  setupParentData("multi_grad");
}

AtomPropColoring::AtomPropColoring(const AtomPropColoring &r)
     : molstr::ColoringScheme(r), m_propname(r.m_propname), m_nAuto(r.m_nAuto),
       m_colLow(r.m_colLow), m_colHigh(r.m_colHigh),
       m_parLow(r.m_parLow), m_parHigh(r.m_parHigh)
{
  // A copy owns its nodes: editing one coloring must not change another.
  m_pGrad = qsys::MultiGradientPtr(MB_NEW qsys::MultiGradient());
  m_pGrad->copyFromImpl(r.m_pGrad.get());
  setupParentData("multi_grad");
}

AtomPropColoring::~AtomPropColoring() {}

void AtomPropColoring::parentDataChanged()
{
  setupParentData("multi_grad");
}

bool AtomPropColoring::start(molstr::MolCoordPtr pMol, qsys::Renderer *pRend)
{
  if (m_nAuto == APC_AUTO_NONE) return true;

  m_dAutoLo = m_dAutoHi = 0.0;
  if (pMol.isnull()) return false;

  molstr::SelectionPtr pSel;
  molstr::MolRenderer *pMolRend = dynamic_cast<molstr::MolRenderer *>(pRend);
  if (pMolRend != NULL && m_nAuto == APC_AUTO_REND)
    pSel = pMolRend->getSelection();

  bool bFirst = true;
  molstr::AtomIterator iter(pMol, pSel);
  for (iter.first(); iter.hasMore(); iter.next()) {
    double val;
    if (!iter.get()->getAtomPropNumber(m_propname, val) || !std::isfinite(val)) continue;
    m_dAutoLo = bFirst ? val : qlib::min(m_dAutoLo, val);
    m_dAutoHi = bFirst ? val : qlib::max(m_dAutoHi, val);
    bFirst = false;
  }
  return true;
}

bool AtomPropColoring::getAtomColor(MolAtomPtr pAtom, gfx::ColorPtr &col)
{
  if (m_propname.isEmpty()) {
    // A scene saved before the class had properties, with a molecule of a
    // PyMOL session: the atoms carry their color code.
    qlib::LVariant var;
    if (!pAtom->getAtomProp("col", var) || !var.isInt()) return false;
    col = gfx::ColorPtr(MB_NEW gfx::SolidColor(var.getIntValue()));
    return true;
  }

  double par;
  if (!pAtom->getAtomPropNumber(m_propname, par) || std::isnan(par)) return false;

  if (m_pGrad->getSize() >= 2) {
    col = m_pGrad->getColor(par);
    return true;
  }

  const bool bAuto = (m_nAuto != APC_AUTO_NONE);
  const double lo = bAuto ? m_dAutoLo : m_parLow;
  const double hi = bAuto ? m_dAutoHi : m_parHigh;
  if (par < lo)
    col = m_colLow;
  else if (par > hi)
    col = m_colHigh;
  else {
    const double ratio = (hi <= lo) ? 1.0 : (par - lo) / (hi - lo);
    col = gfx::ColorPtr(MB_NEW gfx::GradientColor(m_colHigh, m_colLow, ratio));
  }
  return true;
}
