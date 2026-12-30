// -*-Mode: C++;-*-
//
//  Scalar scheme with a list of (selection, value) pairs.
//  The numeric counterpart of PaintColoring.
//

#ifndef PAINT_SCALAR_HPP_INCLUDED
#define PAINT_SCALAR_HPP_INCLUDED

#include "molstr.hpp"

#include <qsys/qsys.hpp>

#include "ScalarScheme.hpp"
#include "Selection.hpp"

#include <vector>

namespace molstr {

  /// The first matching entry decides; an atom that matches none has no value.
  class MOLSTR_API PaintScalar : public ScalarScheme
  {
    MC_SCRIPTABLE;
    MC_CLONEABLE;

  private:
    typedef ScalarScheme super_t;

    struct Entry
    {
      SelectionPtr pSel;
      double value;
    };

    std::vector<Entry> m_entries;

  public:
    PaintScalar();
    ~PaintScalar() override;

    bool getAtomValue(MolAtomPtr pAtom, double &value) override;

    //////////////////////////////////////////////////////

    int getSize() const { return int(m_entries.size()); }

    void clear();
    void append(const SelectionPtr &pSel, double value);

    /// Insert before the index (append if the index is out of range)
    void insertBefore(int ind, const SelectionPtr &pSel, double value);

    double getValueAt(int ind) const;
    SelectionPtr getSelAt(int ind) const;

    bool removeAt(int ind);
    bool changeAt(int ind, const SelectionPtr &pSel, double value);

    //////////////////////////////////////////////////////
    // Serialization of the entries

    void writeTo2(qlib::LDom2Node *pNode) const override;
    void readFrom2(qlib::LDom2Node *pNode) override;

  private:
    bool isValidIndex(int ind) const { return 0 <= ind && ind < getSize(); }

    void removeAtImpl(int ind);

    qsys::ScenePtr getScene() const;

    void fireChanged();
  };

}

#endif
