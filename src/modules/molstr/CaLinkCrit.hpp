// -*-Mode: C++;-*-
//
//  Inter-residue link criterion of the CA link mode (MainChainRenderer)
//

#ifndef MOLSTR_CA_LINK_CRIT_HPP_INCLUDED
#define MOLSTR_CA_LINK_CRIT_HPP_INCLUDED

#include "molstr.hpp"

namespace molstr {

  /// Tells whether two protein residues (prev, then cur, both with a CA pivot)
  /// are linked in the CA link mode. The backbone bonds through the CA atoms,
  /// CA(prev)-C(prev), C(prev)-N(cur) and N(cur)-CA(cur), must all be within
  /// the distance PyMOL uses to bond two atoms. A residue with neither N nor C
  /// (a CA-only model) is linked by its residue number instead: the same
  /// number as prev, or the next one.
  /// The chain and the pivot atoms are checked by the caller.
  MOLSTR_API bool isCaLinked(const MolResiduePtr &pPrev, const MolResiduePtr &pCur);

}

#endif
