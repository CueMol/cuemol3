// -*-Mode: C++;-*-
//
// Connected-component ("dust") analysis of the marching-cubes triangle soup
// of MapSurfRenderer
//

#ifndef XTAL_MAP_SURF_DUST_HPP_INCLUDED
#define XTAL_MAP_SURF_DUST_HPP_INCLUDED

#include "xtal.hpp"

#include <qlib/LTypes.hpp>
#include <qlib/Box3D.hpp>
#include <qlib/Matrix4D.hpp>
#include <qlib/Vector4D.hpp>

#include <vector>

namespace xtal {

  /// One emission record of the marching-cubes build: a vertex position
  /// (cell-grid coordinates, pre-xform), its (possibly flipped) normal, and
  /// the lattice key identifying the vertex across neighboring cells
  /// (dust::packKey). Three consecutive records form one triangle.
  struct MCVert {
    qlib::Vector4D pos;
    qlib::Vector4D norm;
    qlib::quint64 key;
    /// The record belongs to a border cap (the flat faces closing the
    /// surface at the range boundary), not to the isosurface itself
    bool cap = false;
  };
  typedef std::vector<MCVert> MCVertBuf;

  namespace dust {

    /// Metrics (values of the dust_metric property)
    enum {
      METRIC_SIZE = 0,
      METRIC_AREA = 1,
      METRIC_VOLUME = 2,
      METRIC_SIZE_RANK = 3,
      METRIC_AREA_RANK = 4,
      METRIC_VOLUME_RANK = 5,
    };

    /// Axis id of a lattice node key (edge keys use the edge axis 0..2)
    constexpr int KEY_NODE = 3;

    /// Lattice key of a vertex: the lower lattice node of the grid edge the
    /// vertex lies on (cell-grid coordinates relative to the range start,
    /// 20 bits per axis) and the edge axis (0..2), or KEY_NODE for a vertex
    /// on a lattice node (cap corners). Exact, unlike the interpolated
    /// coordinates, which differ in the last bits between the two cells
    /// sharing an edge.
    inline qlib::quint64 packKey(int gx, int gy, int gz, int axis)
    {
      return (qlib::quint64(qlib::quint32(gx) & 0xFFFFFu) << 42) |
             (qlib::quint64(qlib::quint32(gy) & 0xFFFFFu) << 22) |
             (qlib::quint64(qlib::quint32(gz) & 0xFFFFFu) << 2) | qlib::quint64(axis & 3);
    }

    /// Statistics of one connected component
    struct Comp {
      /// Longest side of the world-coordinate bounding box (Angstrom)
      double size;
      /// Surface area (Angstrom^2)
      double area;
      /// Enclosed volume (Angstrom^3); open boundaries are closed by a fan
      /// to the center of the component's world box
      double volume;
      /// Bounding box in cell-grid coordinates (the space of m_meshBox)
      qlib::Box3D box;
      /// Number of vertex records (3 per triangle)
      size_t nverts;
    };

    /// Label the triangles of the soup by connected component (triangles
    /// sharing a vertex key are connected) and measure each component in
    /// world coordinates (xf: cell-grid -> world). triComp gets one entry
    /// per triangle, in the order of the slabs.
    void labelComponents(const std::vector<MCVertBuf> &slabs,
                         const qlib::Matrix4D &xf,
                         std::vector<int> &triComp,
                         std::vector<Comp> &comps);

    /// Line version, for the contour mesh (MapMeshRenderer): label the line
    /// segments by connected component (segments sharing an end-point key
    /// are connected) and measure each component's size. keys holds 2
    /// entries and pos 6 floats (two cell-grid points) per segment. Lines
    /// have no faces: area and volume stay 0, nverts counts 2 per segment.
    void labelLineComponents(const std::vector<qlib::quint64> &keys,
                             const std::vector<float> &pos,
                             const qlib::Matrix4D &xf,
                             std::vector<int> &segComp,
                             std::vector<Comp> &comps);

    /// Metric value of a component (the rank metrics use their base metric)
    double metricValue(const Comp &c, int metric);

    /// Component indices sorted by the metric, largest first (ties keep the
    /// labeling order, so the result is deterministic)
    void sortComps(const std::vector<Comp> &comps, int metric,
                   std::vector<int> &order);

    /// Number of leading components of order to keep. limit<=0 keeps all;
    /// the threshold metrics keep the values greater than limit, the rank
    /// metrics keep the max(1, floor(limit)) largest.
    int keepCount(const std::vector<Comp> &comps,
                  const std::vector<int> &order, int metric, double limit);

  }  // namespace dust

}  // namespace xtal

#endif
