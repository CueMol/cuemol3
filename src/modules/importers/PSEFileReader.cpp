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
#include <modules/molstr/MolRenderer.hpp>
#include <modules/molstr/SelCommand.hpp>
#include <modules/molstr/NameLabelRenderer.hpp>
#include <modules/molvis/AtomIntrRenderer.hpp>

#include <modules/molvis/PaintColoring.hpp>
#include <gfx/MolColorRef.hpp>
#include <gfx/SolidColor.hpp>

#include <boost/foreach.hpp>

#include <algorithm>
#include <cmath>
#include <iterator>
#include <set>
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
  : m_pSet(NULL), m_bColorWarned(false)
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
    {PSESC_label_font_id, "label_font_id", 5.0},
    {PSESC_label_outline_color, "label_outline_color", -1.0},
    {PSESC_cartoon_highlight_color, "cartoon_highlight_color", -1.0},
    {PSESC_cartoon_side_chain_helper, "cartoon_side_chain_helper", 0.0},
    {PSESC_cartoon_tube_radius, "cartoon_tube_radius", 0.5},
    {PSESC_cartoon_loop_radius, "cartoon_loop_radius", 0.2},
    {PSESC_sphere_scale, "sphere_scale", 1.0},
    {PSESC_surface_type, "surface_type", 0.0},
    {PSESC_surface_carve_cutoff, "surface_carve_cutoff", 0.0},
  };

  /// PyMOL's default label_position
  const double LABEL_POSITION_DEF[3] = {0.0, 0.0, 1.75};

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
    case PSESC_sphere_scale: return "sphere_scale";
    case PSESC_label_color: return "label_color";
    case PSESC_label_position: return "label_position";
    default: return LString::format("setting %d", id);
    }
  }

  /// PyMOL's object types the importer leaves out, by the type number
  const char *skippedObjectKind(int type)
  {
    switch (type) {
    case ObjectMap: return "map objects not read";
    case ObjectMesh: return "mesh objects not read";
    case ObjectCallback: return "callback objects not read";
    case ObjectCGO: return "CGO objects not read";
    case ObjectSurface: return "surface objects not read";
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
  const LVariant *pv = NULL;
  if (bObject) {
    auto it = m_objSet.find(PSESC_label_position);
    if (it != m_objSet.end()) pv = it->second;
  }
  else if (m_pSet != NULL && PSESC_label_position < int(m_pSet->size())) {
    pv = m_pSet->at(PSESC_label_position);
  }
  if (differs(pv, LABEL_POSITION_DEF, 3))
    noteSkipped(kind, "label_position");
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
      if (pt->size() < 1 || !pt->at(0)->isInt()) continue;
      noteSkipped("per-atom and per-bond settings not carried over", atomSettingName(pt->getInt(0)));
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
  procViewSettings(pView);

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
  pcam->setZoom(2.0 * distance * std::tan(qlib::toRadian(fov / 2.0)));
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
        if (pHost.isnull() && visible != 0)
          pHost = pMol;
      }
      else if (extra_int == ObjectMeasurement) {
        meas.emplace_back(name, pElem);
      }
      else if (const char *kind = skippedObjectKind(extra_int)) {
        noteSkipped(kind, name);
      }
    }
    else if (type == ExecSelection) {
      // pass
    }
    }
    catch (const std::exception &e) {
      LOG_DPRINTLN("PSEFileReader> object \"%s\" could not be read (%s); skipped", name.c_str(), e.what());
      noteSkipped("objects that could not be read", name);
    }
  }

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
      parseObjectMeas(pList->getList(5), pHost, m.first, pList->getInt(2) != 0);
    }
    catch (const std::exception &e) {
      LOG_DPRINTLN("PSEFileReader> object \"%s\" could not be read (%s); skipped", m.first.c_str(), e.what());
      noteSkipped("objects that could not be read", m.first);
    }
  }
}

static const int AT_CHAIN = 1;
static const int AT_RESI = 3;
static const int AT_RESN = 5;
static const int AT_NAME = 6;
static const int AT_ELEM = 7;
static const int AT_LABEL = 9;
static const int AT_BFAC = 14;
static const int AT_OCC = 15;
static const int AT_VISREP = 20;
static const int AT_COLOR = 21;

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
  if (pData->getList(4)->size() > 1)
    noteSkipped("objects with several states, of which only the first is read",
                LString::format("%s (%d states)", pMol->getName().c_str(), int(pData->getList(4)->size())));
  LVarList *pCSet = pData->getList(4)->getList(0);
  LVarList *pCoord = pCSet->getList(CT_COORD);
  LVarList *pIdxToAtm = pCSet->getList(CT_IDXTOATM);
  int nind = pIdxToAtm->size();
  LVarList *pAtmsDat = pData->getList(7);

  // atom IDs per PyMOL representation
  std::set<int> sSticks, sSpheres, sNbSpheres, sCartoon, sRibbon, sLines, sNonbonded, sSurface, sDots;
  std::vector<std::pair<int, unsigned int>> atomCols;

  std::map<int, LString> labelMap;
  int nRenamed = 0;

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
    if (repOn(pVisReps, bitmask, REP_SPHERES)) sSpheres.insert(res);
    if (repOn(pVisReps, bitmask, REP_NBSPHERES)) sNbSpheres.insert(res);
    if (repOn(pVisReps, bitmask, REP_CARTOON)) sCartoon.insert(res);
    if (repOn(pVisReps, bitmask, REP_RIBBON)) sRibbon.insert(res);
    if (repOn(pVisReps, bitmask, REP_LINES)) sLines.insert(res);
    if (repOn(pVisReps, bitmask, REP_NONBONDED)) sNonbonded.insert(res);
    if (repOn(pVisReps, bitmask, REP_SURFACE)) sSurface.insert(res);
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

  LString sel = nameSel(pMol, sSticks);
  if (!sel.isEmpty()) {
    // PyMOL's stick: joints capped by balls of the stick radius
    molstr::MolRendererPtr pRend = makeRend(pMol, "ballstick", "StickBallStick", sel, "sticks");
    if (settingReal(PSESC_stick_radius, val) && val > 0.0) {
      pRend->setPropReal("bondw", val);
      pRend->setPropReal("sphr", val);
    }
    transparency(pRend, PSESC_stick_transparency);
    setMolColPaint(pRend, settingColor(PSESC_stick_color, col), col);
  }

  sel = nameSel(pMol, sCpk);
  if (!sel.isEmpty()) {
    molstr::MolRendererPtr pRend = makeRend(pMol, "cpk", "DefaultCPK", sel, "spheres");
    transparency(pRend, PSESC_sphere_transparency);
    setMolColPaint(pRend, settingColor(PSESC_sphere_color, col), col);
  }

  sel = nameSel(pMol, sCartoon);
  if (!sel.isEmpty()) {
    // CueMol's ribbon draws no nucleic acid: a tube along the phosphates
    // draws its backbone and nucl the rungs of PyMOL's ladder
    const bool bCol = settingColor(PSESC_cartoon_color, col);
    const LString parts[3][3] = {{"ribbon", "DefaultRibbon", "cartoon"},
                                 {"tube", "PymNuclTube", "nucltube"},
                                 {"nucl", "DefaultNucl,PymNucl", "nucl"}};
    for (int k = 0; k < 3; ++k) {
      const LString psel = "(" + sel + ")" + (k == 0 ? " and not nucleic" : " and nucleic");
      molstr::SelectionPtr pTest(new molstr::SelCommand(psel));
      if (pMol->getAtomSize(pTest) == 0) continue;
      molstr::MolRendererPtr pRend = makeRend(pMol, parts[k][0], parts[k][1], psel, parts[k][2]);
      transparency(pRend, PSESC_cartoon_transparency);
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
    molstr::MolRendererPtr pRend = makeRend(pMol, "simple", "DefaultSimple", sel, "lines");
    if (settingReal(PSESC_line_width, val) && val > 0.0)
      pRend->setPropReal("width", val);
    setMolColPaint(pRend, settingColor(PSESC_line_color, col), col);
  }

  sel = nameSel(pMol, sSurface);
  if (!sel.isEmpty()) {
    // Built from the polymer, as PyMOL leaves solvent and ligands out; the
    // atoms flagged show their patches
    molstr::MolRendererPtr pRend = makeRend(pMol, "dsurface", "", "protein or nucleic", "surface");
    pRend->setPropStr("showsel", sel);
    transparency(pRend, PSESC_transparency);
    if (settingReal(PSESC_solvent_radius, val) && val > 0.0)
      pRend->setPropReal("proberad", val);
    setMolColPaint(pRend, settingColor(PSESC_surface_color, col), col);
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
