// -*-Mode: C++;-*-
//
//  Inter-residue link criterion of the CA link mode (MainChainRenderer)
//

#include <common.h>

#include "CaLinkCrit.hpp"

#include "MolAtom.hpp"
#include "MolResidue.hpp"

namespace molstr {

namespace {

  // Upper limit of a bonded distance: (vdw1 + vdw2)/2 + 0.35
  // (vdw radii: C 1.70, N 1.55)
  constexpr double MAX_DIST_CC = 2.05;
  constexpr double MAX_DIST_CN = 1.975;

  bool isWithin(const MolAtomPtr &pA1, const MolAtomPtr &pA2, double dmax)
  {
    if (pA1.isnull() || pA2.isnull())
      return false;
    const double d = (pA1->getPos() - pA2->getPos()).length();
    return d <= dmax;
  }

  /// The residue has neither N nor C: taken as a part of a CA-only model
  bool isCaOnly(const MolResiduePtr &pRes)
  {
    return pRes->getAtom("N").isnull() && pRes->getAtom("C").isnull();
  }

}

bool isCaLinked(const MolResiduePtr &pPrev, const MolResiduePtr &pCur)
{
  if (isCaOnly(pPrev) || isCaOnly(pCur)) {
    // sequential residue numbers (insertion codes are not looked at)
    const int nprev = pPrev->getIndex().first;
    const int ncur = pCur->getIndex().first;
    return ncur == nprev || ncur == nprev + 1;
  }

  MolAtomPtr pPrevCA = pPrev->getAtom("CA");
  MolAtomPtr pPrevC = pPrev->getAtom("C");
  MolAtomPtr pCurN = pCur->getAtom("N");
  MolAtomPtr pCurCA = pCur->getAtom("CA");

  return isWithin(pPrevCA, pPrevC, MAX_DIST_CC) &&
         isWithin(pPrevC, pCurN, MAX_DIST_CN) &&
         isWithin(pCurN, pCurCA, MAX_DIST_CN);
}

}
