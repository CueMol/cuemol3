// -*-Mode: C++;-*-
//
// MolCoord: per-atom values as arrays (for scripting languages with an array
// type), read and written for a list of atom IDs in one call
//

#include <common.h>

#include "MolCoord.hpp"

#include "AtomIterator.hpp"
#include "MolAtom.hpp"
#include "MolXformEditInfo.hpp"

#include <cmath>
#include <limits>
#include <set>
#include <vector>

#include <qlib/LByteArray.hpp>
#include <qlib/LVariant.hpp>
#include <qsys/EditInfo.hpp>
#include <qsys/Scene.hpp>
#include <qsys/UndoManager.hpp>

using namespace molstr;

using qlib::LByteArrayPtr;
using qlib::LVariant;
using qlib::Vector4D;

namespace {

LByteArrayPtr makeArray(int nElemType, size_t nElems)
{
  LByteArrayPtr pRet(MB_NEW qlib::LByteArray());
  pRet->init(nElemType, static_cast<int>(nElems));
  return pRet;
}

/// The atoms of the IDs, in the order of the IDs. An ID without an atom throws:
/// skipping it would shift every later value onto another atom.
std::vector<MolAtomPtr> getAtoms(const MolCoord *pMol, const LByteArrayPtr &pAids)
{
  if (pAids.isnull() || pAids->getElemType() != qlib::type_consts::QTC_INT32) {
    MB_THROW(qlib::IllegalArgumentException, "atom IDs must be an array of int32");
  }
  const qint32 *pid = reinterpret_cast<const qint32 *>(pAids->data());
  const int n = pAids->getElemCount();
  std::vector<MolAtomPtr> atoms;
  atoms.reserve(n);
  for (int i = 0; i < n; ++i) {
    MolAtomPtr pAtom = pMol->getAtom(pid[i]);
    if (pAtom.isnull()) {
      MB_THROW(qlib::IllegalArgumentException,
               LString::format("atom ID %d is not in the molecule (deleted?)", pid[i]));
    }
    atoms.push_back(pAtom);
  }
  return atoms;
}

/// Real values to write, `nElems` of them
std::vector<double> getReals(const LByteArrayPtr &pVals, size_t nElems)
{
  if (pVals.isnull() || !pVals->isFloatElem()) {
    MB_THROW(qlib::IllegalArgumentException, "values must be an array of real numbers");
  }
  if (static_cast<size_t>(pVals->getElemCount()) != nElems) {
    MB_THROW(qlib::IllegalArgumentException,
             LString::format("%d values are given for %d", pVals->getElemCount(),
                             static_cast<int>(nElems)));
  }
  std::vector<double> vals(nElems);
  for (size_t i = 0; i < nElems; ++i) vals[i] = pVals->getAtF(static_cast<int>(i));
  return vals;
}

typedef double (*RealGetter)(const MolAtom &);
typedef LString (*StrGetter)(const MolAtom &);

/// Values every atom has, under the names of the MolAtom properties (MolAtom.qif)
RealGetter findRealGetter(const LString &name)
{
  if (name.equals("bfac")) return [](const MolAtom &a) { return a.getBfac(); };
  if (name.equals("occ")) return [](const MolAtom &a) { return a.getOcc(); };
  return NULL;
}

StrGetter findStrGetter(const LString &name)
{
  if (name.equals("name")) return [](const MolAtom &a) { return a.getName(); };
  if (name.equals("element")) return [](const MolAtom &a) { return a.getElementName(); };
  if (name.equals("confid")) return [](const MolAtom &a) { return a.getConfIDScr(); };
  if (name.equals("chainName")) return [](const MolAtom &a) { return a.getChainName(); };
  if (name.equals("residName")) return [](const MolAtom &a) { return a.getResName(); };
  if (name.equals("residIndex")) return [](const MolAtom &a) { return a.getResIndexScr(); };
  return NULL;
}

std::vector<double> getRealProps(const MolCoord *pMol, const LString &name,
                                 const std::vector<MolAtomPtr> &atoms)
{
  std::vector<double> vals(atoms.size(), std::numeric_limits<double>::quiet_NaN());
  if (RealGetter get = findRealGetter(name)) {
    for (size_t i = 0; i < atoms.size(); ++i) vals[i] = get(*atoms[i]);
    return vals;
  }
  bool bFound = false;
  for (size_t i = 0; i < atoms.size(); ++i) {
    if (atoms[i]->getAtomPropNumber(name, vals[i])) bFound = true;
  }
  // None of these atoms may have the value while others do. A name no atom
  // has is a mistake in the name.
  if (!bFound && !pMol->hasNumericAtomProp(name)) {
    MB_THROW(qlib::IllegalArgumentException,
             LString::format("no atom has a numeric property \"%s\"", name.c_str()));
  }
  return vals;
}

/// Undo/redo of MolCoord::setPropArrayByID(): the values of one property
/// before and after. An empty variant stands for an atom without the property.
class AtomPropEditInfo : public qsys::EditInfo
{
public:
  typedef std::vector<std::pair<int, LVariant>> data_t;

  qlib::uid_t m_nTgtUID;
  LString m_propname;
  data_t m_before;
  data_t m_after;

  static LVariant get(const MolAtom &atom, const LString &name)
  {
    LVariant var;
    if (RealGetter f = findRealGetter(name))
      var.setRealValue(f(atom));
    else
      atom.getAtomProp(name, var);
    return var;
  }

  static void set(MolAtom &atom, const LString &name, const LVariant &var)
  {
    if (name.equals("bfac"))
      atom.setBfac(var.getRealValue());
    else if (name.equals("occ"))
      atom.setOcc(var.getRealValue());
    else if (var.isNull())
      atom.removeAtomProp(name);
    else
      atom.setAtomProp(name, var);
  }

  bool apply(const data_t &data)
  {
    MolCoord *pMol = qlib::ObjectManager::sGetObj<MolCoord>(m_nTgtUID);
    if (pMol == NULL) return false;
    for (const auto &elem : data) {
      MolAtomPtr pAtom = pMol->getAtom(elem.first);
      if (!pAtom.isnull()) set(*pAtom, m_propname, elem.second);
    }
    pMol->fireTopologyChanged();
    return true;
  }

  bool undo() override { return apply(m_before); }
  bool redo() override { return apply(m_after); }
  bool isUndoable() const override { return true; }
  bool isRedoable() const override { return true; }
};

/// The undo manager to record an edit with, or NULL outside a transaction
qsys::UndoManager *getActiveUndoMgr(const MolCoord *pMol)
{
  qsys::ScenePtr pScene = pMol->getScene();
  if (pScene.isnull()) return NULL;
  qsys::UndoManager *pUM = pScene->getUndoMgr();
  return pUM->isOK() ? pUM : NULL;
}

}  // namespace

//////////

LByteArrayPtr MolCoord::getCrdArray() const
{
  LByteArrayPtr pRet = makeArray(qlib::type_consts::QTC_FLOAT32, size_t(getAtomSize()) * 3);
  qfloat32 *pcrd = reinterpret_cast<qfloat32 *>(pRet->data());
  AtomIter eiter = endAtom();
  for (AtomIter iter = beginAtom(); iter != eiter; ++iter) {
    const Vector4D pos = iter->second->getPos();
    *pcrd++ = qfloat32(pos.x());
    *pcrd++ = qfloat32(pos.y());
    *pcrd++ = qfloat32(pos.z());
  }
  return pRet;
}

LByteArrayPtr MolCoord::getCrdArrayByID(const LByteArrayPtr &pAids) const
{
  const std::vector<MolAtomPtr> atoms = getAtoms(this, pAids);
  LByteArrayPtr pRet = makeArray(qlib::type_consts::QTC_FLOAT32, atoms.size() * 3);
  qfloat32 *pcrd = reinterpret_cast<qfloat32 *>(pRet->data());
  for (const MolAtomPtr &pAtom : atoms) {
    const Vector4D pos = pAtom->getPos();
    *pcrd++ = qfloat32(pos.x());
    *pcrd++ = qfloat32(pos.y());
    *pcrd++ = qfloat32(pos.z());
  }
  return pRet;
}

void MolCoord::setCrdArrayByID(const LByteArrayPtr &pAids, const LByteArrayPtr &pCrds)
{
  // Everything that can fail is checked before the first atom moves.
  const std::vector<MolAtomPtr> atoms = getAtoms(this, pAids);
  const std::vector<double> crds = getReals(pCrds, atoms.size() * 3);
  for (double v : crds) {
    if (!std::isfinite(v))
      MB_THROW(qlib::IllegalArgumentException, "a coordinate is not a finite number");
  }
  if (!isCoordEditable()) {
    MB_THROW(qlib::RuntimeException,
             "Cannot move the atoms of an animated molecule "
             "(its coordinates come from the frame data)");
  }
  if (!getXformMatrix().isIdent()) {
    MB_THROW(qlib::RuntimeException,
             "Cannot move the atoms of a molecule with a transformation (xformMat)");
  }

  MolCoordPtr pthis(this);
  qsys::UndoManager *pUM = getActiveUndoMgr(this);
  MolXformEditInfo *pEI = NULL;
  if (pUM != NULL) {
    pEI = MB_NEW MolXformEditInfo();
    pEI->saveBeforePos(pthis, atoms);
  }
  for (size_t i = 0; i < atoms.size(); ++i)
    atoms[i]->setPos(Vector4D(crds[i * 3], crds[i * 3 + 1], crds[i * 3 + 2]));
  if (pEI != NULL) {
    pEI->saveAfterPos(pthis, atoms);
    pUM->addEditInfo(pEI);
  }

  setModifiedFlag(true);
  fireAtomsMoved();
}

LByteArrayPtr MolCoord::getPropArray(const LString &propname) const
{
  std::vector<MolAtomPtr> atoms;
  atoms.reserve(getAtomSize());
  AtomIter eiter = endAtom();
  for (AtomIter iter = beginAtom(); iter != eiter; ++iter) atoms.push_back(iter->second);

  const std::vector<double> vals = getRealProps(this, propname, atoms);
  LByteArrayPtr pRet = makeArray(qlib::type_consts::QTC_FLOAT32, vals.size());
  qfloat32 *pdat = reinterpret_cast<qfloat32 *>(pRet->data());
  for (size_t i = 0; i < vals.size(); ++i) pdat[i] = qfloat32(vals[i]);
  return pRet;
}

LByteArrayPtr MolCoord::getPropArrayByID(const LString &propname,
                                         const LByteArrayPtr &pAids) const
{
  const std::vector<double> vals = getRealProps(this, propname, getAtoms(this, pAids));
  LByteArrayPtr pRet = makeArray(qlib::type_consts::QTC_FLOAT64, vals.size());
  std::copy(vals.begin(), vals.end(), reinterpret_cast<qfloat64 *>(pRet->data()));
  return pRet;
}

LByteArrayPtr MolCoord::getPropStrArrayByID(const LString &propname,
                                            const LByteArrayPtr &pAids) const
{
  const StrGetter get = findStrGetter(propname);
  if (get == NULL) {
    MB_THROW(qlib::IllegalArgumentException,
             LString::format("unknown string property \"%s\"", propname.c_str()));
  }
  std::string buf;
  for (const MolAtomPtr &pAtom : getAtoms(this, pAids)) {
    buf += get(*pAtom).c_str();
    buf += '\0';
  }
  LByteArrayPtr pRet = makeArray(qlib::type_consts::QTC_UINT8, buf.size());
  std::copy(buf.begin(), buf.end(), reinterpret_cast<char *>(pRet->data()));
  return pRet;
}

void MolCoord::setPropArrayByID(const LString &propname, const LByteArrayPtr &pAids,
                                const LByteArrayPtr &pVals)
{
  const std::vector<MolAtomPtr> atoms = getAtoms(this, pAids);
  const std::vector<double> vals = getReals(pVals, atoms.size());
  const bool bBuiltin = (findRealGetter(propname) != NULL);
  if (propname.isEmpty() || propname.equals("pos") || findStrGetter(propname) != NULL) {
    MB_THROW(qlib::IllegalArgumentException,
             LString::format("property \"%s\" cannot be set to real numbers", propname.c_str()));
  }
  for (double v : vals) {
    // NaN means "no value", which these two cannot express.
    if (bBuiltin && !std::isfinite(v)) {
      MB_THROW(qlib::IllegalArgumentException,
               LString::format("a value of %s is not a finite number", propname.c_str()));
    }
  }

  qsys::UndoManager *pUM = getActiveUndoMgr(this);
  AtomPropEditInfo *pEI = NULL;
  if (pUM != NULL) {
    pEI = MB_NEW AtomPropEditInfo();
    pEI->m_nTgtUID = getUID();
    pEI->m_propname = propname;
    for (const MolAtomPtr &pAtom : atoms)
      pEI->m_before.emplace_back(pAtom->getID(), AtomPropEditInfo::get(*pAtom, propname));
  }
  for (size_t i = 0; i < atoms.size(); ++i) {
    LVariant var;
    if (!std::isnan(vals[i])) var.setRealValue(vals[i]);
    AtomPropEditInfo::set(*atoms[i], propname, var);
  }
  if (pEI != NULL) {
    for (const MolAtomPtr &pAtom : atoms)
      pEI->m_after.emplace_back(pAtom->getID(), AtomPropEditInfo::get(*pAtom, propname));
    pUM->addEditInfo(pEI);
  }

  setModifiedFlag(true);
  // Colorings, sizes and selections (e.g. "bfac > 20") may all depend on it.
  fireTopologyChanged();
}

LByteArrayPtr MolCoord::getSelArray(SelectionPtr psel) const
{
  MolCoordPtr pthis(const_cast<MolCoord *>(this));
  AtomIterator iter(pthis, psel);
  std::vector<qint32> aids;
  for (iter.first(); iter.hasMore(); iter.next()) aids.push_back(iter.getID());

  LByteArrayPtr pRet = makeArray(qlib::type_consts::QTC_INT32, aids.size());
  std::copy(aids.begin(), aids.end(), reinterpret_cast<qint32 *>(pRet->data()));
  return pRet;
}
