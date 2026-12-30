// -*-Mode: C++;-*-
//
//  Backbone spline-trace renderer class
//
//  $Id: TubeRenderer.cpp,v 1.10 2010/11/03 11:34:20 rishitani Exp $

#include <common.h>

#include "TubeRenderer.hpp"

#include <modules/molstr/MolCoord.hpp>
#include <modules/molstr/MolChain.hpp>
#include <modules/molstr/MolResidue.hpp>
#include <modules/molstr/ResidIterator.hpp>

#include <gfx/DisplayContext.hpp>

//#include <molstr/ResiToppar.hpp>
//#include <molstr/ResiLink.hpp>
#include <modules/molstr/RampScalar.hpp>
#include <qlib/LPropEvent.hpp>

using namespace molvis;
using namespace molstr;

TubeRenderer::TubeRenderer()
     : super_t(), m_pts(MB_NEW TubeSection())
{
  super_t::setupParentData("section");

  m_pWidthScheme = ScalarScheme::createDefaultS();

  m_dPuttyScl = 3.0;
  m_dPuttyLoScl = 3.0;
  m_nPuttyMode = TBR_PUTTY_OFF;
  m_nPuttyTgt = TBR_PUTTY_BFAC;

  //resetAllProps();
}

TubeRenderer::~TubeRenderer()
{
}

const char *TubeRenderer::getTypeName() const
{
  return "tube";
}

/////////////////////////////////////////////////////

void TubeRenderer::preRender(DisplayContext *pdc)
{
  pdc->setLighting(true);
}

void TubeRenderer::beginRend(DisplayContext *pdl)
{
  // The width is multiplied in renderSplineTo()
  if (!m_pts->isValid())
    m_pts->setupSectionTable(1.0);

  super_t::beginRend(pdl);

  setupWidthTable();
}

ScalarSchemePtr TubeRenderer::createNumericScheme() const
{
  const double w = m_pts->getWidth();
  if (m_nPuttyMode==TBR_PUTTY_OFF)
    return ScalarSchemePtr(MB_NEW UniformScalar(w));

  // linear1: w/loscl -- w*hiscl for min -- max
  // scale1: w/loscl -- w -- w*hiscl for min -- mean -- max
  BfacScalar *pRes = MB_NEW BfacScalar(m_nPuttyTgt==TBR_PUTTY_OCC ? BfacScalar::BFS_OCC
                                                                  : BfacScalar::BFS_BFAC);
  pRes->setupRamp(RampScalar::RS_AUTO_PIVOT,
                  m_nPuttyMode==TBR_PUTTY_SCALE1 ? RampScalar::RS_CURVE_MEAN
                                                 : RampScalar::RS_CURVE_LINEAR,
                  w/m_dPuttyLoScl, w, w*m_dPuttyScl);
  return ScalarSchemePtr(pRes);
}

void TubeRenderer::setupWidthTable()
{
  m_widthTab.clear();

  MolCoordPtr pMol = getClientMol();
  if (pMol.isnull())
    return;

  ScalarEvaluator eval;
  eval.start(m_pWidthScheme, createNumericScheme(), pMol, this);

  // All residues: the ends of a drawn segment may refer to the next one
  ResidIterator iter(pMol);
  for (iter.first(); iter.hasMore(); iter.next()) {
    MolAtomPtr pAtom = getPivotAtom(iter.get());
    if (!pAtom.isnull())
      m_widthTab[pAtom->getID()] = eval.getValue(pAtom);
  }

  eval.end();
}

/////////////////////////////////////////////////////

//virtual
void TubeRenderer::renderSplineTo(TubeMeshBuilder *pmb, SplineCoeff *pCoeff,
                                  const MolResiduePtr &pStartRes, double fstart,
                                  const MolResiduePtr &pEndRes, double fend)
{
  // Calculate num of drawing points "ndelta"
  const int naxdet = getAxialDetail();
  int ndelta = (int) ::floor( (fend-fstart)* naxdet );
  if (ndelta<=0) {
    // degenerated (single point)
    // TO DO: impl
    return;
  }
  const double fdelta = (fend-fstart)/double(ndelta);

  // All drawing goes through the mesh builder
  const bool bColor = pmb->wantColor();
  const bool bName = pmb->wantName();

  pmb->setLighting(true);
  pmb->setPolygonMode(DisplayContext::POLY_FILL_NORGLN);
  //pdl->setPolygonMode(DisplayContext::POLY_LINE);

  // ???
  // pdl->color(pCol);

  // Declare Vector variables used in the loop
  Vector4D bnorm, vpt, e11, e12, e21, e22, f1, f2;
  Vector4D prev_bnorm, prev_e1, prev_e2, prev_f;
  // widths of the current and previous drawing points. e11/e12 (e21/e22) are
  // unit vectors, so that the normals do not vanish where the width is zero.
  double width, prev_width = 0.0;
  Vector4D g1, g2, dg1, dg2;

  // Color objects used in the loop
  ColorPtr pCol, pPrevCol;
  // Hit names (pick pass) of the current and previous drawing points
  int hitName = -1;
  // parameter of the previous drawing point, and whether a strip has been
  // drawn (its ring can be shared)
  double prev_par = fstart;
  bool bRingDrawn = false;

  // Main loop for each drawing point
  //  i: drawing point index from 0 to ndelta
  //  par: spline coeffcient parameter (from fstart to fend)

  int i, j;
  for (i=0; i<=ndelta; i++) {
    double par = fstart + double(i)*fdelta; ///double( naxdet );

    // The geometry-only update skips the color/name computation
    if (bColor)
      pCol = calcColor(par, pCoeff);
    if (bName)
      hitName = calcHitName(par, pCoeff);
    pmb->loadName(hitName);

    width = getWidthAt(par, pCoeff);

    pCoeff->interpNormal(par, &bnorm);
    pCoeff->interpAxis(par, &f1, &vpt);

    /*
    e12 = ( bnorm - f1 ).normalize();
    e11 = ( e12.cross(vpt) ).normalize();
     */

    double vlen = vpt.length();
    Vector4D e10 = vpt.divide(vlen);
    Vector4D bnf = bnorm - f1;
    Vector4D v12 = bnf-e10.scale(e10.dot(bnf));
    e12 = v12.normalize();
    e11 = e12.cross(e10);

    e21 = prev_e1, e22 = prev_e2, f2 = prev_f;

    if (i==0) {
      // Starting point of the segment:
      prev_e1 = e11;
      prev_e2 = e12;
      prev_f = f1;
      prev_width = width;
      pPrevCol = pCol;

      if (width>0.0 && (!isSegEndFade() || !isSegEnd(par, pCoeff))) {
        // make the tube cap.
        pmb->color(pCol);
        m_pts->makeCap(pmb, true, getStartCapType(), f1, vpt,
                       e11.scale(width), e12.scale(width));
      }
      continue;
    }

    if ((e11.isZero() || e12.isZero()) &&
        (!e21.isZero() && !e22.isZero())) {
      e11 = e21;
      e12 = e22;
    }
    else if ((e21.isZero() || e22.isZero()) &&
             (!e11.isZero() && !e12.isZero())) {
      e21 = e11;
      e22 = e12;
    }

    //
    // Render tube body
    //

    //std::deque<Vector4D> tmpv;
    // Hit names (pick pass): one name for the whole segment strip, so the
    // residue boundary lies on a ring (see TubeSection::doTess).
    pmb->loadName(hitName);
    // Draw only the new ring if the previous strip's ring can be reused
    const bool bBand = bRingDrawn && pmb->hasRing() && canShareRing(prev_par, par, pCoeff);
    if (bBand)
      pmb->startRingBand();
    else
      pmb->startRingStrip();

    for (j=0; j<=m_pts->getSize(); j++) {
      g1 = m_pts->getVec(j, e11, e12).scale(width);
      dg1 = m_pts->getNormVec(j, e11, e12);
      pmb->normal(dg1);
      pmb->color(pCol);
      pmb->vertex(f1+g1);
      if (bBand) continue;

      g2 = m_pts->getVec(j, e21, e22).scale(prev_width);
      dg2 = m_pts->getNormVec(j, e21, e22);
      pmb->normal(dg2);
      if (isSmoothColor())
        pmb->color(pPrevCol);
      pmb->vertex(f2+g2);

      //tmpv.push_back(f1+g1);
      //tmpv.push_back(f1+g1+dg1.scale(0.2));
    }

    pmb->end();
    bRingDrawn = true;

    //pdl->startLines();
    //BOOST_FOREACH (const Vector4D &elem, tmpv) {
    //pdl->vertex(elem);
    //}
    //pdl->end();

    // Post processing
    if (i==ndelta) {
      if (width>0.0 && (!isSegEndFade() || !isSegEnd(par, pCoeff))) {
        // make cap at the end point.
        pmb->color(pCol);
        m_pts->makeCap(pmb, false, getEndCapType(), f1, vpt,
                       e11.scale(width), e12.scale(width));
      }
    }

    prev_e1 = e11;
    prev_e2 = e12;
    prev_f = f1;
    prev_width = width;
    pPrevCol = pCol;
    prev_par = par;
  }
  
  pmb->setLighting(false);

}

double TubeRenderer::getWidthAt(double par, SplineCoeff *pCoeff) const
{
  const int nprev = int(::floor(par));
  const int nnext = int(::ceil(par));
  const double rho = par - double(nprev);

  // pivots kept in the spline topology (raw pointers: this runs in the
  // parallel coordinate update too)
  auto widthOf = [&](int ires, double &w) {
    const MolAtom *pAtom = pCoeff->getPivot(ires);
    if (pAtom==NULL)
      return false;
    auto iter = m_widthTab.find(pAtom->getID());
    if (iter==m_widthTab.end())
      return false;
    w = iter->second;
    return true;
  };

  double w1 = 0.0, w2 = 0.0;
  const bool b1 = widthOf(nprev, w1);
  const bool b2 = widthOf(nnext, w2);

  // linear interpolation between two residues (if both exist)
  if (!b2 || rho<F_EPS4)
    return b1 ? w1 : w2;
  if (!b1 || 1.0-F_EPS4<rho)
    return w2;
  return w1 * (1.0-rho) + w2 * rho;
}

void TubeRenderer::propChanged(qlib::LPropEvent &ev)
{
  if (ev.getParentName().equals("section")||
      ev.getParentName().startsWith("section.") ||
      ScalarScheme::isChanged(ev, "width_scheme")) {
    invalidateDisplayCache();
  }

  super_t::propChanged(ev);
}

