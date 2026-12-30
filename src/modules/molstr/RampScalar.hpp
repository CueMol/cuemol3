// -*-Mode: C++;-*-
//
//  Scalar schemes made from a quantity of the atoms (B-factor, distance from
//  the center, atom property), mapped onto a range of values.
//

#ifndef RAMP_SCALAR_HPP_INCLUDED
#define RAMP_SCALAR_HPP_INCLUDED

#include "molstr.hpp"

#include <qlib/Vector4D.hpp>
#include <qlib/mcutils.hpp>

#include "ScalarScheme.hpp"

class RampScalar_wrap;
class BfacScalar_wrap;
class AtomPropScalar_wrap;

namespace molstr {

  /// Common base: maps the quantity of a subclass onto [lowval, highval]
  class MOLSTR_API RampScalar : public ScalarScheme
  {
    MC_SCRIPTABLE;

    friend class ::RampScalar_wrap;

  public:
    /// Where the range of the quantity is taken from
    enum {
      RS_AUTO_NONE = 0,   ///< lowpar / highpar
      RS_AUTO_MOL = 1,    ///< all atoms of the molecule
      RS_AUTO_REND = 2,   ///< the atoms the renderer draws
      RS_AUTO_PIVOT = 3,  ///< the pivot atoms of the residues a main-chain renderer draws
    };

    enum {
      RS_CURVE_LINEAR = 0,  ///< one line from lowval to highval
      RS_CURVE_MEAN = 1,    ///< two lines, meeting in midval at the mean
    };

  private:
    int m_nAuto;
    int m_nCurve;
    double m_dLowPar;
    double m_dHighPar;
    double m_dLowVal;
    double m_dMidVal;
    double m_dHighVal;

    /// Range and mean of the quantity in the current pass (automatic range)
    double m_dAutoLo;
    double m_dAutoHi;
    double m_dAutoMean;

    void calcRange(MolCoordPtr pMol, Renderer *pRend);

  protected:
    RampScalar();

    /// The quantity of an atom; false if the atom does not have it
    virtual bool getQuantity(const MolAtomPtr &pAtom, double &q) const = 0;

  public:
    ~RampScalar() override;

    bool start(MolCoordPtr pMol, Renderer *pRend) override;
    bool getAtomValue(MolAtomPtr pAtom, double &value) override;

    /// Set the automatic range and the curve
    void setupRamp(int nAuto, int nCurve, double lowval, double midval, double highval);
  };

  /////////////////////////////////////

  /// By B-factor or occupancy
  class MOLSTR_API BfacScalar : public RampScalar
  {
    MC_SCRIPTABLE;
    MC_CLONEABLE;

    friend class ::BfacScalar_wrap;

  public:
    enum {
      BFS_BFAC = 1,
      BFS_OCC = 2,
    };

  private:
    int m_nSource;

  protected:
    bool getQuantity(const MolAtomPtr &pAtom, double &q) const override;

  public:
    BfacScalar();
    explicit BfacScalar(int nSource);
    ~BfacScalar() override;
  };

  /////////////////////////////////////

  /// By the distance from the center of the molecule
  class MOLSTR_API DistScalar : public RampScalar
  {
    MC_SCRIPTABLE;
    MC_CLONEABLE;

  private:
    qlib::Vector4D m_vCenter;

  protected:
    bool getQuantity(const MolAtomPtr &pAtom, double &q) const override;

  public:
    DistScalar();
    ~DistScalar() override;

    bool start(MolCoordPtr pMol, Renderer *pRend) override;
  };

  /////////////////////////////////////

  /// By a numeric atom property. No value for the atoms without the property.
  class MOLSTR_API AtomPropScalar : public RampScalar
  {
    MC_SCRIPTABLE;
    MC_CLONEABLE;

    friend class ::AtomPropScalar_wrap;

  public:
    enum {
      APS_CONV_NONE = 0,    ///< the property is the value
      APS_CONV_LINEAR = 1,  ///< mapped onto the range of values
    };

  private:
    LString m_propname;
    int m_nConvert;
    double m_dFactor;

  protected:
    bool getQuantity(const MolAtomPtr &pAtom, double &q) const override;

  public:
    AtomPropScalar();
    ~AtomPropScalar() override;

    bool start(MolCoordPtr pMol, Renderer *pRend) override;
    bool getAtomValue(MolAtomPtr pAtom, double &value) override;
  };

}

#endif
