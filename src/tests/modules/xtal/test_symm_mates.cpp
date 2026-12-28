// -*-Mode: C++;-*-
//
// Crystal symmetry of a molecule (module symm): the mates SymOpDB finds, the
// copies SymmRenderer draws, and the crystal information in PDB files and
// QDF streams. The expected copies are worked out by hand from the operators
// of P212121:
//
//   0: x, y, z            1: 1/2-x, -y, 1/2+z
//   2: -x, 1/2+y, 1/2-z   3: 1/2+x, 1/2-y, -z
//

#include <gtest/gtest.h>
#include <common.h>
#include <gfx/DisplayContext.hpp>
#include <qlib/LExceptions.hpp>
#include <qlib/LScrVector4D.hpp>
#include <qlib/LVariant.hpp>
#include <qlib/StringStream.hpp>
#include <qsys/Object.hpp>
#include <qsys/Renderer.hpp>
#include <qsys/Scene.hpp>
#include <qsys/SceneManager.hpp>
#include <algorithm>
#include <cmath>
#include <regex>
#include <sstream>
#include <string>
#include <vector>
#include "molstr/MolAtom.hpp"
#include "molstr/MolCoord.hpp"
#include "molstr/PDBFileReader.hpp"
#include "molstr/PDBFileWriter.hpp"
#include "symm/CrystalInfo.hpp"
#include "symm/SymOpDB.hpp"

using molstr::MolAtom;
using molstr::MolAtomPtr;
using molstr::MolCoord;
using molstr::MolCoordPtr;
using molstr::ResidIndex;
using qlib::LString;
using qlib::Matrix4D;
using qlib::Vector4D;
using symm::CrystalInfo;
using symm::CrystalInfoPtr;
using symm::SymOpDB;

namespace {

const int kP212121 = 19;

/// A molecule in a scene, with one carbon atom per residue (1, 2, ...)
class SymmMates : public ::testing::Test
{
protected:
    qsys::ScenePtr m_pScene;
    MolCoordPtr m_pMol;

    void SetUp() override
    {
        m_pScene = qsys::SceneManager::getInstance()->createScene();
        m_pMol = MolCoordPtr(MB_NEW MolCoord());
        m_pScene->addObject(m_pMol);
    }

    void TearDown() override
    {
        const qlib::uid_t uid = m_pScene->getUID();
        m_pMol = MolCoordPtr();
        m_pScene = qsys::ScenePtr();
        qsys::SceneManager::getInstance()->destroyScene(uid);
    }

    void addAtom(int resi, double x, double y, double z)
    {
        MolAtomPtr pAtom(MB_NEW MolAtom());
        pAtom->setChainName("A");
        pAtom->setResName("XXX");
        pAtom->setResIndex(ResidIndex(resi));
        pAtom->setName("C1");
        pAtom->setElementName("C");
        pAtom->setPos(Vector4D(x, y, z));
        m_pMol->appendAtom(pAtom);
    }

    void setCrystal(double a, double b, double c, int nsg)
    {
        CrystalInfoPtr pci = m_pMol->getCreateExtData("CrystalInfo");
        pci->setCellDimension(a, b, c, 90.0, 90.0, 90.0);
        pci->setSG(nsg);
    }
};

/// One element of the findMatesJSON() array
struct Mate
{
    int op, t[3];
    std::vector<double> mat;
};

/// Strict reading of the array: any other key, order or spacing fails
std::vector<Mate> parseMates(const std::string &json)
{
    static const std::regex re(
        "\\{\"op\":(\\d+),\"t\":\\[(-?\\d+),(-?\\d+),(-?\\d+)\\],\"mat\":\\[([^\\]]*)\\]\\}");
    std::vector<Mate> mates;
    std::string rebuilt = "[";
    for (std::sregex_iterator it(json.begin(), json.end(), re), end; it != end; ++it) {
        Mate m;
        m.op = std::stoi((*it)[1]);
        for (int i = 0; i < 3; ++i) m.t[i] = std::stoi((*it)[2 + i]);
        std::istringstream iss((*it)[5].str());
        for (std::string v; std::getline(iss, v, ',');) m.mat.push_back(std::stod(v));
        rebuilt += (mates.empty() ? "" : ",") + it->str();
        mates.push_back(m);
    }
    EXPECT_EQ(json, rebuilt + "]");
    return mates;
}

/// Records where the current model-view matrix puts a point
class CopyRecorder : public qsys::Renderer
{
public:
    Vector4D m_pos;
    std::vector<Vector4D> m_copies;

    explicit CopyRecorder(const Vector4D &pos) : m_pos(pos) { m_pos.w() = 1.0; }

    const char *getTypeName() const override { return "copyrecorder"; }
    bool isCompatibleObj(qsys::ObjectPtr) const override { return true; }
    Vector4D getCenter() const override { return Vector4D(); }
    void unloading() override {}
    qlib::LCloneableObject *clone() const override { return nullptr; }
    void display(gfx::DisplayContext *pdc) override
    {
        m_copies.push_back(pdc->getModelViewMat().mulvec(m_pos));
    }
};

class StubDC : public gfx::DisplayContext
{
public:
    bool setCurrent() override { return true; }
    bool isCurrent() const override { return true; }
    bool isFile() const override { return false; }
    void vertex(const Vector4D &) override {}
    void normal(const Vector4D &) override {}
    void setPolygonMode(int) override {}
    void startPoints() override {}
    void startPolygon() override {}
    void startLines() override {}
    void startLineStrip() override {}
    void startTriangles() override {}
    void startTriangleStrip() override {}
    void startTriangleFan() override {}
    void startQuadStrip() override {}
    void startQuads() override {}
    void end() override {}
};

/// The two lists hold the same points, in any order
void expectSamePoints(const std::vector<Vector4D> &got, const std::vector<Vector4D> &expected)
{
    EXPECT_EQ(got.size(), expected.size());
    for (const Vector4D &e : expected) {
        const bool found = std::any_of(got.begin(), got.end(), [&](const Vector4D &g) {
            return std::abs(g.x() - e.x()) < 1e-3 && std::abs(g.y() - e.y()) < 1e-3 &&
                   std::abs(g.z() - e.z()) < 1e-3;
        });
        EXPECT_TRUE(found) << "no copy at " << e.x() << "," << e.y() << "," << e.z();
    }
}

MolCoordPtr readPdb(const std::string &text)
{
    molstr::PDBFileReader reader;
    reader.m_bBuild2ndry = false;
    qlib::StrInStream ins(text.data(), int(text.size()));
    return MolCoordPtr(reader.load(ins));
}

const char *const kAtomLine =
    "ATOM      1  CA  ALA A   1       1.000   2.000   3.000  1.00 20.00           C\n";

}  // namespace

// getSgNamesJSON(): the space groups of one crystal system, by number.
TEST(SymOpDB, ListsTheSpaceGroupsOfACrystalSystem)
{
    SymOpDB *pdb = SymOpDB::getInstance();
    EXPECT_STREQ(pdb->getSgNamesJSON("TRICLINIC").c_str(),
                 "[{\"cname\":\"P 1\",\"id\":1},{\"cname\":\"P -1\",\"id\":2}]");
    EXPECT_THROW(pdb->getSgNamesJSON("NOSUCH"), qlib::IllegalArgumentException);
}

// findMatesJSON(): the copies with an atom within the cutoff of a selected
// atom, as [{"op":index,"t":[a,b,c],"mat":[16 numbers row by row]}].
// Cell 40 x 50 x 6. Atom 1 lies 2 A off the 21 axis along c, so that
// operator 1 puts it at (9, 0, +-3), sqrt(2^2 + 3^2) = 3.61 A away; its next
// neighbours are the lattice copies at 6 A. Atom 2 has nothing within 4 A.
TEST_F(SymmMates, FindMatesListsTheTouchingCopies)
{
    addAtom(1, 11.0, 0.0, 0.0);
    addAtom(2, 5.0, 12.0, 0.0);
    SymOpDB *pdb = SymOpDB::getInstance();
    const qlib::uid_t uid = m_pMol->getUID();

    EXPECT_THROW(pdb->findMatesJSON(uid, "", 4.0), qlib::IllegalArgumentException)
        << "a molecule without crystal information";
    setCrystal(40.0, 50.0, 6.0, kP212121);

    for (const char *sel : {"", "resi 1"}) {
        SCOPED_TRACE(sel);
        std::vector<Mate> mates = parseMates(pdb->findMatesJSON(uid, sel, 4.0).c_str());
        ASSERT_EQ(mates.size(), 2u);
        std::sort(mates.begin(), mates.end(),
                  [](const Mate &a, const Mate &b) { return a.t[2] < b.t[2]; });
        for (int i = 0; i < 2; ++i) {
            const Mate &m = mates[i];
            EXPECT_EQ(m.op, 1);
            EXPECT_EQ(m.t[0], 0);
            EXPECT_EQ(m.t[1], 0);
            EXPECT_EQ(m.t[2], i - 1);
            // orthogonal coordinates: (20 - x, -y, z -+ 3)
            const double exp[16] = {-1, 0, 0, 20, 0, -1, 0, 0,
                                    0,  0, 1, (i == 0) ? -3.0 : 3.0, 0, 0, 0, 1};
            ASSERT_EQ(m.mat.size(), 16u);
            for (int j = 0; j < 16; ++j) EXPECT_NEAR(m.mat[j], exp[j], 1e-6) << "element " << j;
        }
    }

    EXPECT_STREQ(pdb->findMatesJSON(uid, "resi 2", 4.0).c_str(), "[]");
    EXPECT_STREQ(pdb->findMatesJSON(uid, "", 3.5).c_str(), "[]");
}

// SymmRenderer draws the other renderers of the molecule once per copy, and
// not in place (the identity). Cell 10 x 20 x 30, one atom.
TEST_F(SymmMates, RendererDrawsTheCellOrTheSurroundings)
{
    // fractional (1.1, 0.2, 0.3): one cell outside along a
    const Vector4D pos(11.0, 4.0, 9.0);
    addAtom(1, pos.x(), pos.y(), pos.z());
    setCrystal(10.0, 20.0, 30.0, kP212121);
    CopyRecorder *pRec = MB_NEW CopyRecorder(pos);
    m_pMol->attachRenderer(qsys::RendererPtr(pRec));
    qsys::RendererPtr pSymm = m_pMol->createRenderer("*symm");
    StubDC dc;
    auto draw = [&]() {
        pRec->m_copies.clear();
        pSymm->display(&dc);
        return pRec->m_copies;
    };

    // unit cell mode: one copy per operator, its centre inside the cell
    ASSERT_TRUE(pSymm->setPropBool("unitcell", true));
    {
        SCOPED_TRACE("unit cell");
        expectSamePoints(draw(), {Vector4D(1.0, 4.0, 9.0), Vector4D(4.0, 16.0, 24.0),
                                  Vector4D(9.0, 14.0, 6.0), Vector4D(6.0, 6.0, 21.0)});
    }

    // extent mode: the copies whose centre is within extent of the centre
    // point. Around the molecule: the a translations at 10 A and operator 2
    // at sqrt(2^2 + 10^2 + 3^2) = 10.63 A; the others are 12 A away in z.
    ASSERT_TRUE(pSymm->setPropBool("unitcell", false));
    auto setCenter = [&](const Vector4D &v) {
        qlib::LVariant var;
        var.setObjectPtr(MB_NEW qlib::LScrVector4D(v));
        ASSERT_TRUE(pSymm->setProperty("center", var));
    };
    setCenter(pos);
    ASSERT_TRUE(pSymm->setPropReal("extent", 11.0));
    {
        SCOPED_TRACE("around the molecule");
        expectSamePoints(draw(), {Vector4D(1.0, 4.0, 9.0), Vector4D(21.0, 4.0, 9.0),
                                  Vector4D(9.0, 14.0, 6.0), Vector4D(9.0, -6.0, 6.0)});
    }
    {
        // around a point ten cells away the lattice copy there counts too
        SCOPED_TRACE("around a distant point");
        setCenter(Vector4D(111.0, 4.0, 9.0));
        expectSamePoints(draw(), {Vector4D(101.0, 4.0, 9.0), Vector4D(111.0, 4.0, 9.0),
                                  Vector4D(121.0, 4.0, 9.0), Vector4D(109.0, 14.0, 6.0),
                                  Vector4D(109.0, -6.0, 6.0)});
    }
    {
        SCOPED_TRACE("maxop");
        ASSERT_TRUE(pSymm->setPropInt("maxop", 2));
        ASSERT_TRUE(pSymm->setPropReal("extent", 11.0));
        EXPECT_EQ(draw().size(), 2u);
    }
}

// CRYST1 through the PDB reader and writer: cell and space group survive.
// The 1 x 1 x 1 cell of NMR entries is a placeholder, not a crystal.
TEST(CrystalInfoIO, PdbCryst1RoundTrip)
{
    const std::string cryst1 =
        "CRYST1   57.123   58.250   68.375  90.00 104.25  90.00 C 1 2 1       4";
    MolCoordPtr pFirst = readPdb(cryst1 + "\n" + kAtomLine + "END\n");
    ASSERT_FALSE(pFirst.isnull());

    molstr::PDBFileWriter writer;
    writer.attach(pFirst);
    qlib::StrOutStream os;
    ASSERT_TRUE(writer.write(os));
    writer.detach();
    const std::string text = os.getString().c_str();
    // the columns of the record, up to the Z value
    EXPECT_NE(text.find(cryst1.substr(0, 66)), std::string::npos) << text;

    MolCoordPtr pSecond = readPdb(text);
    ASSERT_FALSE(pSecond.isnull());
    CrystalInfoPtr pci = pSecond->getExtData("CrystalInfo");
    ASSERT_FALSE(pci.isnull());
    EXPECT_NEAR(pci->a(), 57.123, 1e-6);
    EXPECT_NEAR(pci->b(), 58.25, 1e-6);
    EXPECT_NEAR(pci->c(), 68.375, 1e-6);
    EXPECT_NEAR(pci->alpha(), 90.0, 1e-6);
    EXPECT_NEAR(pci->beta(), 104.25, 1e-6);
    EXPECT_NEAR(pci->gamma(), 90.0, 1e-6);
    EXPECT_EQ(pci->getSG(), 5);  // C2

    MolCoordPtr pNmr = readPdb(
        std::string("CRYST1    1.000    1.000    1.000  90.00  90.00  90.00 P 1           1\n") +
        kAtomLine + "END\n");
    ASSERT_FALSE(pNmr.isnull());
    EXPECT_TRUE(pNmr->getExtData("CrystalInfo").isnull());
}

// The name-value table a QDF stream stores the crystal information as.
TEST(CrystalInfoIO, QdfTableRoundTrip)
{
    CrystalInfo src(57.123, 58.25, 68.375, 71.5, 82.25, 93.125, kP212121);
    qsys::ObjExtData::DataTab tab;
    src.writeQdfData(tab);
    EXPECT_STREQ(tab.get("CrystalInfo.sgid").c_str(), "19");

    CrystalInfo dst;
    dst.readQdfData(tab);
    EXPECT_NEAR(dst.a(), 57.123, 1e-6);
    EXPECT_NEAR(dst.b(), 58.25, 1e-6);
    EXPECT_NEAR(dst.c(), 68.375, 1e-6);
    EXPECT_NEAR(dst.alpha(), 71.5, 1e-6);
    EXPECT_NEAR(dst.beta(), 82.25, 1e-6);
    EXPECT_NEAR(dst.gamma(), 93.125, 1e-6);
    EXPECT_EQ(dst.getSG(), kP212121);
}
