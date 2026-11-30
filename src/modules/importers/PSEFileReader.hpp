// -*-Mode: C++;-*-
//
//  PyMOL Session File Reader
//

#ifndef PSE_FILE_READER_HPP_INCLUDED
#define PSE_FILE_READER_HPP_INCLUDED

#include "importers.hpp"

#include <qsys/Scene.hpp>
#include <qsys/InOutHandler.hpp>
#include <modules/molstr/molstr.hpp>
#include <qlib/LVarList.hpp>

#include <map>
#include <vector>


namespace importers {

  using qlib::LString;
  using qsys::ScenePtr;

  class IMPORTERS_API PSEFileReader : public qsys::InOutHandler
  {
    MC_SCRIPTABLE;

  private:

    ScenePtr m_pClient;

    //////////

  public:
    PSEFileReader();

    ~PSEFileReader() override;

    /// Get category ID
    int getCatID() const override;

    virtual void read();

    ////////////////////////////////////////
    // Client management

    /// attach to and lock the target object
    virtual void attach(ScenePtr pScene);

    /// detach from the target object
    virtual ScenePtr detach();

    ScenePtr getClient() const { return m_pClient; }

    /////////////////////////////////
    // Attributes

    /// Get name of the writer
    const char *getName() const override;

    /// Get file-type description
    const char *getTypeDescr() const override;

    /// Get file extension
    const char *getFileExt() const override;

    /// What the last read() left out (objects, states, settings), one line
    /// per kind, separated by newlines; empty when everything was read
    LString getWarnings() const;

  private:

    /// Settings table indexed by PyMOL setting ID (owns its entries)
    qlib::LVarList *m_pSet;

    /// Set once an unknown color index has been reported for this read
    bool m_bColorWarned;

    /// Colours the session defines (`set_color`, the "colors" list), by index
    std::map<int, unsigned int> m_sessionColors;

    /// The settings of the object being read (ObjectMolecule pData[0][8]),
    /// which override the global ones; by setting ID, not owned
    std::map<int, const qlib::LVariant *> m_objSet;

    /// What was left out, by kind (`"map objects not read"`), with the names
    /// of the objects or settings it concerns; see getWarnings()
    std::map<LString, std::vector<LString>> m_skipped;

    /// Record that `name` was left out, under `kind`
    void noteSkipped(const LString &kind, const LString &name);

    /// The object being read, for the warnings
    LString m_curName;

    /// Screen pixels per angstrom at the session's view (PyMOL's window
    /// height over the view's zoom), to turn label_position into pixels
    double m_dPxPerAng;

    /// The session's "main" (PyMOL's window size), or null
    qlib::LVarList *m_pMain;

    /// The per-atom settings, by unique id and setting id (the session's
    /// "unique_settings"; the values are owned by the read's pickle)
    std::map<int, std::map<int, const qlib::LVariant *>> m_atomSet;

    /// Each molecule's atoms: the PyMOL atom index (in the object's atom
    /// list) to the CueMol atom ID, by object name (for named selections)
    std::map<LString, std::map<int, int>> m_atomIds;

    /// Register the session's named selections (the "names" entries of
    /// type ExecSelection) in the scene, by atom names
    void procSelections(const std::vector<std::pair<LString, qlib::LVarList *>> &sels);

    /// Note the settings that change PyMOL's look and are not carried over:
    /// the object's own (m_objSet) or, with bObject false, the global ones
    void noteUnmappedSettings(bool bObject);

    /// Note the per-atom settings (the session's "unique_settings")
    void noteAtomSettings(qlib::LVarList *pUnique);

    /// A setting's value: the object's, else the global one, else null
    /// (a session stores only the settings that differ from PyMOL's defaults).
    const qlib::LVariant *findSetting(int id) const;
    bool settingReal(int id, double &rval) const;
    /// A colour setting: false when unset or -1 (PyMOL's "default")
    bool settingColor(int id, unsigned int &rargb);

    void procColors(qlib::LVarList *pColors);
    void setupObjectSettings(qlib::LVarList *pObjData);

    unsigned int convColor(int ncol);

    void procViewSettings(qlib::LVarList *pView);

    void procNames(qlib::LVarList *pNames);

    void parseObjectMolecule(qlib::LVarList *pData, molstr::MolCoordPtr pMol);

    void parseObjectMeas(qlib::LVarList *pData, molstr::MolCoordPtr pMol, const LString &name, bool bVisible);

    /// A map object (ObjectMap) as a DensityMap: its first state's grid values,
    /// with the crystal (a map read from a CCP4 file) or the grid's origin and
    /// spacing (`map_new` and the like)
    void parseObjectMap(qlib::LVarList *pData, const LString &name, bool bVisible);

    /// A mesh or surface object (ObjectMesh, ObjectSurface) as a contour
    /// renderer (`contour` or `isosurf`) on the map it was made from
    void parseObjectMapSurf(qlib::LVarList *pData, const LString &name, bool bMesh, bool bVisible);

    /// The colour of label text: the session's label_color, else PyMOL's
    /// "front" (black on a light background, white on a dark one)
    unsigned int labelColor();

    void setupSettingList(qlib::LVarList *pSet);
    
  };

  ////////////////////////////////////////////////////////////


}

#endif

