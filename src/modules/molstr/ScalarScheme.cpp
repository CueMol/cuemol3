// -*-Mode: C++;-*-
//
//  Scalar scheme: atom -> number function objects (radius, width, ...).
//

#include <common.h>

#include "ScalarScheme.hpp"
#include "MolCoord.hpp"

#include <qlib/LPropEvent.hpp>

using namespace molstr;

ScalarScheme::~ScalarScheme() {}

bool ScalarScheme::start(MolCoordPtr, Renderer *)
{
  return true;
}

void ScalarScheme::end() {}

ScalarSchemePtr ScalarScheme::createDefaultS()
{
  return ScalarSchemePtr(MB_NEW DefaultScalar());
}

bool ScalarScheme::isChanged(const qlib::LPropEvent &ev, const LString &propnm)
{
  const LString parent = ev.getParentName();
  if (parent.isEmpty())
    return ev.getName().equals(propnm);
  return parent.equals(propnm) || parent.startsWith(propnm + ".");
}

//////////

DefaultScalar::~DefaultScalar() {}

bool DefaultScalar::getAtomValue(MolAtomPtr, double &)
{
  return false;
}

//////////

UniformScalar::UniformScalar()
{
  resetAllProps();
}

UniformScalar::UniformScalar(double value)
{
  resetAllProps();
  m_dVal = value;
}

UniformScalar::~UniformScalar() {}

bool UniformScalar::getAtomValue(MolAtomPtr, double &value)
{
  value = m_dVal;
  return true;
}

//////////

ElemScalar::ElemScalar()
{
  resetAllProps();
}

ElemScalar::ElemScalar(double h, double c, double n, double o, double s, double p, double x)
{
  resetAllProps();
  m_val_H = h;
  m_val_C = c;
  m_val_N = n;
  m_val_O = o;
  m_val_S = s;
  m_val_P = p;
  m_val_X = x;
}

ElemScalar::~ElemScalar() {}

bool ElemScalar::getAtomValue(MolAtomPtr pAtom, double &value)
{
  double v;
  switch (pAtom->getElement()) {
  case ElemSym::H: v = m_val_H; break;
  case ElemSym::C: v = m_val_C; break;
  case ElemSym::N: v = m_val_N; break;
  case ElemSym::O: v = m_val_O; break;
  case ElemSym::S: v = m_val_S; break;
  case ElemSym::P: v = m_val_P; break;
  default: v = m_val_X; break;
  }
  value = v * m_dFactor;
  return true;
}

//////////

void ScalarEvaluator::start(const ScalarSchemePtr &pScheme, const ScalarSchemePtr &pNumeric,
                            MolCoordPtr pMol, Renderer *pRend)
{
  m_pScheme = pScheme;
  m_pNumeric = pNumeric;
  if (!m_pScheme.isnull())
    m_pScheme->start(pMol, pRend);
  m_pNumeric->start(pMol, pRend);
}

double ScalarEvaluator::getValue(MolAtomPtr pAtom) const
{
  double v = 0.0;
  if (m_pScheme.isnull() || !m_pScheme->getAtomValue(pAtom, v)) {
    if (m_pNumeric.isnull() || !m_pNumeric->getAtomValue(pAtom, v))
      return 0.0;
  }
  // false for NaN, too
  return v > 0.0 ? v : 0.0;
}

void ScalarEvaluator::end()
{
  if (!m_pScheme.isnull())
    m_pScheme->end();
  if (!m_pNumeric.isnull())
    m_pNumeric->end();
  m_pScheme = ScalarSchemePtr();
  m_pNumeric = ScalarSchemePtr();
}
