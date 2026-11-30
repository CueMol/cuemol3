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

    void setupSettingList(qlib::LVarList *pSet);
    
  };

  ////////////////////////////////////////////////////////////


}

#endif

