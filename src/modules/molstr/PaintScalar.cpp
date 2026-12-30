// -*-Mode: C++;-*-
//
//  Scalar scheme with a list of (selection, value) pairs
//

#include <common.h>

#include "PaintScalar.hpp"
#include "MolCoord.hpp"

#include <qlib/LDOM2Tree.hpp>
#include <qlib/LPropEvent.hpp>
#include <qlib/LVariant.hpp>
#include <qlib/NestedPropHandler.hpp>
#include <qlib/ObjectManager.hpp>
#include <qsys/PropEditInfo.hpp>
#include <qsys/Scene.hpp>
#include <qsys/UndoManager.hpp>

using namespace molstr;

namespace {

/// The entries were changed by a method, which records its own undo info
class PaintScalarEvent : public qlib::LPropEvent
{
public:
  explicit PaintScalarEvent(const LString &name) : qlib::LPropEvent(name) {}

  bool isIntrDataChanged() const override { return true; }
};

class PaintScalarEditInfo : public qsys::PropEditInfoBase
{
public:
  enum Mode { ADD, REMOVE, CHANGE };

  Mode m_nMode = ADD;
  int m_nIndex = 0;

  SelectionPtr m_pSel;
  double m_dVal = 0.0;

  // for CHANGE
  SelectionPtr m_pOldSel;
  double m_dOldVal = 0.0;

  PaintScalar *getTargetScheme() const
  {
    qlib::LPropSupport *pRoot = getTarget();
    if (pRoot == NULL) return NULL;

    qlib::NestedPropHandler nph(getPropName(), pRoot);
    qlib::LVariant lvar;
    if (!nph.apply()->getProperty(nph.last_name(), lvar) || !lvar.isObject())
      return NULL;
    return dynamic_cast<PaintScalar *>(lvar.getBareObjectPtr());
  }

  bool undo() override
  {
    PaintScalar *pTgt = getTargetScheme();
    if (pTgt == NULL) return false;

    switch (m_nMode) {
    case ADD:
      return pTgt->removeAt(m_nIndex);
    case REMOVE:
      pTgt->insertBefore(m_nIndex, m_pSel, m_dVal);
      return true;
    case CHANGE:
      return pTgt->changeAt(m_nIndex, m_pOldSel, m_dOldVal);
    }
    return false;
  }

  bool redo() override
  {
    PaintScalar *pTgt = getTargetScheme();
    if (pTgt == NULL) return false;

    switch (m_nMode) {
    case ADD:
      pTgt->insertBefore(m_nIndex, m_pSel, m_dVal);
      return true;
    case REMOVE:
      return pTgt->removeAt(m_nIndex);
    case CHANGE:
      return pTgt->changeAt(m_nIndex, m_pSel, m_dVal);
    }
    return false;
  }

  bool isUndoable() const override { return !m_pSel.isnull(); }
  bool isRedoable() const override { return !m_pSel.isnull(); }
};

}  // namespace

///////////////////////////////////////////////////

PaintScalar::PaintScalar()
{
  resetAllProps();
}

PaintScalar::~PaintScalar() {}

bool PaintScalar::getAtomValue(MolAtomPtr pAtom, double &value)
{
  for (const Entry &e : m_entries) {
    if (e.pSel->isSelected(pAtom)) {
      value = e.value;
      return true;
    }
  }
  return false;
}

qsys::ScenePtr PaintScalar::getScene() const
{
  const qlib::uid_t rootuid = getRootUID();
  if (rootuid == qlib::invalid_uid)
    return qsys::ScenePtr();

  qsys::Renderer *pRend = qlib::ObjectManager::sGetObj<qsys::Renderer>(rootuid);
  return pRend == NULL ? qsys::ScenePtr() : pRend->getScene();
}

void PaintScalar::fireChanged()
{
  PaintScalarEvent ev(m_thisname);
  nodePropChgImpl(ev);
}

void PaintScalar::append(const SelectionPtr &pSel, double value)
{
  insertBefore(getSize(), pSel, value);
}

void PaintScalar::insertBefore(int ind, const SelectionPtr &pSel, double value)
{
  if (pSel.isnull()) {
    MB_THROW(qlib::NullPointerException, "PaintScalar: selection is null");
    return;
  }

  if (!isValidIndex(ind))
    ind = getSize();
  m_entries.insert(m_entries.begin() + ind, Entry{pSel, value});

  qsys::UndoUtil uu(getScene());
  if (uu.isOK()) {
    PaintScalarEditInfo *pInfo = MB_NEW PaintScalarEditInfo();
    pInfo->m_nMode = PaintScalarEditInfo::ADD;
    pInfo->m_nIndex = ind;
    pInfo->m_pSel = pSel;
    pInfo->m_dVal = value;
    pInfo->setup(this);
    uu.add(pInfo);
  }

  fireChanged();
}

void PaintScalar::removeAtImpl(int ind)
{
  const Entry e = m_entries[ind];
  m_entries.erase(m_entries.begin() + ind);

  qsys::UndoUtil uu(getScene());
  if (uu.isOK()) {
    PaintScalarEditInfo *pInfo = MB_NEW PaintScalarEditInfo();
    pInfo->m_nMode = PaintScalarEditInfo::REMOVE;
    pInfo->m_nIndex = ind;
    pInfo->m_pSel = e.pSel;
    pInfo->m_dVal = e.value;
    pInfo->setup(this);
    uu.add(pInfo);
  }
}

bool PaintScalar::removeAt(int ind)
{
  if (!isValidIndex(ind)) return false;
  removeAtImpl(ind);
  fireChanged();
  return true;
}

bool PaintScalar::changeAt(int ind, const SelectionPtr &pSel, double value)
{
  if (!isValidIndex(ind) || pSel.isnull()) return false;

  const Entry old = m_entries[ind];
  m_entries[ind] = Entry{pSel, value};

  qsys::UndoUtil uu(getScene());
  if (uu.isOK()) {
    PaintScalarEditInfo *pInfo = MB_NEW PaintScalarEditInfo();
    pInfo->m_nMode = PaintScalarEditInfo::CHANGE;
    pInfo->m_nIndex = ind;
    pInfo->m_pSel = pSel;
    pInfo->m_dVal = value;
    pInfo->m_pOldSel = old.pSel;
    pInfo->m_dOldVal = old.value;
    pInfo->setup(this);
    uu.add(pInfo);
  }

  fireChanged();
  return true;
}

void PaintScalar::clear()
{
  while (getSize() > 0)
    removeAtImpl(0);
  fireChanged();
}

double PaintScalar::getValueAt(int ind) const
{
  return isValidIndex(ind) ? m_entries[ind].value : 0.0;
}

SelectionPtr PaintScalar::getSelAt(int ind) const
{
  return isValidIndex(ind) ? m_entries[ind].pSel : SelectionPtr();
}

///////////////////////////////////////////////////

void PaintScalar::writeTo2(qlib::LDom2Node *pNode) const
{
  super_t::writeTo2(pNode);

  for (const Entry &e : m_entries) {
    qlib::LDom2Node *pChNode = pNode->appendChild("paint");
    // always in child element
    pChNode->setAttrFlag(false);
    pChNode->appendStrAttr("sel", e.pSel->toString());
    // not "value", which the reader takes as the value of the node itself
    pChNode->appendStrAttr("val", LString::fromReal(e.value));
  }
}

void PaintScalar::readFrom2(qlib::LDom2Node *pNode)
{
  super_t::readFrom2(pNode);

  for (pNode->firstChild(); pNode->hasMoreChild(); pNode->nextChild()) {
    qlib::LDom2Node *pChNode = pNode->getCurChild();
    if (!pChNode->getTagName().equals("paint"))
      continue;

    double value;
    if (pChNode->findChild("sel") == NULL || pChNode->findChild("val") == NULL ||
        !pChNode->getStrAttr("val").toDouble(&value)) {
      LOG_DPRINTLN("PaintScalar> paint tag without a valid sel and val (ignored)");
      continue;
    }

    SelectionPtr pSel(Selection::fromStringS(pChNode->getStrAttr("sel")));
    if (pSel.isnull()) {
      LOG_DPRINTLN("PaintScalar> invalid selection in paint tag (ignored)");
      continue;
    }
    append(pSel, value);
  }
}
