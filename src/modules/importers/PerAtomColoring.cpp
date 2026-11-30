// -*-Mode: C++;-*-
//
//  Per-atom colour table held as a molecule's own coloring
//

#include <common.h>

#include "PerAtomColoring.hpp"

#include <cmath>
#include <cstdio>
#include <limits>
#include <map>
#include <sstream>
#include <string>

#include <gfx/SolidColor.hpp>
#include <qlib/LDOM2Tree.hpp>
#include <qlib/ObjectManager.hpp>

#include <modules/molstr/AtomIterator.hpp>
#include <modules/molstr/MolAtom.hpp>
#include <modules/molstr/MolChain.hpp>
#include <modules/molstr/MolCoord.hpp>
#include <modules/molstr/MolResidue.hpp>
#include <modules/molvis/PaintColoring.hpp>

using namespace importers;
using molstr::AtomIterator;
using molstr::ElemSym;
using molstr::MolChainPtr;
using molstr::MolResiduePtr;
using molstr::ResidIndex;

namespace {

  /// Opaque ARGB code of a colour (0 is kept for "no entry").
  qlib::quint32 codeOfColor(const ColorPtr &pCol)
  {
    return pCol->getCode() | 0xFF000000U;
  }

  std::string hex8(qlib::quint32 code)
  {
    char buf[16];
    snprintf(buf, sizeof buf, "%08X", code);
    return buf;
  }

  std::vector<std::string> splitStr(const std::string &s, char c)
  {
    std::vector<std::string> out;
    std::string cur;
    std::istringstream is(s);
    while (std::getline(is, cur, c))
      out.push_back(cur);
    return out;
  }

}  // namespace

PerAtomColoring::PerAtomColoring()
  : m_bResolved(true), m_nMolID(qlib::invalid_uid)
{
  resetAllProps();
}

PerAtomColoring::PerAtomColoring(const PerAtomColoring &r)
  : super_t(r), m_colC(r.m_colC), m_cols(r.m_cols), m_named(r.m_named),
    m_bResolved(r.m_bResolved), m_nMolID(r.m_nMolID)
{
}

PerAtomColoring::~PerAtomColoring()
{
}

const molstr::MolCoord *PerAtomColoring::molOf() const
{
  // A plain pointer: a smart pointer made from it would take ownership.
  if (m_nMolID == qlib::invalid_uid)
    return nullptr;
  return qlib::ObjectManager::sGetObj<molstr::MolCoord>(m_nMolID);
}

void PerAtomColoring::setCode(int aid, qlib::quint32 code)
{
  if (aid < 0) return;
  if (size_t(aid) >= m_cols.size())
    m_cols.resize(aid + 1, 0);
  m_cols[aid] = code;
}

qlib::quint32 PerAtomColoring::codeOf(int aid) const
{
  if (aid < 0 || size_t(aid) >= m_cols.size())
    return 0;
  return m_cols[aid];
}

bool PerAtomColoring::start(MolCoordPtr pMol, qsys::Renderer *)
{
  if (!pMol.isnull())
    ensureResolved(pMol);
  return true;
}

bool PerAtomColoring::getAtomColor(MolAtomPtr pAtom, ColorPtr &color)
{
  if (!m_bResolved)
    ensureResolved(pAtom->getParent());
  const qlib::quint32 code = codeOf(pAtom->getID());
  if (code != 0) {
    color = ColorPtr(MB_NEW gfx::SolidColor(code));
    return true;
  }
  if (pAtom->getElement() == ElemSym::C && !m_colC.isnull()) {
    color = m_colC;
    return true;
  }
  return m_cpk.getAtomColor(pAtom, color);
}

void PerAtomColoring::ensureResolved(const MolCoordPtr &pMol)
{
  if (pMol.isnull()) return;
  m_nMolID = pMol->getUID();
  if (m_bResolved) return;
  m_bResolved = true;
  m_cols.clear();
  for (const NamedEntry &e : m_named) {
    MolChainPtr pCh = pMol->getChain(e.chain);
    if (pCh.isnull()) continue;
    if (!e.bResid) {
      MolResiduePtr pRes = pCh->getResidue(ResidIndex::fromString(e.from));
      if (pRes.isnull()) continue;
      setCode(pRes->getAtomID(e.name, e.conf), e.code);
      continue;
    }
    const ResidIndex lo = ResidIndex::fromString(e.from);
    const ResidIndex hi = ResidIndex::fromString(e.to);
    for (auto ri = pCh->begin2(); ri != pCh->end2(); ++ri) {
      if (ri->first < lo || hi < ri->first) continue;
      MolResiduePtr pRes = ri->second;
      for (auto ai = pRes->atomBegin(); ai != pRes->atomEnd(); ++ai)
        setCode(ai->second, e.code);
    }
  }
  m_named.clear();
}

void PerAtomColoring::initFrom(const MolCoordPtr &pMol)
{
  m_cols.clear();
  m_named.clear();
  m_bResolved = true;
  m_nMolID = pMol->getUID();

  molstr::ColoringSchemePtr pCur = pMol->getColSchm();
  const bool bPaint = pCur.isnull() ||
                      dynamic_cast<molvis::PaintColoring *>(pCur.get()) != nullptr ||
                      dynamic_cast<molstr::SolidColoring *>(pCur.get()) != nullptr;
  if (PerAtomColoring *pSrc = dynamic_cast<PerAtomColoring *>(pCur.get())) {
    copyImpl(pMol, *pSrc);
    return;
  }

  // Rainbow / B-factor colorings need start() before they colour (RainbowColoring asserts).
  if (!pCur.isnull()) pCur->start(pMol, nullptr);
  bool bCarbon = false;
  for (auto it = pMol->beginAtom(); it != pMol->endAtom(); ++it) {
    MolAtomPtr pAtom = it->second;
    const molstr::ElemID elem = pAtom->getElement();
    if (bPaint && elem != ElemSym::C && elem != ElemSym::P) continue;
    ColorPtr pCol = pMol->getColor(pAtom, false);
    if (pCol.isnull()) continue;
    const qlib::quint32 code = codeOfColor(pCol);
    setCode(pAtom->getID(), code);
    if (elem == ElemSym::C && !bCarbon) {
      // what an atom added later is drawn with, if a carbon
      m_colC = ColorPtr(MB_NEW gfx::SolidColor(code));
      bCarbon = true;
    }
  }
  if (!pCur.isnull()) pCur->end();
}

void PerAtomColoring::copyFrom(const MolCoordPtr &pMol, const qlib::LScrSp<PerAtomColoring> &pSrc)
{
  copyImpl(pMol, *pSrc);
}

void PerAtomColoring::copyImpl(const MolCoordPtr &pMol, PerAtomColoring &src)
{
  src.ensureResolved(pMol);
  m_colC = src.m_colC;
  m_cols = src.m_cols;
  m_named.clear();
  m_bResolved = true;
  m_nMolID = pMol->getUID();
}

void PerAtomColoring::paint(const MolCoordPtr &pMol, const SelectionPtr &pSel, const ColorPtr &pCol)
{
  ensureResolved(pMol);
  const qlib::quint32 code = codeOfColor(pCol);
  AtomIterator iter(pMol, pSel);
  for (iter.first(); iter.hasMore(); iter.next())
    setCode(iter.getID(), code);
}

void PerAtomColoring::paintBy(const MolCoordPtr &pMol, const SelectionPtr &pSel, const LString &what,
                              double min, double max, const LString &colors, bool perChain)
{
  ensureResolved(pMol);

  std::vector<qlib::quint32> stops;
  for (const std::string &s : splitStr(colors.c_str(), ',')) {
    if (s.empty()) continue;
    ColorPtr pCol(gfx::AbstractColor::fromStringS(LString(s.c_str()).trim()));
    if (!pCol.isnull()) stops.push_back(codeOfColor(pCol));
  }
  if (stops.empty()) return;

  // The value of each selected atom, in the molecule's atom order.
  std::vector<std::pair<int, double>> vals;
  const bool bByOrder = what.equals("resi") || what.equals("count");
  LString lastChain;
  const molstr::MolResidue *pLastRes = nullptr;
  double order = -1.0;
  std::vector<std::pair<size_t, size_t>> groups;  // [begin, end) of vals per chain
  AtomIterator iter(pMol, pSel);
  for (iter.first(); iter.hasMore(); iter.next()) {
    MolAtomPtr pAtom = iter.get();
    double v;
    if (what.equals("b")) v = pAtom->getBfac();
    else if (what.equals("q")) v = pAtom->getOcc();
    else {
      const LString &ch = pAtom->getChainName();
      if (groups.empty() || (perChain && !ch.equals(lastChain))) {
        groups.emplace_back(vals.size(), vals.size());
        order = -1.0;
        pLastRes = nullptr;
      }
      lastChain = ch;
      if (what.equals("count")) order += 1.0;
      else {
        const molstr::MolResidue *pRes = pAtom->getParentResidue().get();
        if (pRes != pLastRes) order += 1.0;
        pLastRes = pRes;
      }
      v = order;
    }
    vals.emplace_back(iter.getID(), v);
    if (!groups.empty()) groups.back().second = vals.size();
  }
  if (vals.empty()) return;
  if (!bByOrder) groups.assign(1, std::make_pair(size_t(0), vals.size()));

  auto lerp = [&](double t) -> qlib::quint32 {
    if (stops.size() == 1 || !(t > 0.0)) return stops.front();
    if (t >= 1.0) return stops.back();
    const double x = t * double(stops.size() - 1);
    const size_t i = size_t(x);
    const double f = x - double(i);
    const qlib::quint32 a = stops[i], b = stops[i + 1];
    auto ch = [&](int sh) {
      const double ca = double((a >> sh) & 0xFF), cb = double((b >> sh) & 0xFF);
      return qlib::quint32(std::lround(ca + (cb - ca) * f)) << sh;
    };
    return 0xFF000000U | ch(16) | ch(8) | ch(0);
  };

  for (const auto &g : groups) {
    double lo = min, hi = max;
    if (bByOrder || std::isnan(lo) || std::isnan(hi)) {
      double vmin = std::numeric_limits<double>::max(), vmax = -vmin;
      for (size_t i = g.first; i < g.second; ++i) {
        vmin = std::min(vmin, vals[i].second);
        vmax = std::max(vmax, vals[i].second);
      }
      if (bByOrder || std::isnan(lo)) lo = vmin;
      if (bByOrder || std::isnan(hi)) hi = vmax;
    }
    for (size_t i = g.first; i < g.second; ++i) {
      const double t = hi > lo ? (vals[i].second - lo) / (hi - lo) : 0.0;
      setCode(vals[i].first, lerp(t));
    }
  }
}

void PerAtomColoring::setAtomCode(const MolCoordPtr &pMol, int aid, qlib::quint32 argb)
{
  ensureResolved(pMol);
  setCode(aid, argb | 0xFF000000U);
}

int PerAtomColoring::getColorCode(const MolCoordPtr &pMol, const SelectionPtr &pSel)
{
  ensureResolved(pMol);
  AtomIterator iter(pMol, pSel);
  for (iter.first(); iter.hasMore(); iter.next()) {
    ColorPtr pCol;
    if (getAtomColor(iter.get(), pCol) && !pCol.isnull()) return int(pCol->getCode() & 0xFFFFFFU);
  }
  return -1;
}

int PerAtomColoring::getEntryCount(const MolCoordPtr &pMol)
{
  ensureResolved(pMol);
  int n = 0;
  for (qlib::quint32 c : m_cols)
    if (c != 0) ++n;
  return n;
}

LString PerAtomColoring::encode(const molstr::MolCoord *pMol) const
{
  // Residues whose atoms all share one colour are written as ranges of
  // consecutive residues; the others atom by atom.
  std::string out;
  for (auto ci = pMol->begin(); ci != pMol->end(); ++ci) {
    MolChainPtr pCh = ci->second;
    const std::string chain = pCh->getName().c_str();
    qlib::quint32 runCode = 0;
    std::string runFrom, runTo;
    auto flush = [&]() {
      if (runCode != 0)
        out += "R," + chain + "," + runFrom + "," + runTo + "," + hex8(runCode) + ";";
      runCode = 0;
    };
    for (auto ri = pCh->begin2(); ri != pCh->end2(); ++ri) {
      MolResiduePtr pRes = ri->second;
      const std::string resid = ri->first.toString().c_str();
      qlib::quint32 whole = 0;
      bool bSame = pRes->atomBegin() != pRes->atomEnd();
      for (auto ai = pRes->atomBegin(); ai != pRes->atomEnd() && bSame; ++ai) {
        const qlib::quint32 c = codeOf(ai->second);
        if (c == 0 || (whole != 0 && c != whole)) bSame = false;
        whole = c;
      }
      if (bSame) {
        if (whole != runCode) {
          flush();
          runCode = whole;
          runFrom = resid;
        }
        runTo = resid;
        continue;
      }
      flush();
      for (auto ai = pRes->atomBegin(); ai != pRes->atomEnd(); ++ai) {
        const qlib::quint32 c = codeOf(ai->second);
        if (c == 0) continue;
        MolAtomPtr pAtom = pMol->getAtom(ai->second);
        if (pAtom.isnull()) continue;
        const char conf = pAtom->getConfID();
        out += "A," + chain + "," + resid + "," + pAtom->getName().c_str() + "," +
               (conf ? std::string(1, conf) : std::string()) + "," + hex8(c) + ";";
      }
    }
    flush();
  }
  return LString(out.c_str());
}

void PerAtomColoring::writeTo2(qlib::LDom2Node *pNode) const
{
  super_t::writeTo2(pNode);

  std::string out;
  const molstr::MolCoord *pMol = molOf();
  if (m_bResolved && pMol != nullptr) {
    out = encode(pMol).c_str();
  }
  else {
    // Never resolved (read and saved again without being used): as read.
    for (const NamedEntry &e : m_named) {
      if (e.bResid)
        out += "R," + std::string(e.chain.c_str()) + "," + e.from.c_str() + "," + e.to.c_str() + "," + hex8(e.code) + ";";
      else
        out += "A," + std::string(e.chain.c_str()) + "," + e.from.c_str() + "," + e.name.c_str() + "," +
               (e.conf ? std::string(1, e.conf) : std::string()) + "," + hex8(e.code) + ";";
    }
  }
  qlib::LDom2Node *pChNode = pNode->appendChild("atoms");
  pChNode->setAttrFlag(false);
  pChNode->appendStrAttr("table", LString(out.c_str()));
}

void PerAtomColoring::readFrom2(qlib::LDom2Node *pNode)
{
  super_t::readFrom2(pNode);

  m_cols.clear();
  m_named.clear();
  for (pNode->firstChild(); pNode->hasMoreChild(); pNode->nextChild()) {
    qlib::LDom2Node *pChNode = pNode->getCurChild();
    if (!pChNode->getTagName().equals("atoms")) continue;
    const std::string table = pChNode->getStrAttr("table").c_str();
    for (const std::string &rec : splitStr(table, ';')) {
      const std::vector<std::string> f = splitStr(rec, ',');
      NamedEntry e;
      if (f.size() == 5 && f[0] == "R") {
        e.bResid = true;
        e.to = f[3].c_str();
        e.conf = '\0';
      }
      else if (f.size() == 6 && f[0] == "A") {
        e.bResid = false;
        e.name = f[3].c_str();
        e.conf = f[4].empty() ? '\0' : f[4][0];
      }
      else {
        continue;
      }
      e.chain = f[1].c_str();
      e.from = f[2].c_str();
      e.code = qlib::quint32(std::stoul(f.back(), nullptr, 16));
      m_named.push_back(e);
    }
  }
  m_bResolved = false;
}
