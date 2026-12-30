// -*-Mode: C++;-*-
//
//  Scalar scheme: atom -> number function objects (radius, width, ...).
//  The numeric counterpart of the coloring schemes.
//

#ifndef SCALAR_SCHEME_HPP_INCLUDED
#define SCALAR_SCHEME_HPP_INCLUDED

#include "molstr.hpp"

#include <qlib/LScrObjects.hpp>
#include <qlib/LScrSmartPtr.hpp>
#include <qlib/mcutils.hpp>

#include "MolAtom.hpp"

class UniformScalar_wrap;
class ElemScalar_wrap;

namespace qsys { class Renderer; }
namespace qlib { class LPropEvent; }

namespace molstr {

  using qsys::Renderer;

  class MOLSTR_API ScalarScheme : public qlib::LSimpleCopyScrObject
  {
    MC_SCRIPTABLE;

  public:
    ~ScalarScheme() override;

    /// Initialization (called before a pass that asks for values)
    virtual bool start(MolCoordPtr pMol, Renderer *pRend);

    /// Get the value of an atom (angstrom). False: this scheme has no value
    /// for the atom, and the renderer's numeric properties decide.
    virtual bool getAtomValue(MolAtomPtr pAtom, double &value) = 0;

    /// Finalization (called after the pass)
    virtual void end();

    /// Default value of the scheme properties (DefaultScalar)
    static ScalarSchemePtr createDefaultS();

    /// True if the event tells of a change of the scheme property itself, or
    /// of anything inside it
    static bool isChanged(const qlib::LPropEvent &ev, const LString &propnm);
  };

  /////////////////////////////////////

  /// No value for any atom: the numeric properties of the renderer are used.
  /// It has no property, since the default object is shared by the renderers.
  class MOLSTR_API DefaultScalar : public ScalarScheme
  {
    MC_SCRIPTABLE;
    MC_CLONEABLE;

  public:
    DefaultScalar() {}
    ~DefaultScalar() override;

    bool getAtomValue(MolAtomPtr pAtom, double &value) override;
  };

  /////////////////////////////////////

  /// The same value for all atoms
  class MOLSTR_API UniformScalar : public ScalarScheme
  {
    MC_SCRIPTABLE;
    MC_CLONEABLE;

    friend class ::UniformScalar_wrap;

  private:
    // The property is "val": an attribute named "value" is taken as the value
    // of the XML node itself when a file is read.
    double m_dVal;

  public:
    UniformScalar();
    explicit UniformScalar(double value);
    ~UniformScalar() override;

    bool getAtomValue(MolAtomPtr pAtom, double &value) override;
  };

  /////////////////////////////////////

  /// A value per element, multiplied by factor
  class MOLSTR_API ElemScalar : public ScalarScheme
  {
    MC_SCRIPTABLE;
    MC_CLONEABLE;

    friend class ::ElemScalar_wrap;

  private:
    double m_val_H;
    double m_val_C;
    double m_val_N;
    double m_val_O;
    double m_val_S;
    double m_val_P;
    double m_val_X;
    double m_dFactor;

  public:
    ElemScalar();
    ElemScalar(double h, double c, double n, double o, double s, double p, double x);
    ~ElemScalar() override;

    bool getAtomValue(MolAtomPtr pAtom, double &value) override;
  };

  /////////////////////////////////////

  /// Evaluates a renderer's scheme over a pass, with the numeric properties
  /// (as a scheme built for the pass) deciding the atoms it has no value for.
  class MOLSTR_API ScalarEvaluator
  {
  private:
    ScalarSchemePtr m_pScheme;
    ScalarSchemePtr m_pNumeric;

  public:
    /// @param pScheme  scheme property of the renderer
    /// @param pNumeric scheme made from the numeric properties; it must have a
    ///                 value for every atom
    void start(const ScalarSchemePtr &pScheme, const ScalarSchemePtr &pNumeric,
               MolCoordPtr pMol, Renderer *pRend);

    /// Value of the atom; negative values and NaN are 0
    double getValue(MolAtomPtr pAtom) const;

    void end();
  };

}

#endif
