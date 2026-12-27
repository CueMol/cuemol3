// -*-Mode: C++;-*-
//
// Whole files read the way the application reads them: a reader made by
// the stream manager (so it has the defaults of its interface), then the
// topology dictionary applied. These pin the result of the pipeline, not
// one rule of a format.
//

#include <gtest/gtest.h>
#include <common.h>
#include <qlib/LExceptions.hpp>
#include <string>
#include "molstr/MolCoord.hpp"
#include "molvis/AtomIntrRenderer.hpp"
#include "qsys/InOutHandler.hpp"
#include "qsys/ObjReader.hpp"
#include "qsys/Renderer.hpp"
#include "qsys/Scene.hpp"
#include "qsys/SceneManager.hpp"
#include "qsys/SceneXMLReader.hpp"
#include "qsys/StreamManager.hpp"

using molstr::MolCoordPtr;
using qlib::LString;

namespace {

MolCoordPtr readFile(const char *nickname, const char *fname)
{
    qsys::InOutHandlerPtr pHandler = qsys::StreamManager::getInstance()->createHandler(
        nickname, qsys::InOutHandler::IOH_CAT_OBJREADER);
    qsys::ObjReader *pReader = dynamic_cast<qsys::ObjReader *>(pHandler.get());
    if (pReader == nullptr) return MolCoordPtr();
    pReader->setPath(LString(CUEMOL2_TEST_DATA_DIR "/") + fname);
    qsys::ObjectPtr pObj = pReader->createDefaultObj();
    pReader->attach(pObj);
    pReader->read();
    pReader->detach();
    return MolCoordPtr(pObj, qlib::no_throw_tag());
}

}  // namespace

// Crambin from the PDB's mmCIF file: every atom, and the bonds of the
// dictionary plus the three disulfides.
TEST(RealFiles, CrambinMmcifAtomsAndBonds)
{
    MolCoordPtr pMol = readFile("mmcif", "1crn.cif");
    ASSERT_FALSE(pMol.isnull());
    EXPECT_EQ(pMol->getAtomSize(), 327);
    EXPECT_EQ(pMol->getBondSize(), 337);
}

// A small file whose residue is in no dictionary: its bonds come from the
// distances between the atoms.
TEST(RealFiles, UnknownResidueMmcifIsBondedByDistance)
{
    MolCoordPtr pMol = readFile("mmcif", "3RXN_mod.cif");
    ASSERT_FALSE(pMol.isnull());
    EXPECT_EQ(pMol->getAtomSize(), 9);
    EXPECT_EQ(pMol->getBondSize(), 7);
}

// A measurement renderer names its atoms either as chain.residue.atom or
// by atom ID. In this scene file the chain is called "9": "9.27.CA" must be
// read as chain 9, residue 27, atom CA, not as a number.
TEST(RealFiles, MeasurementAtomsResolveInAChainNamedByADigit)
{
    qsys::SceneManager *pSM = qsys::SceneManager::getInstance();
    qsys::ScenePtr pScene = pSM->createScene();
    {
        qsys::SceneXMLReader r;
        r.setPath(CUEMOL2_TEST_DATA_DIR "/number_chain_atomintr1.qsc");
        r.attach(pScene);
        try {
            r.read();
        }
        catch (const qlib::LException &e) {
            FAIL() << "reading the scene file threw: " << e.getMsg().c_str();
        }
        r.detach();
    }
    qsys::ObjectPtr pObj = pScene->getObjectByName("number_chain_260112.pdb");
    ASSERT_FALSE(pObj.isnull());

    // <line aid1="9.27.CA" aid2="A.3.CA"/> and <line aid1="43" aid2="88"/>
    // name the same two atoms
    for (const char *name : {"measure", "measure2"}) {
        molvis::AtomIntrRenderer *pRend = nullptr;
        for (qsys::Object::RendIter it = pObj->beginRend(); it != pObj->endRend(); ++it)
            if (it->second->getName().equals(name))
                pRend = dynamic_cast<molvis::AtomIntrRenderer *>(it->second.get());
        ASSERT_NE(pRend, nullptr) << name;
        const LString json = pRend->getDefsJSON();
        EXPECT_STREQ(json.c_str(),
                     "[{\"id\": 0,\"mode\": 1,\"a0\": \"9 ALA 27 CA\",\"a1\": \"A CYS 3 CA\"}]")
            << name;
    }
    pSM->destroyScene(pScene->getUID());
}
