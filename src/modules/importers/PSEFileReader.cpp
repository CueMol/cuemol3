// -*-Mode: C++;-*-
//
//  PyMOL Session File Reader
//
// $Id: SceneXMLReader.cpp,v 1.14 2011/04/10 10:48:09 rishitani Exp $

#include <common.h>

#include "PSEFileReader.hpp"
#include <qsys/StreamManager.hpp>
#include <qsys/SceneEvent.hpp>

#include <qlib/FileStream.hpp>

#include <qlib/RangeSet.hpp>
#include <qlib/Matrix3D.hpp>
#include <qsys/Renderer.hpp>
#include <qsys/Camera.hpp>
#include <modules/molstr/MolCoord.hpp>
#include <modules/molstr/MolBond.hpp>
#include <modules/molstr/MolRenderer.hpp>
#include <modules/molstr/PaintScalar.hpp>
#include <modules/molstr/ScalarScheme.hpp>
#include <modules/molstr/SelCommand.hpp>
#include <modules/molstr/NameLabelRenderer.hpp>
#include <modules/molvis/AtomIntrRenderer.hpp>
#include <modules/molvis/BallStickRenderer.hpp>
#include <modules/molvis/CPK2Renderer.hpp>
#include <modules/molvis/TubeRenderer.hpp>
#include <modules/molvis/TubeSection.hpp>
#include <qsys/style/StyleMgr.hpp>
#include <qsys/style/StyleSet.hpp>
#include <modules/xtal/DensityMap.hpp>
#include <modules/xtal/MapRenderer.hpp>
#include <modules/symm/SymOpDB.hpp>

#include <modules/molvis/PaintColoring.hpp>
#include <gfx/MolColorRef.hpp>
#include <gfx/SolidColor.hpp>

#include <boost/foreach.hpp>

#include <algorithm>
#include <cmath>
#include <iterator>
#include <set>
#include <tuple>
#include <vector>
#include <memory>

#include "PickleInStream.hpp"
#include "PerAtomColoring.hpp"
#include "PSEConsts.hpp"

using namespace importers;
using qlib::LDom2Node;
using qlib::LDataSrcContainer;

using qsys::RendererPtr;
using qsys::Camera;
using qsys::CameraPtr;

using molstr::MolCoord;
using molstr::MolCoordPtr;
using molstr::MolAtom;
using molstr::MolAtomPtr;
using molstr::ResidIndex;

namespace {

/// Appends pAtom to pMol, renaming it when its name clashes with an atom
/// already in the residue. PyMOL allows duplicate atom names in a residue
/// (e.g. a ligand whose atoms are all named after their element), but
/// MolCoord identifies atoms by chain, residue and name, so the duplicates
/// would be dropped. The new names follow PDBFileReader::readAtom():
/// <name><NN> ("C00", "C01", ...), and <N><name><NN> ("1H00", ...) for
/// one-letter names past 100 duplicates.
/// @param rbRenamed set to true when the atom got a new name
/// @return the atom ID, or -1 when the atom could not be appended
int appendAtomRenamingDup(MolCoordPtr pMol, MolAtomPtr pAtom, bool &rbRenamed)
{
  const LString aname = pAtom->getName();
  rbRenamed = false;
  for (int inum = 0;; ++inum) {
    const int aid = pMol->appendAtom(pAtom);
    if (aid >= 0)
      return aid;

    // a failure other than a name clash is not retried
    MolAtomPtr pClash = pMol->getAtom(pAtom->getChainName(), pAtom->getResIndex(),
                                      pAtom->getName(), pAtom->getConfID());
    if (pClash.isnull())
      return -1;

    LString newname;
    if (inum < 100) {
      if (aname.length() > 2)
        return -1;
      newname = LString::format("%s%02d", aname.c_str(), inum % 100);
    }
    else {
      if (aname.length() > 1 || inum >= 1000)
        return -1;
      newname = LString::format("%d%s%02d", inum / 100, aname.c_str(), inum % 100);
    }
    pAtom->setName(newname);
    rbRenamed = true;
  }
}

}  // namespace

PSEFileReader::PSEFileReader()
  : m_pSet(NULL), m_bColorWarned(false), m_dPxPerAng(1.0), m_pMain(NULL)
{
}

PSEFileReader::~PSEFileReader()
{
  delete m_pSet;
}

int PSEFileReader::getCatID() const
{
  return IOH_CAT_SCEREADER;
}

/// attach to and lock the target object
void PSEFileReader::attach(ScenePtr pScene)
{
  // TO DO: lock scene
  m_pClient = pScene;
}
    
/// detach from the target object
ScenePtr PSEFileReader::detach()
{
  // TO DO: unlock scene
  ScenePtr p = m_pClient;
  m_pClient = ScenePtr();
  return p;
}

/// Get name of the reader
const char *PSEFileReader::getName() const
{
  return "psefile";
}

/// Get file-type description
const char *PSEFileReader::getTypeDescr() const
{
  return "PyMOL Session (*.pse)";
}

/// Get file extension
const char *PSEFileReader::getFileExt() const
{
  return "*.pse";
}

//////////////////////////////////////////////////

void PSEFileReader::setupSettingList(qlib::LVarList *pSet)
{
  if (m_pSet==NULL)
    m_pSet = new LVarList;
  else
    m_pSet->clearAndDelete();
  
  LVarList::iterator iter = pSet->begin();
  LVarList::iterator eiter = pSet->end();
  
  int nmax = 0;
  for (; iter!=eiter; ++iter) {
    qlib::LVarList *pTuple = (*iter)->getListPtr();
    int id = pTuple->getInt(0);
    nmax = qlib::max(nmax, id);
  }

  m_pSet->resize(nmax+1);

  iter = pSet->begin();
  // eiter = pSet->end();

  for (; iter!=eiter; ++iter) {
    qlib::LVarList *pTuple = (*iter)->getListPtr();
    int id = pTuple->getInt(0);
    // m_pSet owns its entries, so keep a copy of the setting value
    const LVariant *pval = pTuple->at(2);
    delete m_pSet->at(id);
    m_pSet->at(id) = (pval!=NULL) ? MB_NEW LVariant(*pval) : NULL;
  }
}

const LVariant *PSEFileReader::findSetting(int id) const
{
  auto it = m_objSet.find(id);
  if (it != m_objSet.end() && it->second != NULL)
    return it->second;
  if (m_pSet == NULL || id < 0 || id >= int(m_pSet->size()))
    return NULL;
  return m_pSet->at(id);
}

bool PSEFileReader::settingReal(int id, double &rval) const
{
  const LVariant *pv = findSetting(id);
  if (pv == NULL) return false;
  if (pv->isReal()) rval = pv->getRealValue();
  else if (pv->isInt()) rval = pv->getIntValue();
  else if (pv->isBool()) rval = pv->getBoolValue() ? 1.0 : 0.0;
  else return false;
  return true;
}

bool PSEFileReader::settingColor(int id, unsigned int &rargb)
{
  const LVariant *pv = findSetting(id);
  if (pv == NULL) return false;
  if (pv->isList()) {
    // a float3 setting: [r, g, b] in 0-1
    LVarList *pl = pv->getListPtr();
    if (pl->size() < 3) return false;
    unsigned int code = 0xFF000000u;
    for (int i = 0; i < 3; ++i) {
      const int c = int(std::lround(qlib::max(0.0, qlib::min(1.0, pl->getReal(i))) * 255.0));
      code |= (unsigned int)(c) << (16 - 8 * i);
    }
    rargb = code;
    return true;
  }
  if (!pv->isInt()) return false;
  const int ncol = pv->getIntValue();
  // -1: "default", which leaves the atoms' colours
  if (ncol < 0) return false;
  rargb = convColor(ncol);
  return true;
}

/// The colours the session defines (`set_color`): [name, index, [r, g, b], ...]
void PSEFileReader::procColors(LVarList *pColors)
{
  m_sessionColors.clear();
  if (pColors == NULL) return;
  for (LVariant *pElem : *pColors) {
    if (pElem == NULL || !pElem->isList()) continue;
    LVarList *pl = pElem->getListPtr();
    if (pl->size() < 3 || !pl->at(1)->isInt() || !pl->at(2)->isList()) continue;
    LVarList *rgb = pl->getList(2);
    if (rgb->size() < 3) continue;
    unsigned int code = 0xFF000000u;
    for (int i = 0; i < 3; ++i) {
      const int c = int(std::lround(qlib::max(0.0, qlib::min(1.0, rgb->getReal(i))) * 255.0));
      code |= (unsigned int)(c) << (16 - 8 * i);
    }
    m_sessionColors[pl->getInt(1)] = code;
  }
}

/// The object's own settings (`set name, value, object`): Object data [8], a
/// list of [id, type, value] or None.
void PSEFileReader::setupObjectSettings(LVarList *pObjData)
{
  m_objSet.clear();
  if (pObjData == NULL || pObjData->size() <= 8 || pObjData->at(8) == NULL || !pObjData->at(8)->isList())
    return;
  for (LVariant *pElem : *pObjData->getList(8)) {
    if (pElem == NULL || !pElem->isList()) continue;
    LVarList *pt = pElem->getListPtr();
    if (pt->size() < 3 || !pt->at(0)->isInt()) continue;
    m_objSet[pt->getInt(0)] = pt->at(2);
  }
}

/// Convert a PyMOL color index to the 0xAARRGGBB value of the "col" atom prop
unsigned int PSEFileReader::convColor(int ncol)
{
  // PyMOL encodes a direct RGB color as 0x40000000 | 0xRRGGBB. Negative
  // indices are PyMOL-internal (ramps, defaults) and have no table entry.
  if (ncol>=0 && (ncol & 0x40000000))
    return 0xFF000000u | (static_cast<unsigned int>(ncol) & 0x00FFFFFFu);

  auto sc = m_sessionColors.find(ncol);
  if (sc != m_sessionColors.end())
    return sc->second;

  if (ncol>=0 && ncol<int(std::size(PSE_colors)))
    return PSE_colors[ncol];

  if (!m_bColorWarned) {
    LOG_DPRINTLN("PSEFileReader> unknown color index %d, using white", ncol);
    m_bColorWarned = true;
  }
  noteSkipped("colours PyMOL works out when drawing (ramps and the like), shown white", m_curName);
  return PSE_colors[0];
}

namespace {

  /// Settings that change what PyMOL draws and that are not carried over,
  /// with PyMOL's default: a session also keeps some settings at their
  /// default value, which is no loss
  struct UnmappedSetting
  {
    int id;
    const char *name;
    double def;
  };

  const UnmappedSetting UNMAPPED_SETTINGS[] = {
    {PSESC_cartoon_loop_radius, "cartoon_loop_radius", 0.2},
    {PSESC_surface_carve_cutoff, "surface_carve_cutoff", 0.0},
  };

  bool numValue(const LVariant *pv, double &rval)
  {
    if (pv == NULL) return false;
    if (pv->isReal()) rval = pv->getRealValue();
    else if (pv->isInt()) rval = pv->getIntValue();
    else if (pv->isBool()) rval = pv->getBoolValue() ? 1.0 : 0.0;
    else return false;
    return true;
  }

  /// Whether a stored setting value differs from PyMOL's default
  bool differs(const LVariant *pv, const double *pdef, int ndef)
  {
    if (pv == NULL) return false;
    if (ndef == 1) {
      double val;
      return numValue(pv, val) && std::abs(val - pdef[0]) > 1.0e-6;
    }
    if (!pv->isList()) return false;
    LVarList *pl = pv->getListPtr();
    if (int(pl->size()) != ndef) return true;
    for (int i = 0; i < ndef; ++i) {
      double val;
      if (!numValue(pl->at(i), val) || std::abs(val - pdef[i]) > 1.0e-6) return true;
    }
    return false;
  }

  /// The name of a per-atom setting that the importer does not carry over
  LString atomSettingName(int id)
  {
    switch (id) {
    case PSESC_cartoon_transparency: return "cartoon_transparency";
    case PSESC_transparency: return "transparency";
    case PSESC_stick_radius: return "stick_radius";
    case PSESC_label_color: return "label_color";
    case PSESC_label_position: return "label_position";
    default: return LString::format("setting %d", id);
    }
  }

  /// PyMOL's object types the importer leaves out, by the type number
  const char *skippedObjectKind(int type)
  {
    switch (type) {
    case ObjectCallback: return "callback objects not read";
    case ObjectCGO: return "CGO objects not read";
    case ObjectGadget: return "gadget objects (colour ramps) not read";
    case ObjectCalculator: return "calculator objects not read";
    case ObjectSlice: return "slice objects not read";
    case ObjectAlignment: return "alignment objects not read";
    case ObjectVolume: return "volume objects not read";
    default: return NULL;
    }
  }

}  // namespace

void PSEFileReader::noteSkipped(const LString &kind, const LString &name)
{
  std::vector<LString> &names = m_skipped[kind];
  if (std::find(names.begin(), names.end(), name) == names.end())
    names.push_back(name);
}

void PSEFileReader::noteUnmappedSettings(bool bObject)
{
  const LString kind = "settings not carried over";
  for (const UnmappedSetting &us : UNMAPPED_SETTINGS) {
    const LVariant *pv = NULL;
    if (bObject) {
      auto it = m_objSet.find(us.id);
      if (it != m_objSet.end()) pv = it->second;
    }
    else if (m_pSet != NULL && us.id < int(m_pSet->size())) {
      pv = m_pSet->at(us.id);
    }
    if (differs(pv, &us.def, 1))
      noteSkipped(kind, us.name);
  }
}

/// The session's "unique_settings": [[unique id, [[setting id, type, value], ...]], ...],
/// the settings of single atoms and bonds (`set x, v, sel`, `set_bond`)
void PSEFileReader::noteAtomSettings(LVarList *pUnique)
{
  if (pUnique == NULL) return;
  for (LVariant *pElem : *pUnique) {
    if (pElem == NULL || !pElem->isList()) continue;
    LVarList *pEnt = pElem->getListPtr();
    if (pEnt->size() < 2 || !pEnt->at(1)->isList()) continue;
    for (LVariant *pSet : *pEnt->getList(1)) {
      if (pSet == NULL || !pSet->isList()) continue;
      LVarList *pt = pSet->getListPtr();
      if (pt->size() < 3 || !pt->at(0)->isInt() || !pEnt->at(0)->isInt()) continue;
      const int sid = pt->getInt(0);
      m_atomSet[pEnt->getInt(0)][sid] = pt->at(2);
      // carried over per atom: a surface's transparency and a sphere's scale
      if (sid != PSESC_transparency && sid != PSESC_sphere_scale)
        noteSkipped("per-atom and per-bond settings not carried over", atomSettingName(sid));
    }
  }
}

LString PSEFileReader::getWarnings() const
{
  // a few names per kind, so one line stays readable
  const size_t NMAX = 6;
  LString rval;
  for (const auto &ent : m_skipped) {
    LString line = ent.first;
    const std::vector<LString> &names = ent.second;
    std::vector<LString> shown;
    for (const LString &nm : names)
      if (!nm.isEmpty()) shown.push_back(nm);
    if (!shown.empty()) {
      line += ": ";
      for (size_t i = 0; i < shown.size() && i < NMAX; ++i) {
        if (i > 0) line += ", ";
        line += shown[i];
      }
      if (shown.size() > NMAX)
        line += LString::format(", ... (%d in all)", int(shown.size()));
    }
    if (!rval.isEmpty()) rval += "\n";
    rval += line;
  }
  return rval;
}

void PSEFileReader::read()
{
  //  LOG_DPRINTLN("PSEFileReader> File loaded: %s.", getPath().c_str());

/*
  qsys::SysConfig *pconf = qsys::SysConfig::getInstance();
  LString filename = pconf->convPathName("%%CONFDIR%%/data/python/pse_reader.py");

  pybr::PythonBridge *pb = pybr::PythonBridge::getInstance();
  LString arguments = LString::format("{\"filename\": \"%s\"}", getPath().c_str()); 
  pb->runFile3(filename, m_pClient->getUID(), 0, arguments);
*/
  
  LString localfile = getPath();
  
  qlib::FileInStream fis;
  fis.open(localfile);
  PickleInStream ois(fis);

  m_bColorWarned = false;
  m_skipped.clear();
  m_curName = LString();
  m_atomSet.clear();
  m_atomIds.clear();
  std::unique_ptr<LVariant> pTop(ois.getMap());

  if (!pTop->isDict())
    return;

  LVarDict *pDict = pTop->getDictPtr();

  //pDict->dump();

  int ver = pDict->getInt("version");
  LOG_DPRINTLN("PyMOL version %d", ver);

  LVarList *pView = pDict->getList("view");
  // m_pSet = pDict->getList("settings");
  m_objSet.clear();
  setupSettingList( pDict->getList("settings") );
  noteUnmappedSettings(false);
  {
    const LVariant *pu = pDict->lookup("unique_settings");
    noteAtomSettings(pu != NULL && pu->isList() ? pu->getListPtr() : NULL);
  }
  {
    const LVariant *pc = pDict->lookup("colors");
    procColors(pc != NULL && pc->isList() ? pc->getListPtr() : NULL);
  }
  {
    const LVariant *pm = pDict->lookup("main");
    m_pMain = pm != NULL && pm->isList() ? pm->getListPtr() : NULL;
  }
  procViewSettings(pView);
  m_pMain = NULL;

  // PyMOL's background is black unless the session set another
  {
    unsigned int bg = 0xFF000000u;
    settingColor(PSESC_bg_rgb, bg);
    m_pClient->setBgColor(gfx::ColorPtr(MB_NEW gfx::SolidColor(bg)));
  }

  LVarList *pNames = pDict->getList("names");
  procNames(pNames);

  //////////
  // fire the scene-loaded event
  {
    qsys::SceneEvent ev;
    ev.setTarget(m_pClient->getUID());
    ev.setType(qsys::SceneEvent::SCE_SCENE_ONLOADED);
    m_pClient->fireSceneEvent(ev);
  }
}

/// PyMOL's view as CueMol's camera, as the PyM console's set_view reads it
/// (tritium pymol-console viewMatrix.ts pymolToCam). The session keeps the
/// 4x4 rotation (column-major), the camera position, the origin, the front
/// and back planes and the orthoscopic flag (with the field of view).
void PSEFileReader::procViewSettings(LVarList *pView)
{
  if (pView == NULL || pView->size() < 25)
    return;
  double R[3][3];
  for (int c = 0; c < 3; ++c)
    for (int r = 0; r < 3; ++r)
      R[r][c] = pView->getReal(4 * c + r);
  const double px = pView->getReal(16), py = pView->getReal(17), pz = pView->getReal(18);
  const double ox = pView->getReal(19), oy = pView->getReal(20), oz = pView->getReal(21);
  const double front = pView->getReal(22), back = pView->getReal(23), flag = pView->getReal(24);

  const double distance = -pz;
  // the model point on the screen axis at the origin's depth
  const Vector4D center(ox - (R[0][0] * px + R[1][0] * py),
                        oy - (R[0][1] * px + R[1][1] * py),
                        oz - (R[0][2] * px + R[1][2] * py));
  // wide enough that neither of PyMOL's planes cuts into what CueMol shows
  const double slab = 2.0 * qlib::max(distance - front, back - distance);

  double fov = 20.0;
  settingReal(PSESC_field_of_view, fov);
  if (std::fabs(flag) > 1.0) fov = std::fabs(flag);
  const bool bPerspec = !(flag > 0.5);

  // rotation matrix -> quaternion (viewMatrix.ts matrixToQuat)
  double a, x, y, z;
  const double tr = R[0][0] + R[1][1] + R[2][2];
  if (tr > 0) {
    a = 0.5 * std::sqrt(1 + tr);
    x = (R[1][2] - R[2][1]) / (4 * a); y = (R[2][0] - R[0][2]) / (4 * a); z = (R[0][1] - R[1][0]) / (4 * a);
  }
  else if (R[0][0] >= R[1][1] && R[0][0] >= R[2][2]) {
    x = 0.5 * std::sqrt(1 + R[0][0] - R[1][1] - R[2][2]);
    a = (R[1][2] - R[2][1]) / (4 * x); y = (R[0][1] + R[1][0]) / (4 * x); z = (R[0][2] + R[2][0]) / (4 * x);
  }
  else if (R[1][1] >= R[2][2]) {
    y = 0.5 * std::sqrt(1 - R[0][0] + R[1][1] - R[2][2]);
    a = (R[2][0] - R[0][2]) / (4 * y); x = (R[0][1] + R[1][0]) / (4 * y); z = (R[1][2] + R[2][1]) / (4 * y);
  }
  else {
    z = 0.5 * std::sqrt(1 - R[0][0] - R[1][1] + R[2][2]);
    a = (R[0][1] - R[1][0]) / (4 * z); x = (R[0][2] + R[2][0]) / (4 * z); y = (R[1][2] + R[2][1]) / (4 * z);
  }
  double n = std::sqrt(a * a + x * x + y * y + z * z);
  if (n == 0.0) n = 1.0;

  CameraPtr pcam(new Camera);
  pcam->setCenter(center);
  pcam->setRotQuat(LQuat(a / n, x / n, y / n, z / n));
  pcam->setCamDist(distance);
  pcam->setSlabDepth(slab);
  const double zoom = 2.0 * distance * std::tan(qlib::toRadian(fov / 2.0));
  pcam->setZoom(zoom);
  // PyMOL's window ("main": width, height; 0 when PyMOL ran without one)
  double height = 0.0;
  if (m_pMain != NULL && m_pMain->size() >= 2) {
    double h;
    if (numValue(m_pMain->at(1), h)) height = h;
  }
  if (height <= 0.0) height = 600.0;
  m_dPxPerAng = zoom > 0.0 ? height / zoom : 1.0;
  pcam->setPerspec(bPerspec);

  m_pClient->setCamera("__current", pcam);
}

void PSEFileReader::procNames(LVarList *pNames)
{
  LVarList::const_iterator iter = pNames->begin();
  LVarList::const_iterator eiter = pNames->end();

//  pNames->dump();

  // A measurement is drawn by a renderer on a molecule (by its own name, as
  // the PyM console draws one); its positions are absolute, so any shown
  // molecule will do, and the measurements wait for the molecules.
  MolCoordPtr pHost;
  std::vector<std::pair<LString, LVariant *>> meas;
  std::vector<std::pair<LString, LVarList *>> sels;
  // meshes and surfaces, drawn once the maps they come from are read
  std::vector<std::pair<LString, LVariant *>> mapSurfs;
  // Groups: whether each is shown, and the group each object is in, as a
  // disabled group hides what is in it
  std::map<LString, std::pair<bool, LString>> groups;
  std::vector<std::pair<qsys::ObjectPtr, LString>> grouped;
  auto groupOf = [](LVarList *pList) {
    return pList->size() > 6 && pList->at(6)->isString() ? pList->getString(6) : LString();
  };

  for (; iter!=eiter; ++iter) {
    LVariant *pElem = *iter;
    if (!pElem->isList()) {
      // ERROR!!
      MB_DPRINTLN("Invalid elem in names");
      continue;
    }
    LVarList *pList = pElem->getListPtr();

    LString name = pList->getString(0);
    int type = pList->getInt(1);
    int visible = pList->getInt(2);
    // LVarList *pRepOn = pList->getList(3);
    int extra_int = pList->getInt(4);
    LVarList *pData = pList->getList(5);

    MB_DPRINTLN("Name %s type=%d", name.c_str(), type);
    m_curName = name;
    // An object whose data is not laid out as expected is skipped, not the
    // whole session (LVarList indexing throws std::out_of_range).
    try {
    if (type == ExecObject) {
      if (extra_int == ObjectMolecule) {
        MolCoordPtr pMol(new MolCoord);
        pMol->setName(name);
        pMol->setDefaultPropFlag("name", false);
        parseObjectMolecule(pData, pMol);
        // `disable obj` hides the object, not its atoms' representations
        pMol->setVisible(visible != 0);
        m_pClient->addObject(pMol);
        if (!groupOf(pList).isEmpty())
          grouped.emplace_back(pMol, groupOf(pList));
        if (pHost.isnull() && visible != 0)
          pHost = pMol;
      }
      else if (extra_int == ObjectMap) {
        parseObjectMap(pData, name, visible != 0);
      }
      else if (extra_int == ObjectMesh || extra_int == ObjectSurface) {
        mapSurfs.emplace_back(name, pElem);
      }
      else if (extra_int == ObjectGroup) {
        groups[name] = std::make_pair(visible != 0, groupOf(pList));
      }
      else if (extra_int == ObjectMeasurement) {
        meas.emplace_back(name, pElem);
      }
      else if (const char *kind = skippedObjectKind(extra_int)) {
        noteSkipped(kind, name);
      }
    }
    else if (type == ExecSelection) {
      sels.emplace_back(name, pData);
    }
    }
    catch (const std::exception &e) {
      LOG_DPRINTLN("PSEFileReader> object \"%s\" could not be read (%s); skipped", name.c_str(), e.what());
      noteSkipped("objects that could not be read", name);
    }
  }

  // in a disabled group, or in a group in one
  auto groupHidden = [&groups](LString grp) {
    for (int depth = 0; !grp.isEmpty() && depth < 100; ++depth) {
      auto it = groups.find(grp);
      if (it == groups.end()) return false;
      if (!it->second.first) return true;
      grp = it->second.second;
    }
    return false;
  };
  for (const auto &g : grouped)
    if (groupHidden(g.second))
      g.first->setVisible(false);

  for (const auto &m : meas) {
    LVarList *pList = m.second->getListPtr();
    m_curName = m.first;
    try {
      // with no molecule shown, a molecule of its own to draw them on
      if (pHost.isnull()) {
        pHost = MolCoordPtr(new MolCoord);
        pHost->setName("measurements");
        pHost->setDefaultPropFlag("name", false);
        m_pClient->addObject(pHost);
      }
      parseObjectMeas(pList->getList(5), pHost, m.first, pList->getInt(2) != 0 && !groupHidden(groupOf(pList)));
    }
    catch (const std::exception &e) {
      LOG_DPRINTLN("PSEFileReader> object \"%s\" could not be read (%s); skipped", m.first.c_str(), e.what());
      noteSkipped("objects that could not be read", m.first);
    }
  }

  for (const auto &ms : mapSurfs) {
    LVarList *pList = ms.second->getListPtr();
    m_curName = ms.first;
    try {
      parseObjectMapSurf(pList->getList(5), ms.first, pList->getInt(4) == ObjectMesh,
                         pList->getInt(2) != 0 && !groupHidden(groupOf(pList)));
    }
    catch (const std::exception &e) {
      LOG_DPRINTLN("PSEFileReader> object \"%s\" could not be read (%s); skipped", ms.first.c_str(), e.what());
      noteSkipped("objects that could not be read", ms.first);
    }
  }

  m_curName = LString();
  procSelections(sels);
}


static const int AT_CHAIN = 1;
static const int AT_RESI = 3;
static const int AT_RESN = 5;
static const int AT_NAME = 6;
static const int AT_ELEM = 7;
static const int AT_LABEL = 9;
static const int AT_BFAC = 14;
static const int AT_OCC = 15;
static const int AT_VDW = 16;
static const int AT_VISREP = 20;
static const int AT_COLOR = 21;
static const int AT_CARTOON = 23;  // the cartoon type (`cartoon tube`)
static const int AT_UNIQUE_ID = 32;  // the key of the atom's own settings

// PyMOL's cartoon types (cCartoon_*)
static const int CARTOON_SKIP = -1;
static const int CARTOON_AUTO = 0;
static const int CARTOON_LOOP = 1;
static const int CARTOON_TUBE = 4;

static const int CT_NINDEX = 0;
static const int CT_NATINDEX = 1;
static const int CT_COORD = 2;
static const int CT_IDXTOATM = 3;
static const int CT_ATOMTOIDX = 4;
static const int CT_NAME = 5;


static const int AT_ALT = 2;

namespace {

  /// The atoms of rs (atom IDs) as a selection by name, which still means
  /// the same atoms after a .qsc is read back (QDF renumbers atom IDs)
  LString nameSel(MolCoordPtr pMol, const std::set<int> &ids)
  {
    if (ids.empty())
      return LString();
    qlib::RangeSet<int> rs;
    for (int id : ids) rs.append(id, id + 1);
    molstr::SelectionPtr pSel(new molstr::SelCommand("aid " + qlib::rangeToString(rs)));
    return pMol->toAtomNameSel(pSel);
  }

  /// A console-named renderer (`pym:<rep>`, as the PyM console makes them)
  molstr::MolRendererPtr makeRend(MolCoordPtr pMol, const LString &type, const LString &style,
                                  const LString &sel, const LString &rep)
  {
    molstr::MolRendererPtr pRend = pMol->createRenderer(type);
    if (!style.isEmpty())
      pRend->applyStyles(style);
    pRend->setSelection(molstr::SelectionPtr(new molstr::SelCommand(sel)));
    pRend->setDefaultPropFlag("sel", false);
    pRend->setName("pym:" + rep);
    pRend->setDefaultPropFlag("name", false);
    return pRend;
  }

  /// PyMOL's sphere_scale on a cpk renderer: `scale` for the object, in the
  /// radius per element, and `radii` (atom ID -> radius) for the atoms whose
  /// own differs from that (`alter vdw=`, `set sphere_scale, v, sel`)
  void setSphereRadii(molstr::MolRendererPtr pRend, MolCoordPtr pMol, double scale,
                      const std::map<int, double> &radii)
  {
    if (scale != 1.0) {
      static const char *const names[] = {"vdwr_H", "vdwr_C", "vdwr_N", "vdwr_O",
                                          "vdwr_S", "vdwr_P", "vdwr_X"};
      for (const char *name : names) {
        double r = 0.0;
        if (pRend->getPropReal(name, r))
          pRend->setPropReal(name, r * scale);
      }
    }
    // Its defaults are the radii of the cpk renderer
    molstr::ElemScalar elem;
    std::map<double, std::set<int>> byRadius;
    for (const auto &ar : radii) {
      double r = 0.0;
      MolAtomPtr pAtom = pMol->getAtom(ar.first);
      if (pAtom.isnull() || (elem.getAtomValue(pAtom, r) && std::abs(ar.second - r * scale) < 1.0e-3))
        continue;
      byRadius[std::round(ar.second * 1.0e4) * 1.0e-4].insert(ar.first);
    }
    molvis::CPK2Renderer *pCpk = dynamic_cast<molvis::CPK2Renderer *>(pRend.get());
    if (byRadius.empty() || pCpk == NULL)
      return;
    molstr::PaintScalar *pPaint = new molstr::PaintScalar();
    molstr::ScalarSchemePtr pScheme(pPaint);
    for (const auto &br : byRadius)
      pPaint->append(molstr::SelectionPtr(new molstr::SelCommand(nameSel(pMol, br.second))), br.first);
    pCpk->setVdwrScheme(pScheme);
    pCpk->setDefaultPropFlag("vdwr_scheme", false);
  }

  /// PyMOL's stick_ball: a ball radius per element, the stick radius times the
  /// ratio (and the vdW radius when it is negative), and times h_scale for
  /// hydrogen. PyMOL thins the bonds of a hydrogen too; here the bonds are all
  /// alike, so no ball is thinner than them (the PyM console's ballRadii).
  void setStickBalls(molstr::MolRendererPtr pRend, double ratio, double hScale)
  {
    molvis::BallStickRenderer *pBS = dynamic_cast<molvis::BallStickRenderer *>(pRend.get());
    double stick = 0.0;
    if (pBS == NULL || !pRend->getPropReal("bondw", stick))
      return;
    molstr::ScalarSchemePtr pScheme(new molstr::ElemScalar());
    for (const char *el : {"H", "C", "N", "O", "S", "P", "X"}) {
      const LString prop = LString("val_") + el;
      double r = 0.0;
      if (!pScheme->getPropReal(prop, r))
        continue;
      r = stick * std::abs(ratio) * (ratio < 0.0 ? r : 1.0) * (el[0] == 'H' ? hScale : 1.0);
      pScheme->setPropReal(prop, qlib::max(stick, r));
    }
    pBS->setSphrScheme(pScheme);
    pBS->setDefaultPropFlag("sphr_scheme", false);
  }

  /// The renderer draws the atoms' own colours (the molecule's PerAtomColoring,
  /// through $molcol), behind a colour for the whole representation when the
  /// session sets one (`cartoon_color` and the like); `phosphate` (an RGB code,
  /// -1 for none) colours the phosphorus atoms, which nucl draws the rungs with
  void setMolColPaint(molstr::MolRendererPtr pRend, bool bRepColor, unsigned int argb, int phosphate = -1)
  {
    molvis::PaintColoring *pPaint = new molvis::PaintColoring();
    molstr::ColoringSchemePtr pCS(pPaint);
    if (bRepColor)
      pPaint->append(molstr::SelectionPtr(new molstr::SelCommand("*")),
                     gfx::ColorPtr(MB_NEW gfx::SolidColor(argb)));
    if (phosphate >= 0)
      pPaint->append(molstr::SelectionPtr(new molstr::SelCommand("elem P")),
                     gfx::ColorPtr(MB_NEW gfx::SolidColor(0xFF000000U | (unsigned int)phosphate)));
    pPaint->append(molstr::SelectionPtr(new molstr::SelCommand("*")),
                   gfx::ColorPtr(MB_NEW gfx::MolColorRef()));
    pRend->setColSchm(pCS);
    pRend->setDefaultPropFlag("coloring", false);
  }

  qsys::RendererPtr createLabels(MolCoordPtr pMol, const std::map<int, LString> &labelMap)
  {
    RendererPtr pRval;
    if (labelMap.empty())
      return pRval;

    pRval = pMol->createRenderer("*namelabel");
    pRval->applyStyles("DefaultLabel,PymLabel");
    // the PyM console's label renderer, so `hide labels` and `set label_*` reach it
    pRval->setName("pym:labels");
    pRval->setDefaultPropFlag("name", false);
    // past maxlabel, the oldest labels are dropped
    int nmax = 0;
    if (pRval->getPropInt("maxlabel", nmax) && int(labelMap.size()) > nmax)
      pRval->setPropInt("maxlabel", int(labelMap.size()));
    molstr::NameLabelRenderer *pNRend = static_cast<molstr::NameLabelRenderer*>(pRval.get());

    std::map<int,LString>::const_iterator iter = labelMap.begin();
    std::map<int,LString>::const_iterator eiter = labelMap.end();
    for (; iter!=eiter; ++iter) {
      pNRend->addLabelByID(iter->first, iter->second);
    }

    return pRval;
  }

  bool repOn(LVarList *pVisReps, int bitmask, int rep)
  {
    if (pVisReps != NULL)
      return int(pVisReps->size()) > rep && pVisReps->getInt(rep) == 1;
    return (bitmask & (1 << rep)) != 0;
  }

}


void PSEFileReader::parseObjectMolecule(LVarList *pData, MolCoordPtr pMol)
{
  LVarList *pData0 = pData->getList(0);
  setupObjectSettings(pData0);
  noteUnmappedSettings(true);

  int i;
  int natoms = pData->getInt(3);

  // An object with no coordinates (pseudoatom on an empty selection) has nothing to read.
  if (natoms <= 0 || pData->getList(4)->empty())
    return;
  // The state shown: the object's `state` setting, else the global one. An
  // object of one state shows it whatever the state (static_singletons),
  // and a state it lacks falls back to the first.
  LVarList *pCSets = pData->getList(4);
  const int ncs = int(pCSets->size());
  int istate = 0;
  if (ncs > 1) {
    double st = 1.0;
    settingReal(PSESC_state, st);
    istate = int(st) - 1;
    if (istate < 0 || istate >= ncs || !pCSets->at(istate)->isList())
      istate = 0;
    noteSkipped("objects with several states, of which one is read",
                LString::format("%s (state %d of %d)", pMol->getName().c_str(), istate + 1, ncs));
  }
  if (!pCSets->at(istate)->isList())
    return;
  LVarList *pCSet = pCSets->getList(istate);
  LVarList *pCoord = pCSet->getList(CT_COORD);
  LVarList *pIdxToAtm = pCSet->getList(CT_IDXTOATM);
  int nind = pIdxToAtm->size();
  LVarList *pAtmsDat = pData->getList(7);

  // atom IDs per PyMOL representation
  std::set<int> sSticks, sSpheres, sNbSpheres, sCartoon, sRibbon, sLines, sNonbonded, sSurface, sDots;
  std::vector<std::pair<int, unsigned int>> atomCols;

  std::map<int, LString> labelMap;
  int nRenamed = 0;
  // cartoon types: the atoms PyMOL leaves out of the cartoon, and how many
  // of the cartoon's atoms are drawn as a tube or with another shape
  std::set<int> sCartoonSkip;
  int nTube = 0;
  std::set<int> otherTypes;
  std::map<int, int> &atomIds = m_atomIds[pMol->getName()];
  // per-atom surface transparency, by atom ID
  std::map<int, double> surfTrans;
  // sphere radius (vdw * sphere_scale), by atom ID
  double sphereScale = 1.0;
  settingReal(PSESC_sphere_scale, sphereScale);
  std::map<int, double> sphereRad;
  // the atom's own value of a setting (`set x, v, sel`)
  auto atomReal = [&](LVarList *pAtmDat, int id, double &rval) {
    if (int(pAtmDat->size()) <= AT_UNIQUE_ID || !pAtmDat->at(AT_UNIQUE_ID)->isInt())
      return false;
    auto us = m_atomSet.find(pAtmDat->getInt(AT_UNIQUE_ID));
    return us != m_atomSet.end() && us->second.count(id) && numValue(us->second[id], rval);
  };

  for (i=0; i<nind; ++i) {
    int aid = pIdxToAtm->getInt(i);

    LVarList *pAtmDat = pAtmsDat->getList(aid);

    MolAtomPtr pAtom(new MolAtom);

    LString sresi = pAtmDat->getString(AT_RESI);
    ResidIndex resi = ResidIndex::fromString(sresi);
    pAtom->setResIndex(resi);
    LString chain = pAtmDat->getString(AT_CHAIN);
    if (chain.isEmpty())
      chain = "_";
    pAtom->setChainName(chain);
    pAtom->setResName(pAtmDat->getString(AT_RESN));

    pAtom->setName(pAtmDat->getString(AT_NAME));
    pAtom->setElementName(pAtmDat->getString(AT_ELEM));
    pAtom->setBfac(pAtmDat->getReal(AT_BFAC));
    pAtom->setOcc(pAtmDat->getReal(AT_OCC));
    // alternate conformations: without them they clash by name and are renamed
    const LString alt = pAtmDat->getString(AT_ALT);
    if (!alt.isEmpty())
      pAtom->setConfID(alt.getAt(0));

    double x = pCoord->getReal(i*3);
    double y = pCoord->getReal(i*3+1);
    double z = pCoord->getReal(i*3+2);
    pAtom->setPos(Vector4D(x,y,z));

    bool bRenamed;
    int res = appendAtomRenamingDup(pMol, pAtom, bRenamed);
    if (res<0) {
      LString msg = "Append atom failed: " + pAtom->formatMsg();
      LOG_DPRINTLN(msg);
      // not in the molecule: keep it out of the renderer selections
      continue;
    }
    if (bRenamed)
      ++nRenamed;
    atomIds[aid] = res;

    atomCols.emplace_back(res, convColor(pAtmDat->getInt(AT_COLOR)));

    LVarList *pVisReps = NULL;
    int bitmask = 0;
    if (pAtmDat->at(AT_VISREP)->isList())
      pVisReps = pAtmDat->getList(AT_VISREP);
    else if (pAtmDat->at(AT_VISREP)->isInt())
      bitmask = pAtmDat->getInt(AT_VISREP);
    else {
      LOG_DPRINTLN("Unsupported AT_VISREP record type");
      continue;
    }

    if (repOn(pVisReps, bitmask, REP_STICKS)) sSticks.insert(res);
    if (repOn(pVisReps, bitmask, REP_SPHERES)) {
      sSpheres.insert(res);
      double vdw, scale = sphereScale;
      atomReal(pAtmDat, PSESC_sphere_scale, scale);
      if (numValue(pAtmDat->at(AT_VDW), vdw))
        sphereRad[res] = vdw * scale;
    }
    if (repOn(pVisReps, bitmask, REP_NBSPHERES)) sNbSpheres.insert(res);
    if (repOn(pVisReps, bitmask, REP_CARTOON)) {
      const int ctype = int(pAtmDat->size()) > AT_CARTOON && pAtmDat->at(AT_CARTOON)->isInt()
                            ? pAtmDat->getInt(AT_CARTOON) : CARTOON_AUTO;
      if (ctype == CARTOON_SKIP) {
        sCartoonSkip.insert(res);
      }
      else {
        sCartoon.insert(res);
        if (ctype == CARTOON_TUBE) ++nTube;
        else if (ctype != CARTOON_AUTO) otherTypes.insert(ctype);
      }
    }
    if (repOn(pVisReps, bitmask, REP_RIBBON)) sRibbon.insert(res);
    if (repOn(pVisReps, bitmask, REP_LINES)) sLines.insert(res);
    if (repOn(pVisReps, bitmask, REP_NONBONDED)) sNonbonded.insert(res);
    if (repOn(pVisReps, bitmask, REP_SURFACE)) {
      sSurface.insert(res);
      double tv;
      if (atomReal(pAtmDat, PSESC_transparency, tv))
        surfTrans[res] = tv;
    }
    if (repOn(pVisReps, bitmask, REP_DOTS)) sDots.insert(res);
    if (repOn(pVisReps, bitmask, REP_MESH))
      noteSkipped("representations not drawn", "mesh (" + pMol->getName() + ")");
    if (repOn(pVisReps, bitmask, REP_ELLIPSOID))
      noteSkipped("representations not drawn", "ellipsoids (" + pMol->getName() + ")");

    // `hide labels` keeps the text and drops the flag
    LString label = pAtmDat->getString(AT_LABEL);
    if (!label.isEmpty() && repOn(pVisReps, bitmask, REP_LABELS))
      labelMap.insert(std::pair<int, LString>(res, label));
  }

  if (nRenamed > 0)
    LOG_DPRINTLN("PSEFileReader> %d atoms with duplicate names in their residue were renamed",
                 nRenamed);

  pMol->applyTopology();

  // The session's bonds: [atom index, atom index, order, ...]. CueMol's
  // topology also sets each residue's type and pivot, which the cartoon and
  // the selections need, so it stays; the session adds the bonds it lacks
  // (a ligand not in CueMol's dictionary) and gives every bond its order,
  // which the sticks draw as double and triple bonds (valence).
  if (pData->size() > 6 && pData->at(6)->isList()) {
    for (LVariant *pElem : *pData->getList(6)) {
      if (pElem == NULL || !pElem->isList()) continue;
      LVarList *pB = pElem->getListPtr();
      if (pB->size() < 3 || !pB->at(0)->isInt() || !pB->at(1)->isInt()) continue;
      auto a1 = atomIds.find(pB->getInt(0));
      auto a2 = atomIds.find(pB->getInt(1));
      if (a1 == atomIds.end() || a2 == atomIds.end()) continue;
      molstr::MolBond *pBond = pMol->makeBond(a1->second, a2->second, true);
      if (pBond == NULL) continue;
      const int order = pB->at(2)->isInt() ? pB->getInt(2) : 1;
      // PyMOL's order 4 is aromatic
      pBond->setType(order == 2 ? molstr::MolBond::DOUBLE
                     : order == 3 ? molstr::MolBond::TRIPLE
                     : order == 4 ? molstr::MolBond::DELOC
                                  : molstr::MolBond::SINGLE);
    }
  }

  pMol->calcProt2ndry(-500.0);
  pMol->calcBasePair(3.7, 30);

  // The atoms' colours: the molecule's own colouring, which every renderer shows
  PerAtomColoring *pCols = new PerAtomColoring();
  {
    molstr::ColoringSchemePtr pCS(pCols);
    for (const auto &ac : atomCols)
      pCols->setAtomCode(pMol, ac.first, ac.second);
    pMol->setColSchm(pCS);
    pMol->setDefaultPropFlag("coloring", false);
  }

  // PyMOL sets the flags of every atom a show names, and draws lines only for
  // bonded atoms and nonbonded / nb_spheres only for unbonded ones.
  std::set<int> sSimple, sCpk = sSpheres;
  for (int id : sLines) {
    MolAtomPtr pA = pMol->getAtom(id);
    if (!pA.isnull() && pA->getBondCount() > 0) sSimple.insert(id);
  }
  for (int id : sNonbonded) {
    MolAtomPtr pA = pMol->getAtom(id);
    if (!pA.isnull() && pA->getBondCount() == 0) sSimple.insert(id);
  }
  for (int id : sNbSpheres) {
    MolAtomPtr pA = pMol->getAtom(id);
    if (!pA.isnull() && pA->getBondCount() == 0) sCpk.insert(id);
  }

  unsigned int col = 0;
  double val = 0.0;
  auto transparency = [&](molstr::MolRendererPtr pRend, int id) {
    if (settingReal(id, val) && val > 0.0)
      pRend->setPropReal("alpha", 1.0 - qlib::min(1.0, val));
  };

  // The cartoon of the protein part: CueMol's ribbon, or a tube when every
  // atom of it is a tube (`cartoon tube`, as the PyM console draws one).
  // A tube or loop on a part of it, and PyMOL's other shapes (oval,
  // rectangle, dumbbell, arrow), are drawn as the ribbon.
  const LString cartoonSel = nameSel(pMol, sCartoon);
  LString proteinCartoon;
  if (!cartoonSel.isEmpty()) {
    const LString psel = "(" + cartoonSel + ") and not nucleic";
    if (pMol->getAtomSize(molstr::SelectionPtr(new molstr::SelCommand(psel))) > 0)
      proteinCartoon = psel;
  }
  const bool bTube = nTube > 0 && nTube == int(sCartoon.size());
  if (nTube > 0 && !bTube)
    otherTypes.insert(CARTOON_TUBE);
  for (int t : otherTypes) {
    static const char *const names[] = {"automatic", "loop", "rectangle", "oval", "tube", "arrow", "dumbbell", "putty"};
    const LString tname = t >= 0 && t < 8 ? LString(names[t]) : LString::format("type %d", t);
    noteSkipped("cartoon shapes drawn as the ribbon", tname + " (" + pMol->getName() + ")");
  }

  // cartoon_side_chain_helper: sticks and lines leave out the main chain of
  // the residues the cartoon draws (the PyM console's expression, which it
  // reads back as such)
  auto helped = [&](const LString &shown) -> LString {
    double on = 0.0;
    if (proteinCartoon.isEmpty() || !settingReal(PSESC_cartoon_side_chain_helper, on) || on == 0.0)
      return shown;
    return "(" + shown + ") and not ((" + proteinCartoon + ") and not (bysidech (" + proteinCartoon + ")))";
  };

  LString sel = nameSel(pMol, sSticks);
  if (!sel.isEmpty()) {
    // PyMOL's stick: joints capped by balls of the stick radius
    molstr::MolRendererPtr pRend = makeRend(pMol, "ballstick", "StickBallStick", helped(sel), "sticks");
    if (settingReal(PSESC_stick_radius, val) && val > 0.0) {
      pRend->setPropReal("bondw", val);
      pRend->setPropReal("sphr", val);
    }
    double ball = 0.0, ratio = 1.0, hScale = 0.4;
    settingReal(PSESC_stick_ball, ball);
    settingReal(PSESC_stick_ball_ratio, ratio);
    settingReal(PSESC_stick_h_scale, hScale);
    if (ball != 0.0)
      setStickBalls(pRend, ratio, hScale);
    // valence (on by default in PyMOL): the bond orders as double and
    // triple sticks
    double valence = 1.0;
    settingReal(PSESC_valence, valence);
    if (valence != 0.0)
      pRend->setPropStr("valbond_mode", "type1");
    transparency(pRend, PSESC_stick_transparency);
    setMolColPaint(pRend, settingColor(PSESC_stick_color, col), col);
  }

  sel = nameSel(pMol, sCpk);
  if (!sel.isEmpty()) {
    molstr::MolRendererPtr pRend = makeRend(pMol, "cpk", "DefaultCPK", sel, "spheres");
    setSphereRadii(pRend, pMol, sphereScale, sphereRad);
    transparency(pRend, PSESC_sphere_transparency);
    setMolColPaint(pRend, settingColor(PSESC_sphere_color, col), col);
  }

  sel = cartoonSel;
  if (!sel.isEmpty()) {
    // CueMol's ribbon draws no nucleic acid: a tube along the phosphates
    // draws its backbone and nucl the rungs of PyMOL's ladder
    const bool bCol = settingColor(PSESC_cartoon_color, col);
    const LString parts[3][3] = {{bTube ? "tube" : "ribbon", bTube ? "" : "DefaultRibbon", "cartoon"},
                                 {"tube", "PymNuclTube", "nucltube"},
                                 {"nucl", "DefaultNucl,PymNucl", "nucl"}};
    double tubeRadius = 0.0;
    settingReal(PSESC_cartoon_tube_radius, tubeRadius);
    unsigned int hcol = 0;
    const bool bHighlight = settingColor(PSESC_cartoon_highlight_color, hcol);
    for (int k = 0; k < 3; ++k) {
      const LString psel = "(" + sel + ")" + (k == 0 ? " and not nucleic" : " and nucleic");
      molstr::SelectionPtr pTest(new molstr::SelCommand(psel));
      if (pMol->getAtomSize(pTest) == 0) continue;
      molstr::MolRendererPtr pRend = makeRend(pMol, parts[k][0], parts[k][1], psel, parts[k][2]);
      transparency(pRend, PSESC_cartoon_transparency);
      // the tube's radius: PyMOL's default 0.5 for a protein tube, which
      // is not CueMol's; the nucleic-acid tube has it in its style (nucl is
      // a tube renderer too, and keeps its own)
      molvis::TubeRenderer *pTubeRend = dynamic_cast<molvis::TubeRenderer *>(pRend.get());
      if (pTubeRend != NULL && (k == 0 || (k == 1 && tubeRadius > 0.0)))
        pTubeRend->getTubeSection()->setPropReal("width", tubeRadius > 0.0 ? tubeRadius : 0.5);
      // cartoon_highlight_color: the inner face of helices and the edges of
      // sheets (the PyM console's mapping)
      if (k == 0 && !bTube && bHighlight) {
        const LString hc = LString::format("#%06X", hcol & 0xFFFFFFu);
        pRend->setPropBool("helix_usebackcol", true);
        pRend->setPropStr("helix_backcol", hc);
        pRend->setPropBool("sheet_usesidecol", true);
        pRend->setPropStr("sheet_sidecol", hc);
      }
      // A rung takes the colour of its phosphate (nucl's pivot): give the
      // phosphates the base carbons' colour, as PyMOL draws the rungs
      int rung = -1;
      if (k == 2 && !bCol)
        rung = pCols->getColorCode(pMol, molstr::SelectionPtr(new molstr::SelCommand("(" + psel + ") and elem C")));
      setMolColPaint(pRend, bCol, col, rung);
    }
  }

  sel = nameSel(pMol, sRibbon);
  if (!sel.isEmpty()) {
    // PyMOL's ribbon is the CA trace
    molstr::MolRendererPtr pRend = makeRend(pMol, "tracestick", "", sel, "ribbon");
    setMolColPaint(pRend, false, col);
  }

  sel = nameSel(pMol, sSimple);
  if (!sel.isEmpty()) {
    molstr::MolRendererPtr pRend = makeRend(pMol, "simple", "DefaultSimple", helped(sel), "lines");
    if (settingReal(PSESC_line_width, val) && val > 0.0)
      pRend->setPropReal("width", val);
    setMolColPaint(pRend, settingColor(PSESC_line_color, col), col);
  }

  if (!sSurface.empty()) {
    // The atoms by their transparency: the object's, or their own. Each
    // value is a surface of its own showing those atoms' patches, all of
    // them built from the same atoms, so the shape stays one surface.
    double objTrans = 0.0;
    settingReal(PSESC_transparency, objTrans);
    std::map<double, std::set<int>> byTrans;
    for (int id : sSurface) {
      auto it = surfTrans.find(id);
      byTrans[it == surfTrans.end() ? objTrans : it->second].insert(id);
    }
    // PyMOL's surface_type: 0 solid, 1 dots, 2 mesh
    double stype = 0.0;
    settingReal(PSESC_surface_type, stype);
    const char *drawmode = stype == 1.0 ? "point" : (stype == 2.0 ? "line" : "fill");
    int nth = 0;
    for (const auto &bt : byTrans) {
      // Built from the polymer, as PyMOL leaves solvent and ligands out; the
      // atoms flagged show their patches. The console's name goes to the
      // first; the others are numbered.
      const LString rep = nth == 0 ? LString("surface") : LString::format("surface%d", nth + 1);
      ++nth;
      molstr::MolRendererPtr pRend = makeRend(pMol, "dsurface", "", "protein or nucleic", rep);
      pRend->setPropStr("showsel", nameSel(pMol, bt.second));
      if (bt.first > 0.0)
        pRend->setPropReal("alpha", 1.0 - qlib::min(1.0, bt.first));
      if (stype != 0.0)
        pRend->setPropStr("drawmode", drawmode);
      if (settingReal(PSESC_solvent_radius, val) && val > 0.0)
        pRend->setPropReal("proberad", val);
      setMolColPaint(pRend, settingColor(PSESC_surface_color, col), col);
    }
  }

  sel = nameSel(pMol, sDots);
  if (!sel.isEmpty()) {
    // the van der Waals surface as points
    molstr::MolRendererPtr pRend = makeRend(pMol, "dsurface", "", sel, "dots");
    pRend->setPropStr("surftype", "vdw");
    pRend->setPropStr("drawmode", "point");
    setMolColPaint(pRend, false, col);
  }

  RendererPtr pLabels = createLabels(pMol, labelMap);
  if (!pLabels.isnull()) {
    const unsigned int textColor = labelColor();
    pLabels->setPropStr("color", LString::format("#%06X", textColor & 0xFFFFFFu));
    if (settingReal(PSESC_label_size, val) && val > 0.0)
      pLabels->setPropReal("font_size", val);
    // PyMOL's label fonts: 5-8 sans, 9-10 and 15-16 serif, 11-14 mono, with
    // the bold and oblique variants (as the PyM console maps them)
    static const char *const fonts[12][3] = {
        {"sans-serif", "normal", "normal"}, {"sans-serif", "normal", "italic"},
        {"sans-serif", "bold", "normal"},   {"sans-serif", "bold", "italic"},
        {"serif", "normal", "normal"},      {"serif", "bold", "normal"},
        {"monospace", "normal", "normal"},  {"monospace", "normal", "italic"},
        {"monospace", "bold", "normal"},    {"monospace", "bold", "italic"},
        {"serif", "normal", "italic"},      {"serif", "bold", "italic"}};
    if (settingReal(PSESC_label_font_id, val) && val >= 5.0 && val <= 16.0) {
      const int k = int(val) - 5;
      pLabels->setPropStr("font_name", fonts[k][0]);
      pLabels->setPropStr("font_weight", fonts[k][1]);
      pLabels->setPropStr("font_style", fonts[k][2]);
    }
    // label_outline_color: an outline 1 px wide, as PyMOL draws it (-1 is none)
    unsigned int ocol = 0;
    if (settingColor(PSESC_label_outline_color, ocol)) {
      pLabels->setPropStr("outline_color", LString::format("#%06X", ocol & 0xFFFFFFu));
      pLabels->setPropReal("outline_width", 1.0);
    }
    // label_position: angstroms, as screen pixels at the session's view
    // (a later zoom does not follow); z, towards the viewer, has no counterpart
    const LVariant *pPos = findSetting(PSESC_label_position);
    if (pPos != NULL && pPos->isList() && pPos->getListPtr()->size() >= 2) {
      double px, py;
      if (numValue(pPos->getListPtr()->at(0), px) && numValue(pPos->getListPtr()->at(1), py)) {
        pLabels->setPropReal("dispx", px * m_dPxPerAng);
        pLabels->setPropReal("dispy", -py * m_dPxPerAng);
      }
    }
  }
  m_objSet.clear();
}

unsigned int PSEFileReader::labelColor()
{
  unsigned int col = 0;
  if (settingColor(PSESC_label_color, col))
    return col;
  // "front" (and "default"): the opposite of the background
  unsigned int bg = 0xFF000000u;
  settingColor(PSESC_bg_rgb, bg);
  const double lum = 0.299 * ((bg >> 16) & 0xFF) + 0.587 * ((bg >> 8) & 0xFF) + 0.114 * (bg & 0xFF);
  return lum > 127.5 ? 0xFF000000u : 0xFFFFFFFFu;
}

void PSEFileReader::parseObjectMeas(LVarList *pData, MolCoordPtr pMol, const LString &name, bool bVisible)
{
  LVarList *pSetting = pData->getList(0);

  // A distance object with no pairs (its selections matched nothing)
  if (pData->getList(2)->empty())
    return;
  LVarList *pMeas = pData->getList(2)->getList(0);

  int pt;
  int nCoord;
  if (pMeas->at(1)->isList()) {
    // length
    pt = 1;
    nCoord = 2;
  }
  else if (pMeas->at(4)->isList()) {
    // angle
    pt = 4;
    nCoord = 3;
  }
  else if (pMeas->at(6)->isList()) {
    // torsion angle
    pt = 6;
    nCoord = 4;
  }
  else {
    LOG_DPRINTLN("PSE> Invalid ObjectMeasure entry");
    return;
  }
    
  LVarList *pList = pMeas->getList(pt);
  int nsz = pList->size();
  int nelems = nsz/3/nCoord;
  if (nelems<=0)
    return;

  // The object's representations (header [3], a bitmask): the value labels,
  // and the lines of this kind of measurement (`hide labels`, `hide dashes`)
  const int visrep = pSetting->at(3)->isInt() ? pSetting->getInt(3) : -1;
  const int lineRep = nCoord == 2 ? REP_DASHES : (nCoord == 3 ? REP_ANGLES : REP_DIHEDRALS);
  const bool bLabels = visrep < 0 || (visrep & (1 << REP_LABELS)) != 0;
  const bool bLines = visrep < 0 || (visrep & (1 << lineRep)) != 0;

  // The settings: the object's own, else the global ones
  setupObjectSettings(pSetting);
  noteUnmappedSettings(true);
  // the dash colour: dash_color, or the object's colour
  unsigned int color = 0;
  if (!settingColor(PSESC_dash_color, color))
    color = convColor(pSetting->getInt(2));
  const unsigned int textColor = labelColor();
  // label_<kind>_digits, or label_digits when it is -1 (PyMOL's default)
  double val = -1.0;
  const int digitsId = nCoord == 2 ? PSESC_label_distance_digits
                                   : (nCoord == 3 ? PSESC_label_angle_digits : PSESC_label_dihedral_digits);
  int digits = 1;
  if (settingReal(digitsId, val) && val >= 0.0)
    digits = int(val);
  else if (settingReal(PSESC_label_digits, val) && val >= 0.0)
    digits = int(val);
  double dashWidth = 0.0, dashGap = -1.0;
  settingReal(PSESC_dash_width, dashWidth);
  settingReal(PSESC_dash_gap, dashGap);
  m_objSet.clear();

  qsys::RendererPtr pRend = pMol->createRenderer("atomintr");
  pRend->applyStyles("DefaultLabel,DefaultAtomIntr,PymAtomIntr");
  molvis::AtomIntrRenderer *pAiRend = static_cast<molvis::AtomIntrRenderer *>(pRend.get());
  pRend->setPropStr("color", LString::format("#%06X", color & 0xFFFFFFu));
  pRend->setPropStr("labelcolor", LString::format("#%06X", textColor & 0xFFFFFFu));
  pRend->setPropInt("digits", digits);
  if (dashWidth > 0.0)
    pRend->setPropReal("width", dashWidth);
  // no gap: a solid line (a stipple length below zero)
  if (dashGap == 0.0)
    pRend->setPropReal("stipple0", -1.0);
  pRend->setPropBool("showlabel", bLabels);
  pRend->setName(name);
  pRend->setDefaultPropFlag("name", false);
  // PyMOL can show the values without the lines; CueMol draws both or neither
  pRend->setVisible(bVisible && bLines);
  
  for (int i=0; i<nelems; ++i) {
    std::vector<Vector4D> vecs(nCoord);
    const int nBase = i*nCoord;
    for (int j=0; j<nCoord; ++j) {
      for (int k=0; k<3; ++k)
        vecs[j].ai(k+1) = pList->getReal((nBase + j)*3 + k);
    }
    pAiRend->appendByVecs(vecs);
  }
}

/// A named selection is [[object name, [atom index, ...], ...], ...], the
/// atoms as indices into each object's atom list. CueMol evaluates a named
/// selection in every molecule, so one that would also take atoms of
/// another molecule (the same names there) is left out.
void PSEFileReader::procSelections(const std::vector<std::pair<LString, LVarList *>> &sels)
{
  qsys::StyleMgr *pSM = qsys::StyleMgr::getInstance();
  const qlib::uid_t nScene = m_pClient->getUID();
  qlib::uid_t nSet = qlib::invalid_uid;

  for (const auto &sel : sels) {
    const LString &name = sel.first;
    // PyMOL's own (`_align1`), and the temporary `sele`
    if (name.startsWith("_") || name.equals("sele"))
      continue;
    // a name CueMol already has (`helix`, `water`) keeps its meaning
    if (!pSM->getStrData("sel", name, nScene).isEmpty()) {
      noteSkipped("named selections not made (CueMol has a selection of that name)", name);
      continue;
    }

    // the atoms in each molecule, and the selection as atom names
    std::map<LString, std::set<int>> ids;
    for (LVariant *pElem : *sel.second) {
      if (pElem == NULL || !pElem->isList()) continue;
      LVarList *pEnt = pElem->getListPtr();
      if (pEnt->size() < 2 || !pEnt->at(0)->isString() || !pEnt->at(1)->isList()) continue;
      auto mit = m_atomIds.find(pEnt->getString(0));
      if (mit == m_atomIds.end()) continue;
      for (LVariant *pIdx : *pEnt->getList(1)) {
        if (pIdx == NULL || !pIdx->isInt()) continue;
        auto ait = mit->second.find(pIdx->getIntValue());
        if (ait != mit->second.end())
          ids[pEnt->getString(0)].insert(ait->second);
      }
    }
    LString expr;
    for (const auto &ent : ids) {
      MolCoordPtr pMol = m_pClient->getObjectByNameAs<MolCoord>(ent.first);
      if (pMol.isnull() || ent.second.empty()) continue;
      const LString one = nameSel(pMol, ent.second);
      expr = expr.isEmpty() ? "(" + one + ")" : expr + " or (" + one + ")";
    }
    if (expr.isEmpty())
      continue;

    bool bExact = true;
    molstr::SelectionPtr pSel(new molstr::SelCommand(expr));
    for (auto it = m_pClient->beginObj(); it != m_pClient->endObj() && bExact; ++it) {
      MolCoordPtr pMol(it->second, qlib::no_throw_tag());
      if (pMol.isnull()) continue;
      auto want = ids.find(pMol->getName());
      const int nwant = want == ids.end() ? 0 : int(want->second.size());
      bExact = pMol->getAtomSize(pSel) == nwant;
    }
    if (!bExact) {
      noteSkipped("named selections not made (they would also take atoms of another object)", name);
      continue;
    }

    // the scene's own style set, made when it has none
    if (nSet == qlib::invalid_uid) {
      nSet = pSM->hasStyleSet("default", nScene);
      if (nSet == qlib::invalid_uid) {
        qsys::StyleSetPtr pSet = pSM->createStyleSet("default", nScene);
        if (!pSet.isnull()) nSet = pSet->getUID();
      }
      if (nSet == qlib::invalid_uid) return;
    }
    pSM->setStrData("sel", name, expr, nScene, nSet);
  }
}

/// An ObjectMap state: [active, [[a, b, c], [alpha, beta, gamma]], space group]
/// (the crystal, or None), origin, range, dim, grid (spacing), corner,
/// extent min, extent max, map source, div (cell intervals), min, max
/// (grid indices), fdim, field, ... The field is [dims, ..., [type, ndim,
/// base size, size, dims, strides, values], points], the values with the
/// last axis fastest.
void PSEFileReader::parseObjectMap(LVarList *pData, const LString &name, bool bVisible)
{
  LVarList *pStates = pData->getList(2);
  if (pStates->empty() || !pStates->at(0)->isList())
    return;
  if (pStates->size() > 1)
    noteSkipped("objects with several states, of which one is read",
                LString::format("%s (state 1 of %d)", name.c_str(), int(pStates->size())));
  LVarList *pSt = pStates->getList(0);

  LVarList *pFDim = pSt->getList(13);
  const int na = pFDim->getInt(0), nb = pFDim->getInt(1), nc = pFDim->getInt(2);
  LVarList *pVals = pSt->getList(14)->getList(2)->getList(6);
  const size_t ntotal = size_t(na) * size_t(nb) * size_t(nc);
  if (na <= 0 || nb <= 0 || nc <= 0 || pVals->size() != ntotal) {
    noteSkipped("objects that could not be read", name);
    return;
  }
  std::vector<float> vals(ntotal);
  for (size_t i = 0; i < ntotal; ++i) {
    const LVariant *pv = pVals->at(i);
    vals[i] = float(pv->isReal() ? pv->getRealValue() : (pv->isInt() ? pv->getIntValue() : 0));
  }

  qlib::LScrSp<xtal::DensityMap> pMap(new xtal::DensityMap);
  pMap->setName(name);
  pMap->setDefaultPropFlag("name", false);
  // the last axis (c) is the fastest: CueMol's columns, then rows, sections
  pMap->setMapFloatArray(vals.data(), nc, nb, na, 2, 1, 0);

  LVarList *pDiv = pSt->getList(10);
  LVarList *pSym = pSt->at(1)->isList() ? pSt->getList(1) : NULL;
  // A grid of its own has an origin and a spacing (its crystal, when there
  // is one, is a 1 A placeholder with no space group)
  const bool bGrid = pSt->at(2)->isList() && pSt->at(5)->isList();
  if (!bGrid && pSym != NULL && pSym->size() >= 2 && pSym->at(0)->isList()) {
    // a crystallographic map: the unit cell and space group, the grid's
    // place in it in cell intervals
    LVarList *pCell = pSym->getList(0)->getList(0);
    LVarList *pAng = pSym->getList(0)->getList(1);
    int nsg = 1;
    if (pSym->at(1)->isString()) {
      symm::SymOpDB *pDB = symm::SymOpDB::getInstance();
      const int id = pDB->getSgIDByCName(pSym->getString(1));
      if (id > 0) nsg = id;
    }
    LVarList *pMin = pSt->getList(11);
    pMap->setMapParams(pMin->getInt(0), pMin->getInt(1), pMin->getInt(2),
                       pDiv->getInt(0), pDiv->getInt(1), pDiv->getInt(2));
    pMap->setXtalParams(pCell->getReal(0), pCell->getReal(1), pCell->getReal(2),
                        pAng->getReal(0), pAng->getReal(1), pAng->getReal(2), nsg);
    pMap->setDetectedMapType(xtal::DensityMap::MAPTYPE_XTAL);
  }
  else {
    // a grid of its own (`map_new`, an electrostatic potential): its origin
    // and spacing, in a box of a cell
    LVarList *pOrig = pSt->getList(2);
    LVarList *pGrid = pSt->getList(5);
    pMap->setMapParams(0, 0, 0, pDiv->getInt(0), pDiv->getInt(1), pDiv->getInt(2));
    pMap->setXtalParams(pDiv->getInt(0) * pGrid->getReal(0), pDiv->getInt(1) * pGrid->getReal(1),
                        pDiv->getInt(2) * pGrid->getReal(2), 90.0, 90.0, 90.0, 1);
    pMap->setOrigin(Vector4D(pOrig->getReal(0), pOrig->getReal(1), pOrig->getReal(2)));
    pMap->setDetectedMapType(xtal::DensityMap::MAPTYPE_EM);
  }
  // PyMOL's map object draws only the box of its extent, and disabling it
  // leaves its meshes shown; a hidden CueMol object hides its renderers too
  (void)bVisible;
  m_pClient->addObject(pMap);
}

/// An ObjectMesh / ObjectSurface state: [active, map name, map state,
/// crystal, extent flag, extent min, extent max, range, level, radius,
/// carve flag, carve buffer, carve atoms (x, y, z, ...), ...]
void PSEFileReader::parseObjectMapSurf(LVarList *pData, const LString &name, bool bMesh, bool bVisible)
{
  LVarList *pHdr = pData->getList(0);
  LVarList *pStates = pData->getList(2);
  if (pStates->empty() || !pStates->at(0)->isList())
    return;
  LVarList *pSt = pStates->getList(0);

  const LString mapName = pSt->getString(1);
  qlib::LScrSp<xtal::DensityMap> pMap = m_pClient->getObjectByNameAs<xtal::DensityMap>(mapName);
  if (pMap.isnull()) {
    noteSkipped(LString(bMesh ? "mesh" : "surface") + " objects not drawn (their map was not read)", name);
    return;
  }

  qsys::RendererPtr pRend = pMap->createRenderer(bMesh ? "contour" : "isosurf");
  xtal::MapRenderer *pMR = dynamic_cast<xtal::MapRenderer *>(pRend.get());
  if (pMR == NULL) {
    noteSkipped("objects that could not be read", name);
    return;
  }
  pRend->setName(name);
  pRend->setDefaultPropFlag("name", false);
  pRend->setPropStr("color", LString::format("#%06X", convColor(pHdr->getInt(2)) & 0xFFFFFFu));
  // PyMOL's level is the map's own value (a CCP4 map PyMOL normalized is
  // in sigma already)
  pMR->setLevel(pSt->getReal(8));

  // the box PyMOL drew: a cube around its middle, as large as its longest side
  LVarList *pMin = pSt->getList(5);
  LVarList *pMax = pSt->getList(6);
  Vector4D vmin(pMin->getReal(0), pMin->getReal(1), pMin->getReal(2));
  Vector4D vmax(pMax->getReal(0), pMax->getReal(1), pMax->getReal(2));
  const Vector4D span = vmax - vmin;
  pMR->setCenter((vmin + vmax).divide(2.0));
  pMR->setExtent(qlib::max(span.x(), qlib::max(span.y(), span.z())) / 2.0);

  // carve: the atoms PyMOL kept, by their positions, as a selection of the
  // molecule that has them
  const bool bCarve = pSt->at(10)->isInt() && pSt->getInt(10) != 0;
  if (bCarve && pSt->at(12)->isList()) {
    LVarList *pVtx = pSt->getList(12);
    std::set<std::tuple<long, long, long>> keys;
    auto key = [](double x, double y, double z) {
      return std::make_tuple(std::lround(x * 100.0), std::lround(y * 100.0), std::lround(z * 100.0));
    };
    for (size_t i = 0; i + 2 < pVtx->size(); i += 3)
      keys.insert(key(pVtx->getReal(i), pVtx->getReal(i + 1), pVtx->getReal(i + 2)));

    // PyMOL's carve selection runs over the whole scene and may take atoms
    // of other objects (the same residues of another molecule); CueMol
    // carves against one molecule: a shown one before a hidden one, then the
    // one with the most of them in the box
    const double buf = qlib::max(0.0, pSt->getReal(11));
    auto inBox = [&](const Vector4D &p) {
      return p.x() >= vmin.x() - buf && p.x() <= vmax.x() + buf && p.y() >= vmin.y() - buf &&
             p.y() <= vmax.y() + buf && p.z() >= vmin.z() - buf && p.z() <= vmax.z() + buf;
    };
    MolCoordPtr pBest;
    std::set<int> best;
    size_t bestIn = 0;
    bool bestShown = false;
    for (auto it = m_pClient->beginObj(); it != m_pClient->endObj(); ++it) {
      MolCoordPtr pMol(it->second, qlib::no_throw_tag());
      if (pMol.isnull()) continue;
      std::set<int> ids;
      size_t nIn = 0;
      for (auto ai = pMol->beginAtom(); ai != pMol->endAtom(); ++ai) {
        const Vector4D pos = ai->second->getPos();
        if (keys.count(key(pos.x(), pos.y(), pos.z()))) {
          ids.insert(ai->first);
          if (inBox(pos)) ++nIn;
        }
      }
      if (ids.empty()) continue;
      const bool shown = pMol->isVisible();
      if (pBest.isnull() || (shown && !bestShown) ||
          (shown == bestShown && (nIn > bestIn || (nIn == bestIn && ids.size() > best.size())))) {
        best = ids;
        pBest = pMol;
        bestIn = nIn;
        bestShown = shown;
      }
    }
    if (!pBest.isnull()) {
      pMR->setBndryMolName(pBest->getName());
      pMR->setBndrySel(molstr::SelectionPtr(new molstr::SelCommand(nameSel(pBest, best))));
      if (buf > 0.0)
        pMR->setBndryRng(buf);
    }
    else {
      noteSkipped("carved regions drawn whole (the atoms were not found)", name);
    }
  }
  pRend->setVisible(bVisible);
}
