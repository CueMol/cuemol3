// -*-Mode: C++;-*-
//
// ScalarScheme on a renderer: how the scheme (atom -> number) and the
// renderer's numeric properties decide a radius together. The radii are read
// from CPK2Renderer::collectOccluderBounds, which needs no GL context.
//

#include <gtest/gtest.h>
#include <common.h>

#include <modules/molstr/MolAtom.hpp>
#include <modules/molstr/MolCoord.hpp>
#include <modules/molstr/PaintScalar.hpp>
#include <modules/molstr/RampScalar.hpp>
#include <modules/molstr/ScalarScheme.hpp>
#include <modules/molstr/SelCommand.hpp>
#include <modules/molvis/CPK2Renderer.hpp>
#include <qlib/LDOM2Stream.hpp>
#include <qlib/LDOM2Tree.hpp>
#include <qlib/LVariant.hpp>
#include <qlib/StringStream.hpp>
#include <qsys/Scene.hpp>
#include <qsys/SceneManager.hpp>
#include <qsys/UndoManager.hpp>
#include <qsys/style/StyleFile.hpp>

#include <functional>
#include <vector>

using namespace molstr;
using qlib::LString;
using qlib::Vector4D;

namespace {

class ScalarSchemeTest : public ::testing::Test
{
protected:
    qsys::ScenePtr m_pScene;
    MolCoordPtr m_pMol;
    qsys::RendererPtr m_pRend;

    void SetUp() override
    {
        m_pScene = qsys::SceneManager::getInstance()->createScene();
        m_pMol = MolCoordPtr(MB_NEW MolCoord());
        addAtom(1, "CA", "C");
        addAtom(1, "N", "N");
        addAtom(2, "CA", "C");
        m_pScene->addObject(m_pMol);
        m_pRend = m_pMol->createRenderer("cpk");
    }

    void TearDown() override
    {
        const qlib::uid_t uid = m_pScene->getUID();
        m_pRend = qsys::RendererPtr();
        m_pMol = MolCoordPtr();
        m_pScene = qsys::ScenePtr();
        qsys::SceneManager::getInstance()->destroyScene(uid);
    }

    void addAtom(int resid, const char *name, const char *elem)
    {
        MolAtomPtr pAtom(MB_NEW MolAtom());
        pAtom->setChainName("A");
        pAtom->setResName("ALA");
        pAtom->setResIndex(ResidIndex(resid));
        pAtom->setName(name);
        pAtom->setElementName(elem);
        pAtom->setPos(Vector4D(4.0 * resid, 0.0, 0.0));
        m_pMol->appendAtom(pAtom);
    }

    SelectionPtr sel(const char *expr)
    {
        SelCommand *pCom = MB_NEW SelCommand();
        SelectionPtr pSel(pCom);
        EXPECT_TRUE(pCom->compile(expr, m_pScene->getUID())) << expr;
        return pSel;
    }

    /// Radii of 1/CA, 1/N, 2/CA
    std::vector<double> radii()
    {
        std::vector<Vector4D> sph;
        m_pRend->collectOccluderBounds(sph);
        std::vector<double> res;
        for (const Vector4D &v : sph) res.push_back(v.w());
        return res;
    }

    void setScheme(ScalarScheme *p)
    {
        ScalarSchemePtr pSchm(p);
        qlib::LVariant var;
        var.setObjectPtr(pSchm.copy());
        ASSERT_TRUE(m_pRend->setProperty("vdwr_scheme", var));
    }

    template <class T>
    T *scheme()
    {
        auto *pCpk = dynamic_cast<molvis::CPK2Renderer *>(m_pRend.get());
        return dynamic_cast<T *>(pCpk->getVdwrScheme().get());
    }

    void txn(const std::function<void()> &edit)
    {
        m_pScene->getUndoMgr()->startTxn("edit");
        edit();
        m_pScene->getUndoMgr()->commitTxn();
    }

    void undo() { ASSERT_TRUE(m_pScene->getUndoMgr()->undo()); }

    /// Save the renderer and replace it by one read back, as a scene load does
    void saveAndLoad()
    {
        qlib::LDom2Tree tree("renderer");
        m_pRend->writeTo2(tree.top());
        qlib::StrOutStream sos;
        qlib::LDom2OutStream out(sos);
        out.write(&tree);

        qlib::StrInStream sis(sos.getString());
        qlib::LDom2InStream in(sis);
        qlib::LDom2Tree rtree;
        in.read(rtree);
        m_pRend = m_pMol->createRenderer("cpk");
        m_pRend->readFrom2(rtree.top());
        m_pRend->reapplyStyle();
    }
};

typedef std::vector<double> Radii;

}  // namespace

// The numbers stay the radii of the atoms the scheme has no value for, and
// neither replaces the other.
TEST_F(ScalarSchemeTest, SchemeAndNumbersAreIndependent)
{
    EXPECT_EQ(radii(), (Radii{1.7, 1.55, 1.7}));

    PaintScalar *pPaint = MB_NEW PaintScalar();
    pPaint->append(sel("resi 1 and name CA"), 0.5);
    pPaint->append(sel("resi 1"), 0.8);
    setScheme(pPaint);
    // the first matching entry decides
    EXPECT_EQ(radii(), (Radii{0.5, 0.8, 1.7}));

    ASSERT_TRUE(m_pRend->setPropReal("vdwr_C", 2.0));
    EXPECT_EQ(radii(), (Radii{0.5, 0.8, 2.0}));

    txn([&] { m_pRend->resetProperty("vdwr_scheme"); });
    EXPECT_EQ(radii(), (Radii{2.0, 1.55, 2.0}));
    undo();
    EXPECT_EQ(radii(), (Radii{0.5, 0.8, 2.0}));
}

TEST_F(ScalarSchemeTest, PaintEntryEditsAreUndoable)
{
    setScheme(MB_NEW PaintScalar());
    PaintScalar *pPaint = scheme<PaintScalar>();
    ASSERT_NE(pPaint, nullptr);

    txn([&] { pPaint->append(sel("resi 1"), 0.5); });
    txn([&] { pPaint->changeAt(0, sel("resi 2"), 0.6); });
    txn([&] { pPaint->clear(); });
    EXPECT_EQ(radii(), (Radii{1.7, 1.55, 1.7}));
    undo();
    EXPECT_EQ(radii(), (Radii{1.7, 1.55, 0.6}));
    undo();
    EXPECT_EQ(radii(), (Radii{0.5, 0.5, 1.7}));
    undo();
    EXPECT_EQ(radii(), (Radii{1.7, 1.55, 1.7}));
}

// Styles go through the same setters as the user's edits.
TEST_F(ScalarSchemeTest, StyleKeepsTheSchemeAndTheUsersNumber)
{
    qlib::StrInStream sis("<styles><style id=\"BigCPK\" type=\"renderer\""
                          " vdwr_C=\"2.5\" vdwr_N=\"2.4\"/></styles>");
    qsys::StyleFile().loadStream(sis, m_pScene->getUID(), "");

    ASSERT_TRUE(m_pRend->setPropReal("vdwr_N", 1.0));
    m_pRend->applyStyles("BigCPK");
    EXPECT_EQ(radii(), (Radii{2.5, 1.0, 2.5}));

    PaintScalar *pPaint = MB_NEW PaintScalar();
    pPaint->append(sel("resi 1"), 0.5);
    setScheme(pPaint);
    m_pRend->reapplyStyle();
    EXPECT_EQ(radii(), (Radii{0.5, 0.5, 2.5}));
}

TEST_F(ScalarSchemeTest, SchemesSurviveSaveAndLoad)
{
    PaintScalar *pPaint = MB_NEW PaintScalar();
    pPaint->append(sel("resi 1"), 0.5);
    setScheme(pPaint);
    ASSERT_TRUE(m_pRend->setPropReal("vdwr_C", 2.0));
    saveAndLoad();
    EXPECT_EQ(radii(), (Radii{0.5, 0.5, 2.0}));

    setScheme(MB_NEW UniformScalar(1.25));
    // set through the property, or it is saved as a default value
    ASSERT_TRUE(scheme<UniformScalar>()->setPropReal("val", 1.25));
    saveAndLoad();
    EXPECT_EQ(radii(), (Radii{1.25, 1.25, 1.25}));
}

// The atoms without the property keep the numbers, and do not take part in the
// automatic range.
TEST_F(ScalarSchemeTest, AtomPropertyDecidesOnlyTheAtomsHavingIt)
{
    m_pMol->getAtom("A", ResidIndex(1), "CA")->setAtomPropReal("rad", 2.0);
    m_pMol->getAtom("A", ResidIndex(2), "CA")->setAtomPropInt("rad", 4);

    setScheme(MB_NEW AtomPropScalar());
    ASSERT_TRUE(m_pRend->setNestedProperty("vdwr_scheme.propname", qlib::LVariant(LString("rad"))));
    ASSERT_TRUE(m_pRend->setNestedProperty("vdwr_scheme.factor", qlib::LVariant(0.5)));
    EXPECT_EQ(radii(), (Radii{1.0, 1.55, 2.0}));

    ASSERT_TRUE(m_pRend->setNestedProperty("vdwr_scheme.convert", qlib::LVariant(LString("linear"))));
    ASSERT_TRUE(m_pRend->setNestedProperty("vdwr_scheme.lowval", qlib::LVariant(1.0)));
    ASSERT_TRUE(m_pRend->setNestedProperty("vdwr_scheme.highval", qlib::LVariant(3.0)));
    EXPECT_EQ(radii(), (Radii{0.5, 1.55, 1.5}));
}
