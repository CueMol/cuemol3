//
// Unit tests for the distance-field molecular surface builder
// (the "distfield" algorithm of the dsurface renderer).
//

#include <gtest/gtest.h>
#include <common.h>

#include <qlib/Vector4D.hpp>
#include "surface/DistFieldSurfBuilder.hpp"
#include "surface/DistMapMarchingCubes.hpp"

#include <algorithm>
#include <cmath>
#include <map>
#include <utility>
#include <vector>

using qlib::Vector4D;
using surface::DistFieldSurfBuilder;
using surface::DistMapMarchingCubes;
using surface::MSVert;
using surface::MSFace;

namespace {

  Vector4D vertPos(const MSVert &v)
  {
    return Vector4D(v.x, v.y, v.z);
  }

  // Smallest (|vertex - center_a| - effRadius_a) over all atoms. For a point
  // on the union-of-balls surface this should be close to zero.
  double minSphereResidual(const Vector4D &p,
                           const std::vector<Vector4D> &centers,
                           const std::vector<double> &effRadii)
  {
    double best = 1.0e30;
    for (size_t a = 0; a < centers.size(); ++a) {
      const double d = (p - centers[a]).length() - effRadii[a];
      if (std::fabs(d) < std::fabs(best))
        best = d;
    }
    return best;
  }

}  // namespace

// A single atom: every vertex lies on a sphere around it, with a normal
// pointing away from the centre. The SAS inflates the atom radius by the
// probe radius; the VDW surface uses the atom radius and ignores the probe;
// the SES of an isolated atom is its VDW sphere (the probe cannot create a
// reentrant region, and the outer probe shell at R + 2 * probe is pruned).
TEST(DistFieldSurfTest, SingleSphere)
{
  const double probe = 1.4;
  struct Case {
    const char *what;
    int type;
    double R, spacing, surfR;
  };
  const Case cases[] = {
      {"SAS", DistFieldSurfBuilder::SURF_SAS, 3.0, 0.25, 3.0 + probe},
      {"VDW", DistFieldSurfBuilder::SURF_VDW, 2.0, 0.2, 2.0},
      {"SES", DistFieldSurfBuilder::SURF_SES, 3.0, 0.25, 3.0},
  };
  for (const Case &c : cases) {
    SCOPED_TRACE(c.what);
    DistFieldSurfBuilder b;
    b.setSurfType(c.type);
    b.setProbeRadius(probe);
    b.setGridSpacing(c.spacing);
    b.addAtom(Vector4D(0, 0, 0), c.R, 0);
    b.build();

    const std::vector<MSVert> &verts = b.getVerts();
    ASSERT_GT(verts.size(), 100u);
    ASSERT_GT(b.getFaces().size(), 100u);

    const double tol = 2.0 * c.spacing;
    for (size_t i = 0; i < verts.size(); ++i) {
      const Vector4D p = vertPos(verts[i]);
      ASSERT_NEAR(p.length(), c.surfR, tol) << "vertex " << i;
      const Vector4D n(verts[i].nx, verts[i].ny, verts[i].nz);
      ASSERT_GT(n.dot(p), 0.0) << "vertex " << i;
    }
  }
}

// Two overlapping atoms. SAS: every vertex lies on the union-of-balls
// boundary, i.e. on the nearest inflated sphere. SES: every vertex lies in
// the shell between the VDW surface and the SAS (the outer probe shell is
// pruned and nothing is inside the VDW volume).
TEST(DistFieldSurfTest, TwoAtoms)
{
  const double R = 2.0;
  const double probe = 1.4;
  const double spacing = 0.25;
  const double tol = 2.0 * spacing;

  std::vector<Vector4D> centers;
  centers.push_back(Vector4D(0, 0, 0));
  centers.push_back(Vector4D(3.0, 0, 0));
  const std::vector<double> effRadii(2, R + probe);
  const std::vector<double> vdwRadii(2, R);

  const int types[2] = {DistFieldSurfBuilder::SURF_SAS, DistFieldSurfBuilder::SURF_SES};
  for (int type : types) {
    DistFieldSurfBuilder b;
    b.setSurfType(type);
    b.setProbeRadius(probe);
    b.setGridSpacing(spacing);
    b.addAtom(centers[0], R, 0);
    b.addAtom(centers[1], R, 1);
    b.build();

    const std::vector<MSVert> &verts = b.getVerts();
    ASSERT_GT(verts.size(), 200u) << "type " << type;
    for (size_t i = 0; i < verts.size(); ++i) {
      const Vector4D p = vertPos(verts[i]);
      if (type == DistFieldSurfBuilder::SURF_SAS) {
        ASSERT_NEAR(minSphereResidual(p, centers, effRadii), 0.0, tol) << "SAS vertex " << i;
      }
      else {
        const double dmin =
            std::min((p - centers[0]).length(), (p - centers[1]).length());
        ASSERT_GT(dmin, R - tol) << "SES vertex " << i;
        ASSERT_LT(dmin, R + probe + tol) << "SES vertex " << i;
      }
    }
  }
}

// Marching cubes welds the vertices shared between cells, so the mesh of a
// closed surface is closed by vertex index: every face index is in range,
// no triangle is degenerate, and every edge belongs to exactly two faces.
// The slab cap counts the surface by parity and depends on this. For the
// sphere it also means V - E + F = 2 with E = 3F / 2.
TEST(DistMapMarchingCubesTest, MeshIsWeldedAndClosed)
{
  const double R = 3.0;
  const double spacing = 0.3;

  DistFieldSurfBuilder b;
  b.setSurfType(DistFieldSurfBuilder::SURF_VDW);
  b.setGridSpacing(spacing);
  b.addAtom(Vector4D(0, 0, 0), R, 0);
  b.build();

  const std::vector<MSVert> &verts = b.getVerts();
  const std::vector<MSFace> &faces = b.getFaces();
  ASSERT_GT(verts.size(), 0u);
  ASSERT_GT(faces.size(), 0u);

  const quint32 nv = (quint32) verts.size();
  std::map<std::pair<quint32, quint32>, int> edges;
  for (size_t i = 0; i < faces.size(); ++i) {
    const quint32 v[3] = {faces[i].id1, faces[i].id2, faces[i].id3};
    for (int k = 0; k < 3; ++k) {
      ASSERT_LT(v[k], nv) << "face " << i;
      const quint32 p = v[k], q = v[(k + 1) % 3];
      ASSERT_NE(p, q) << "degenerate face " << i;
      ++edges[std::make_pair(std::min(p, q), std::max(p, q))];
    }
  }
  size_t nOpen = 0;
  for (const auto &e : edges)
    if (e.second != 2) ++nOpen;
  EXPECT_EQ(nOpen, 0u) << "edges not shared by exactly two faces";
  EXPECT_EQ(verts.size() * 2u, faces.size() + 4u);
}
