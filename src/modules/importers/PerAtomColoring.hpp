// -*-Mode: C++;-*-
//
//  Per-atom colour table (PyMOL's "the colour is the atom's") held as a
//  molecule's own coloring
//

#ifndef PER_ATOM_COLORING_HPP_
#define PER_ATOM_COLORING_HPP_

#include "importers.hpp"

#include <gfx/AbstractColor.hpp>
#include <qlib/mcutils.hpp>

#include <modules/molstr/ColoringScheme.hpp>
#include <modules/molstr/CPKColoring.hpp>
#include <modules/molstr/Selection.hpp>

#include <vector>

namespace importers {

  using gfx::ColorPtr;
  using molstr::MolAtomPtr;
  using molstr::MolCoordPtr;
  using molstr::SelectionPtr;

  /// A colour per atom, set on a molecule's `coloring` property and read by
  /// its renderers through `$molcol`. Written by the PSE importer and the
  /// console dialects only (no GUI editor).
  ///
  /// In memory the table is indexed by atom ID; on save the atoms are named
  /// (chain, residue, name, altloc) because atom IDs change when a scene is
  /// read back. A read table is resolved to IDs against the molecule the
  /// first time it is used. An atom without an entry takes its element's
  /// colour, a carbon the table's carbon colour (`col_C`).
  ///
  /// Edits go to a new object (copyFrom / initFrom, then paint), which then
  /// replaces the molecule's `coloring` as a property, so undo and redraw
  /// come from the property change.
  class IMPORTERS_API PerAtomColoring : public molstr::ColoringScheme
  {
    MC_SCRIPTABLE;
    MC_CLONEABLE;

    typedef molstr::ColoringScheme super_t;

  public:
    /// Carbon colour of an atom without an entry (persistent property)
    ColorPtr m_colC;

  private:
    /// atom ID -> ARGB code; 0 = no entry
    std::vector<qlib::quint32> m_cols;

    /// One named entry of a read table, not yet resolved to atom IDs.
    struct NamedEntry {
      bool bResid;           ///< a residue range (all of its atoms)
      LString chain;
      LString from, to;      ///< residue indices (to: ranges only)
      LString name;          ///< atom name (atom entries only)
      char conf;             ///< altloc (atom entries only)
      qlib::quint32 code;
    };
    std::vector<NamedEntry> m_named;
    bool m_bResolved;

    /// The molecule the IDs refer to (set by initFrom / paint / resolve)
    qlib::uid_t m_nMolID;

    /// Element colours for atoms without an entry
    molstr::CPKColoring m_cpk;

  public:
    PerAtomColoring();
    PerAtomColoring(const PerAtomColoring &r);
    ~PerAtomColoring() override;

    bool start(MolCoordPtr pMol, qsys::Renderer *pRend) override;
    bool getAtomColor(MolAtomPtr pAtom, ColorPtr &color) override;

    //////////
    // Editing (scripting interface)

    /// Fill the table from the molecule's current coloring. From the CueMol
    /// default paint (or a solid one) only carbons (and nucleic P) are
    /// copied, so the other atoms keep their element colours, which come
    /// from the renderers' CPK coloring there; any other coloring (rainbow,
    /// B-factor) is copied for every atom.
    void initFrom(const MolCoordPtr &pMol);

    /// Copy another table (resolved against pMol first).
    void copyFrom(const MolCoordPtr &pMol, const qlib::LScrSp<PerAtomColoring> &pSrc);

    /// Set the colour of the atoms pSel selects.
    void paint(const MolCoordPtr &pMol, const SelectionPtr &pSel, const ColorPtr &pCol);

    /// Colour the atoms pSel selects by a value, interpolating in RGB over
    /// `colors` (comma-separated colour strings) from min to max.
    /// what: "b" / "q" (min / max NaN: the selected atoms' own range),
    /// "resi" (residue order) or "count" (atom order); for the last two,
    /// perChain restarts the order in each chain.
    void paintBy(const MolCoordPtr &pMol, const SelectionPtr &pSel, const LString &what,
                 double min, double max, const LString &colors, bool perChain);

    /// Set one atom's colour by ID (a reader filling the table atom by atom).
    void setAtomCode(const MolCoordPtr &pMol, int aid, qlib::quint32 argb);

    /// Number of atoms with an entry (for tests and the console's checks)
    int getEntryCount(const MolCoordPtr &pMol);

    /// RGB code (0xRRGGBB) of the first atom pSel selects, as this coloring
    /// gives it (element colour without an entry); -1 when none is selected
    int getColorCode(const MolCoordPtr &pMol, const SelectionPtr &pSel);

    //////////
    // Serialization

    void writeTo2(qlib::LDom2Node *pNode) const override;
    void readFrom2(qlib::LDom2Node *pNode) override;

  private:
    /// Resolve a read table to the atom IDs of pMol (once).
    void ensureResolved(const MolCoordPtr &pMol);
    void copyImpl(const MolCoordPtr &pMol, PerAtomColoring &src);
    void setCode(int aid, qlib::quint32 code);
    qlib::quint32 codeOf(int aid) const;
    const molstr::MolCoord *molOf() const;
    LString encode(const molstr::MolCoord *pMol) const;
  };

}

#endif
