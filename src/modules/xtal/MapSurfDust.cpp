// -*-Mode: C++;-*-
//
// Connected-component ("dust") analysis of the marching-cubes triangle soup
//

#include <common.h>

#include "MapSurfDust.hpp"

#include <algorithm>
#include <cmath>
#include <numeric>
#include <utility>

namespace xtal {
namespace dust {

namespace {

  /// Union-find over triangle indices (path halving, union by index)
  class UnionFind
  {
  public:
    explicit UnionFind(size_t n) : m_parent(n)
    {
      std::iota(m_parent.begin(), m_parent.end(), 0u);
    }

    qlib::quint32 find(qlib::quint32 x)
    {
      while (m_parent[x] != x) {
        m_parent[x] = m_parent[m_parent[x]];
        x = m_parent[x];
      }
      return x;
    }

    void unite(qlib::quint32 a, qlib::quint32 b)
    {
      a = find(a);
      b = find(b);
      if (a == b)
        return;
      // the smaller root wins, so the labels do not depend on the order
      // of the unions
      if (a < b)
        m_parent[b] = a;
      else
        m_parent[a] = b;
    }

  private:
    std::vector<qlib::quint32> m_parent;
  };

  /// (vertex key, primitive index)
  typedef std::pair<qlib::quint64, qlib::quint32> KeyRec;

  /// Connect the primitives sharing a key (sort the records and unite the
  /// runs of equal keys) and give them dense component labels in the order
  /// of each component's first primitive. Returns the component count.
  int labelByKeys(std::vector<KeyRec> &keys, size_t nprims,
                  std::vector<int> &primComp)
  {
    std::sort(keys.begin(), keys.end());

    UnionFind uf(nprims);
    for (size_t i = 1; i < keys.size(); ++i) {
      if (keys[i].first == keys[i - 1].first)
        uf.unite(keys[i].second, keys[i - 1].second);
    }

    int ncomps = 0;
    primComp.assign(nprims, -1);
    std::vector<int> rootLabel(nprims, -1);
    for (size_t t = 0; t < nprims; ++t) {
      const qlib::quint32 r = uf.find(qlib::quint32(t));
      if (rootLabel[r] < 0)
        rootLabel[r] = ncomps++;
      primComp[t] = rootLabel[r];
    }
    return ncomps;
  }

  Comp emptyComp()
  {
    Comp c;
    c.size = c.area = c.volume = 0.0;
    c.box.setEmpty();
    c.nverts = 0;
    return c;
  }

  /// Longest side of a box
  double longestSide(const qlib::Box3D &b)
  {
    const qlib::Vector4D d = b.vend - b.vstart;
    return std::max(d.x(), std::max(d.y(), d.z()));
  }

}  // namespace

void labelComponents(const std::vector<MCVertBuf> &slabs,
                     const qlib::Matrix4D &xf, std::vector<int> &triComp,
                     std::vector<Comp> &comps)
{
  triComp.clear();
  comps.clear();

  // flat view of the records: slab index + offset per triangle
  size_t nverts = 0;
  for (size_t si = 0; si < slabs.size(); ++si)
    nverts += slabs[si].size();
  const size_t ntris = nverts / 3;
  if (ntris == 0)
    return;

  std::vector<const MCVert *> recs;
  recs.reserve(ntris * 3);
  for (size_t si = 0; si < slabs.size(); ++si) {
    const MCVertBuf &buf = slabs[si];
    // every cell emits whole triangles, so each slab holds a multiple of 3
    const size_t n = buf.size() - buf.size() % 3;
    for (size_t i = 0; i < n; ++i)
      recs.push_back(&buf[i]);
  }
  const size_t nrecs = recs.size();

  // 1. connect the triangles sharing a vertex key
  std::vector<KeyRec> keys(nrecs);
  for (size_t i = 0; i < nrecs; ++i)
    keys[i] = std::make_pair(recs[i]->key, qlib::quint32(i / 3));

  // 2. dense component labels in the order of the first triangle
  const int ncomps = labelByKeys(keys, ntris, triComp);
  std::vector<KeyRec>().swap(keys);
  comps.assign(ncomps, emptyComp());

  // 3. world positions, boxes and areas
  std::vector<qlib::Box3D> wbox(comps.size());
  for (size_t i = 0; i < wbox.size(); ++i)
    wbox[i].setEmpty();

  auto world = [&xf](const qlib::Vector4D &p) {
    qlib::Vector4D v(p);
    v.w() = 1.0;
    xf.xform4D(v);
    v.w() = 0.0;
    return v;
  };

  std::vector<qlib::Vector4D> wpos(nrecs);
  for (size_t i = 0; i < nrecs; ++i)
    wpos[i] = world(recs[i]->pos);

  for (size_t t = 0; t < ntris; ++t) {
    Comp &c = comps[triComp[t]];
    const qlib::Vector4D &v0 = wpos[t * 3];
    const qlib::Vector4D &v1 = wpos[t * 3 + 1];
    const qlib::Vector4D &v2 = wpos[t * 3 + 2];
    for (int k = 0; k < 3; ++k) {
      c.box.merge(recs[t * 3 + k]->pos);
      wbox[triComp[t]].merge(wpos[t * 3 + k]);
    }
    c.area += 0.5 * (v1 - v0).cross(v2 - v0).length();
    c.nverts += 3;
  }

  for (size_t ci = 0; ci < comps.size(); ++ci)
    comps[ci].size = longestSide(wbox[ci]);

  // 4. volumes: signed volume relative to the component's box center p0.
  //    Exact for a closed component; an open one counts as closed by a fan
  //    from its boundary to p0. Subtracting p0 also keeps small pieces far
  //    from the origin (large map ORIGIN) free of cancellation.
  for (size_t t = 0; t < ntris; ++t) {
    const int ci = triComp[t];
    const qlib::Box3D &wb = wbox[ci];
    const qlib::Vector4D p0((wb.vstart.x() + wb.vend.x()) * 0.5,
                            (wb.vstart.y() + wb.vend.y()) * 0.5,
                            (wb.vstart.z() + wb.vend.z()) * 0.5);
    const qlib::Vector4D a = wpos[t * 3] - p0;
    const qlib::Vector4D b = wpos[t * 3 + 1] - p0;
    const qlib::Vector4D c = wpos[t * 3 + 2] - p0;
    comps[ci].volume += a.dot(b.cross(c)) / 6.0;
  }
  for (size_t ci = 0; ci < comps.size(); ++ci)
    comps[ci].volume = std::fabs(comps[ci].volume);
}

void labelLineComponents(const std::vector<qlib::quint64> &keys,
                         const std::vector<float> &pos,
                         const qlib::Matrix4D &xf, std::vector<int> &segComp,
                         std::vector<Comp> &comps)
{
  segComp.clear();
  comps.clear();

  const size_t nsegs = keys.size() / 2;
  if (nsegs == 0)
    return;

  std::vector<KeyRec> recs(nsegs * 2);
  for (size_t i = 0; i < nsegs * 2; ++i)
    recs[i] = std::make_pair(keys[i], qlib::quint32(i / 2));
  const int ncomps = labelByKeys(recs, nsegs, segComp);
  std::vector<KeyRec>().swap(recs);
  comps.assign(ncomps, emptyComp());

  std::vector<qlib::Box3D> wbox(comps.size());
  for (size_t i = 0; i < wbox.size(); ++i)
    wbox[i].setEmpty();

  for (size_t i = 0; i < nsegs * 2; ++i) {
    const int ci = segComp[i / 2];
    qlib::Vector4D v(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
    comps[ci].box.merge(v);
    v.w() = 1.0;
    xf.xform4D(v);
    v.w() = 0.0;
    wbox[ci].merge(v);
    comps[ci].nverts++;
  }

  for (size_t ci = 0; ci < comps.size(); ++ci)
    comps[ci].size = longestSide(wbox[ci]);
}

double metricValue(const Comp &c, int metric)
{
  switch (metric) {
  case METRIC_AREA:
  case METRIC_AREA_RANK:
    return c.area;
  case METRIC_VOLUME:
  case METRIC_VOLUME_RANK:
    return c.volume;
  case METRIC_SIZE:
  case METRIC_SIZE_RANK:
  default:
    return c.size;
  }
}

void sortComps(const std::vector<Comp> &comps, int metric,
               std::vector<int> &order)
{
  order.resize(comps.size());
  std::iota(order.begin(), order.end(), 0);
  std::stable_sort(order.begin(), order.end(), [&](int a, int b) {
    return metricValue(comps[a], metric) > metricValue(comps[b], metric);
  });
}

int keepCount(const std::vector<Comp> &comps, const std::vector<int> &order,
              int metric, double limit)
{
  const int ncomps = int(order.size());
  if (!(limit > 0.0))
    return ncomps;

  if (metric == METRIC_SIZE_RANK || metric == METRIC_AREA_RANK ||
      metric == METRIC_VOLUME_RANK) {
    const double n = std::max(1.0, std::floor(limit));
    return n >= double(ncomps) ? ncomps : int(n);
  }

  int k = 0;
  while (k < ncomps && metricValue(comps[order[k]], metric) > limit)
    ++k;
  return k;
}

}  // namespace dust
}  // namespace xtal
