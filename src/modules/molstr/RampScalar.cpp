// -*-Mode: C++;-*-
//
//  Scalar schemes made from a quantity of the atoms
//

#include <common.h>

#include "RampScalar.hpp"

#include <qlib/LVariant.hpp>

#include <cmath>

#include "AtomIterator.hpp"
#include "MainChainRenderer.hpp"
#include "MolCoord.hpp"
#include "MolResidue.hpp"
#include "ResidIterator.hpp"

using namespace molstr;

RampScalar::RampScalar() : m_dAutoLo(0.0), m_dAutoHi(0.0), m_dAutoMean(0.0) {}

RampScalar::~RampScalar() {}

void RampScalar::setupRamp(int nAuto, int nCurve, double lowval, double midval, double highval)
{
  m_nAuto = nAuto;
  m_nCurve = nCurve;
  m_dLowVal = lowval;
  m_dMidVal = midval;
  m_dHighVal = highval;
}

bool RampScalar::start(MolCoordPtr pMol, Renderer *pRend)
{
  if (m_nAuto != RS_AUTO_NONE)
    calcRange(pMol, pRend);
  return true;
}

void RampScalar::calcRange(MolCoordPtr pMol, Renderer *pRend)
{
  m_dAutoLo = m_dAutoHi = m_dAutoMean = 0.0;
  if (pMol.isnull())
    return;

  double dmin = 0.0, dmax = 0.0, dsum = 0.0;
  int nadd = 0;
  auto add = [&](const MolAtomPtr &pAtom) {
    double q;
    if (pAtom.isnull() || !getQuantity(pAtom, q) || !std::isfinite(q))
      return;
    dmin = (nadd == 0) ? q : qlib::min(dmin, q);
    dmax = (nadd == 0) ? q : qlib::max(dmax, q);
    dsum += q;
    ++nadd;
  };

  MolRenderer *pMolRend = dynamic_cast<MolRenderer *>(pRend);
  MainChainRenderer *pMcRend = dynamic_cast<MainChainRenderer *>(pRend);
  SelectionPtr pSel;
  if (m_nAuto != RS_AUTO_MOL && pMolRend != NULL)
    pSel = pMolRend->getSelection();

  if (m_nAuto == RS_AUTO_PIVOT && pMcRend != NULL) {
    ResidIterator iter(pMol, pSel);
    for (iter.first(); iter.hasMore(); iter.next())
      add(pMcRend->getPivotAtom(iter.get()));
  }
  else {
    // (a renderer without pivot atoms uses all the atoms it draws)
    AtomIterator iter(pMol, pSel);
    for (iter.first(); iter.hasMore(); iter.next())
      add(iter.get());
  }

  if (nadd > 0) {
    m_dAutoLo = dmin;
    m_dAutoHi = dmax;
    m_dAutoMean = dsum / double(nadd);
  }
}

namespace {
  /// Position of q in [lo, hi], kept to 0..1; dflt for a range of zero width
  double ratio(double q, double lo, double hi, double dflt)
  {
    const double rng = hi - lo;
    if (!(rng > F_EPS8))
      return dflt;
    return qlib::max(0.0, qlib::min(1.0, (q - lo) / rng));
  }
}

bool RampScalar::getAtomValue(MolAtomPtr pAtom, double &value)
{
  double q;
  if (!getQuantity(pAtom, q))
    return false;

  const bool bAuto = (m_nAuto != RS_AUTO_NONE);
  const double lo = bAuto ? m_dAutoLo : m_dLowPar;
  const double hi = bAuto ? m_dAutoHi : m_dHighPar;

  // The mean is known for an automatic range only
  if (m_nCurve == RS_CURVE_MEAN && bAuto) {
    if (q < m_dAutoMean)
      value = m_dLowVal + (m_dMidVal - m_dLowVal) * ratio(q, lo, m_dAutoMean, 1.0);
    else
      value = m_dMidVal + (m_dHighVal - m_dMidVal) * ratio(q, m_dAutoMean, hi, 0.0);
  }
  else {
    value = m_dLowVal + (m_dHighVal - m_dLowVal) * ratio(q, lo, hi, 0.5);
  }
  return true;
}

//////////

BfacScalar::BfacScalar()
{
  resetAllProps();
}

BfacScalar::BfacScalar(int nSource)
{
  resetAllProps();
  m_nSource = nSource;
}

BfacScalar::~BfacScalar() {}

bool BfacScalar::getQuantity(const MolAtomPtr &pAtom, double &q) const
{
  q = (m_nSource == BFS_OCC) ? pAtom->getOcc() : pAtom->getBfac();
  return true;
}

//////////

DistScalar::DistScalar()
{
  resetAllProps();
}

DistScalar::~DistScalar() {}

bool DistScalar::start(MolCoordPtr pMol, Renderer *pRend)
{
  if (!pMol.isnull())
    m_vCenter = pMol->getCenterPos(false);
  return RampScalar::start(pMol, pRend);
}

bool DistScalar::getQuantity(const MolAtomPtr &pAtom, double &q) const
{
  q = (pAtom->getPos() - m_vCenter).length();
  return true;
}

//////////

AtomPropScalar::AtomPropScalar()
{
  resetAllProps();
}

AtomPropScalar::~AtomPropScalar() {}

bool AtomPropScalar::start(MolCoordPtr pMol, Renderer *pRend)
{
  if (m_nConvert == APS_CONV_NONE)
    return true;
  return RampScalar::start(pMol, pRend);
}

bool AtomPropScalar::getQuantity(const MolAtomPtr &pAtom, double &q) const
{
  qlib::LVariant var;
  if (!pAtom->getAtomProp(m_propname, var))
    return false;
  if (var.isReal())
    q = var.getRealValue();
  else if (var.isInt())
    q = var.getIntValue();
  else
    return false;
  return true;
}

bool AtomPropScalar::getAtomValue(MolAtomPtr pAtom, double &value)
{
  const bool bOK = (m_nConvert == APS_CONV_NONE) ? getQuantity(pAtom, value)
                                                 : RampScalar::getAtomValue(pAtom, value);
  if (bOK)
    value *= m_dFactor;
  return bOK;
}
