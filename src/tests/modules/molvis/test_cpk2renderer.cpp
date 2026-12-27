// -*-Mode: C++;-*-
//
// Which renderers of a molecule take part in the fast GI probe grid.
//

#include <gtest/gtest.h>
#include <common.h>
#include "molvis/CPK2Renderer.hpp"
#include "molstr/MolAtom.hpp"
#include "molstr/MolCoord.hpp"
#include <qsys/AmbientProbeVolume.hpp>
#include <qsys/Scene.hpp>
#include <qsys/SceneManager.hpp>
#include <qsys/style/StyleFile.hpp>

#include <vector>

// ---- Fast GI probe grid: only lit renderers drawn with a normal occlude ----

// A lines-only renderer and a renderer whose material is lit by the ambient
// light alone are drawn without a normal and discarded in the probe bake, so
// their atoms must not widen the probe grid either.
TEST(CPK2RendererTest, ProbeGridSkipsLineAndUnlitRenderers)
{
    qsys::ScenePtr pScene = qsys::SceneManager::getInstance()->createScene();
    // The materials are those of default_style.xml, which the test
    // environment loads through the system configuration.

    molstr::MolCoordPtr pMol(MB_NEW molstr::MolCoord());
    for (int i = 0; i < 2; ++i) {
        molstr::MolAtomPtr pAtom(MB_NEW molstr::MolAtom());
        pAtom->setChainName("A");
        pAtom->setResName("ALA");
        pAtom->setResIndex(molstr::ResidIndex(i + 1));
        pAtom->setName("CA");
        pAtom->setElementName("C");
        pAtom->setPos(qlib::Vector4D(4.0 * i, 0.0, 0.0));
        pMol->appendAtom(pAtom);
    }
    pScene->addObject(pMol);
    qsys::RendererPtr pCpk = pMol->createRenderer("cpk");
    ASSERT_FALSE(pMol->createRenderer("simple").isnull());

    std::vector<qlib::Vector4D> sph;
    qsys::AmbientProbeVolume::collectOccluderBounds(pScene, sph);
    EXPECT_EQ(sph.size(), 2u) << "the cpk atoms only";

    pCpk->setDefaultMaterial("nolighting");
    sph.clear();
    qsys::AmbientProbeVolume::collectOccluderBounds(pScene, sph);
    EXPECT_TRUE(sph.empty());

    const qlib::uid_t uid = pScene->getUID();
    pMol = molstr::MolCoordPtr();
    pCpk = qsys::RendererPtr();
    pScene = qsys::ScenePtr();
    qsys::SceneManager::getInstance()->destroyScene(uid);
}
