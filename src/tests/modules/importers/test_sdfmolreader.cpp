#include <gtest/gtest.h>
#include <common.h>
#include "importers/SDFMolReader.hpp"
#include "molstr/MolCoord.hpp"
#include "molstr/MolAtom.hpp"
#include "molstr/MolBond.hpp"
#include "molstr/ResidIndex.hpp"
#include "molstr/ElemSym.hpp"
#include "importers/SDFMolWriter.hpp"
#include <qlib/StringStream.hpp>
#include <qsys/Object.hpp>
#include <qsys/ObjReader.hpp>

using importers::SDFMolReader;
using importers::SDFFormatException;
using importers::SDFMolWriter;
using molstr::MolCoord;
using molstr::MolCoordPtr;
using molstr::MolAtomPtr;
using molstr::MolBond;
using molstr::ResidIndex;
using molstr::ElemSym;
using qlib::LString;
using qlib::StrInStream;

// ---- SDF test data ----

// Water (H2O): 3 atoms (O, H, H), 2 single bonds
// CT line: natom(0-2) nbond(3-5) ... version(33-38)
// Atom line: x(0-9) y(10-19) z(20-29) space(30) elem(31-33)
// Bond line: atom1(0-2) atom2(3-5) bondtype(6-8)
static const char* const kWaterSDF =
    "water\n"
    "  testprog\n"
    "  comment\n"
    "  3  2  0  0  0  0  0  0  0  0999 V2000\n"
    "    0.0000    0.0000    0.0000 O  \n"
    "    0.9572    0.0000    0.0000 H  \n"
    "   -0.2399    0.9270    0.0000 H  \n"
    "  1  2  1  0  0  0\n"
    "  1  3  1  0  0  0\n"
    "M  END\n"
    "$$$$\n";

// One compound with a bond of each type code 1..4 along a carbon chain.
static const char* const kBondTypesSDF =
    "bondtypes\n"
    "  testprog\n"
    "  comment\n"
    "  5  4  0  0  0  0  0  0  0  0999 V2000\n"
    "    0.0000    0.0000    0.0000 C  \n"
    "    1.5000    0.0000    0.0000 C  \n"
    "    3.0000    0.0000    0.0000 C  \n"
    "    4.5000    0.0000    0.0000 C  \n"
    "    6.0000    0.0000    0.0000 C  \n"
    "  1  2  1  0  0  0\n"
    "  2  3  2  0  0  0\n"
    "  3  4  3  0  0  0\n"
    "  4  5  4  0  0  0\n"
    "M  END\n"
    "$$$$\n";

// SDF with formal charge: single N atom, charge +1 on atom 1
static const char* const kChargedSDF =
    "charged\n"
    "  testprog\n"
    "  comment\n"
    "  2  1  0  0  0  0  0  0  0  0999 V2000\n"
    "    0.0000    0.0000    0.0000 N  \n"
    "    1.4000    0.0000    0.0000 O  \n"
    "  1  2  1  0  0  0\n"
    "M  CHG  1   1   1\n"
    "M  END\n"
    "$$$$\n";

// Multi-compound SDF: two water molecules
static const char* const kMultiSDF =
    "water1\n"
    "  testprog\n"
    "  comment\n"
    "  3  2  0  0  0  0  0  0  0  0999 V2000\n"
    "    0.0000    0.0000    0.0000 O  \n"
    "    0.9572    0.0000    0.0000 H  \n"
    "   -0.2399    0.9270    0.0000 H  \n"
    "  1  2  1  0  0  0\n"
    "  1  3  1  0  0  0\n"
    "M  END\n"
    "$$$$\n"
    "water2\n"
    "  testprog\n"
    "  comment\n"
    "  3  2  0  0  0  0  0  0  0  0999 V2000\n"
    "    5.0000    0.0000    0.0000 O  \n"
    "    5.9572    0.0000    0.0000 H  \n"
    "    4.7601    0.9270    0.0000 H  \n"
    "  1  2  1  0  0  0\n"
    "  1  3  1  0  0  0\n"
    "M  END\n"
    "$$$$\n";

// SDF with unsupported version
static const char* const kBadVersionSDF =
    "bad_version\n"
    "  testprog\n"
    "  comment\n"
    "  2  1  0  0  0  0  0  0  0  0999 V3000\n"
    "    0.0000    0.0000    0.0000 C  \n"
    "    1.0000    0.0000    0.0000 C  \n"
    "  1  2  1  0  0  0\n"
    "M  END\n"
    "$$$$\n";

// Helper: load SDF string and return the resulting MolCoord
static MolCoordPtr loadSDF(SDFMolReader &reader, const char *sdfText)
{
    StrInStream ins(sdfText);
    return MolCoordPtr(reader.load(ins));
}

// Type of the bond between two atoms of residue A/1, or -1 without a bond.
static int bondType(const MolCoordPtr &mol, const char *name1, const char *name2)
{
    MolAtomPtr p1 = mol->getAtom("A", ResidIndex(1), name1);
    MolAtomPtr p2 = mol->getAtom("A", ResidIndex(1), name2);
    if (p1.isnull() || p2.isnull()) return -1;
    MolBond *pBond = p1->getBond(p2->getID());
    return (pBond == nullptr) ? -1 : pBond->getType();
}

// A V2000 block read with the reader's defaults: the compound becomes
// residue 1 of chain A named by the title line, the atoms are named by
// element plus a per-element counter, and the residue is marked
// "noautogen" so that only the bonds of the file exist.
TEST(SDFMolReaderTest, V2000BlockBecomesOneResidueWithItsAtomsAndBonds)
{
    SDFMolReader reader;
    auto mol = loadSDF(reader, kWaterSDF);
    ASSERT_FALSE(mol.isnull());
    EXPECT_EQ(mol->getAtomSize(), 3);
    EXPECT_EQ(mol->getBondSize(), 2);

    MolAtomPtr pO = mol->getAtom("A", ResidIndex(1), "O1");
    MolAtomPtr pH1 = mol->getAtom("A", ResidIndex(1), "H1");
    MolAtomPtr pH2 = mol->getAtom("A", ResidIndex(1), "H2");
    ASSERT_FALSE(pO.isnull());
    ASSERT_FALSE(pH1.isnull());
    ASSERT_FALSE(pH2.isnull());
    EXPECT_EQ(pO->getElement(), (molstr::ElemID)ElemSym::O);
    EXPECT_EQ(pH1->getElement(), (molstr::ElemID)ElemSym::H);
    EXPECT_EQ(pO->getResName(), LString("water"));

    EXPECT_NEAR(pO->getPos().x(), 0.0, 1e-4);
    EXPECT_NEAR(pH1->getPos().x(), 0.9572, 1e-4);
    EXPECT_NEAR(pH2->getPos().x(), -0.2399, 1e-4);
    EXPECT_NEAR(pH2->getPos().y(), 0.9270, 1e-4);
    EXPECT_NEAR(pH2->getPos().z(), 0.0, 1e-4);

    EXPECT_EQ(bondType(mol, "O1", "H1"), MolBond::SINGLE);
    EXPECT_EQ(bondType(mol, "O1", "H2"), MolBond::SINGLE);
    EXPECT_EQ(bondType(mol, "H1", "H2"), -1);

    auto pRes = mol->getResidue("A", ResidIndex(1));
    ASSERT_FALSE(pRes.isnull());
    LString val;
    EXPECT_TRUE(pRes->getPropStr("noautogen", val));
    EXPECT_EQ(val, LString("true"));
}

TEST(SDFMolReaderTest, BondTypeCodeMapsToBondOrder)
{
    SDFMolReader reader;
    auto mol = loadSDF(reader, kBondTypesSDF);
    ASSERT_FALSE(mol.isnull());
    ASSERT_EQ(mol->getBondSize(), 4);
    EXPECT_EQ(bondType(mol, "C1", "C2"), MolBond::SINGLE);
    EXPECT_EQ(bondType(mol, "C2", "C3"), MolBond::DOUBLE);
    EXPECT_EQ(bondType(mol, "C3", "C4"), MolBond::TRIPLE);
    EXPECT_EQ(bondType(mol, "C4", "C5"), MolBond::DELOC);
}

// "M  CHG" gives the listed atoms a formal_charge property; the others
// have none.
TEST(SDFMolReaderTest, ChargeLineSetsFormalChargeOfTheListedAtomsOnly)
{
    SDFMolReader reader;
    auto mol = loadSDF(reader, kChargedSDF);
    ASSERT_FALSE(mol.isnull());
    MolAtomPtr pN = mol->getAtom("A", ResidIndex(1), "N1");
    MolAtomPtr pO = mol->getAtom("A", ResidIndex(1), "O1");
    ASSERT_FALSE(pN.isnull());
    ASSERT_FALSE(pO.isnull());
    ASSERT_TRUE(pN->hasAtomProp("formal_charge"));
    EXPECT_DOUBLE_EQ(pN->getAtomPropReal("formal_charge"), 1.0);
    EXPECT_FALSE(pO->hasAtomProp("formal_charge"));
}

// Each compound of an SD file becomes the next residue of the one chain.
TEST(SDFMolReaderTest, CompoundsBecomeConsecutiveResidues)
{
    SDFMolReader reader;
    auto mol = loadSDF(reader, kMultiSDF);
    ASSERT_FALSE(mol.isnull());
    EXPECT_EQ(mol->getAtomSize(), 6);
    EXPECT_EQ(mol->getBondSize(), 4);
    EXPECT_EQ(mol->getChainSize(), 1);

    MolAtomPtr pO1 = mol->getAtom("A", ResidIndex(1), "O1");
    MolAtomPtr pO2 = mol->getAtom("A", ResidIndex(2), "O1");
    ASSERT_FALSE(pO1.isnull());
    ASSERT_FALSE(pO2.isnull());
    EXPECT_EQ(pO1->getResName(), LString("water1"));
    EXPECT_EQ(pO2->getResName(), LString("water2"));
    EXPECT_NEAR(pO2->getPos().x(), 5.0, 1e-4);
}

// With load_as_chain each compound becomes a chain of its own instead of
// a residue: the first keeps the plain chain name. (The first compound
// used to be passed on as model 0, which is refused.)
TEST(SDFMolReaderTest, LoadAsChainPutsEachCompoundInItsOwnChain)
{
    SDFMolReader reader;
    reader.m_bLoadAsChain = true;
    auto mol = loadSDF(reader, kMultiSDF);
    ASSERT_FALSE(mol.isnull());
    EXPECT_EQ(mol->getAtomSize(), 6);
    EXPECT_EQ(mol->getChainSize(), 2);
    EXPECT_FALSE(mol->getChain("A").isnull());
    EXPECT_FALSE(mol->getChain("02_A").isnull());
}

// load_cmpd reads the one compound with that 0-based index; it keeps the
// residue index it has in the whole file.
TEST(SDFMolReaderTest, LoadCmpdReadsOnlyTheCompoundWithThatIndex)
{
    const struct
    {
        int cmpd;
        int resid;
        const char *resname;
        double x;
    } cases[] = {{0, 1, "water1", 0.0}, {1, 2, "water2", 5.0}};
    for (const auto &c : cases) {
        SCOPED_TRACE(c.cmpd);
        SDFMolReader reader;
        reader.m_iLoadCmpd = c.cmpd;
        auto mol = loadSDF(reader, kMultiSDF);
        ASSERT_FALSE(mol.isnull());
        EXPECT_EQ(mol->getAtomSize(), 3);
        EXPECT_EQ(mol->getBondSize(), 2);
        MolAtomPtr pO = mol->getAtom("A", ResidIndex(c.resid), "O1");
        ASSERT_FALSE(pO.isnull());
        EXPECT_EQ(pO->getResName(), LString(c.resname));
        EXPECT_NEAR(pO->getPos().x(), c.x, 1e-4);
    }
}

// The chain name and the residue index of the first compound are reader
// options.
TEST(SDFMolReaderTest, ChainNameAndFirstResidueIndexAreOptions)
{
    SDFMolReader reader;
    reader.m_chainName = "B";
    reader.m_nResInd = 5;
    auto mol = loadSDF(reader, kMultiSDF);
    ASSERT_FALSE(mol.isnull());
    EXPECT_FALSE(mol->getAtom("B", ResidIndex(5), "O1").isnull());
    EXPECT_FALSE(mol->getAtom("B", ResidIndex(6), "O1").isnull());
    EXPECT_TRUE(mol->getChain("A").isnull());
}

TEST(SDFMolReaderTest, UnsupportedVersionThrows)
{
    SDFMolReader reader;
    StrInStream ins(kBadVersionSDF);
    EXPECT_THROW(reader.load(ins), SDFFormatException);
}

// ---- write -> read ----

namespace {

int addAtom(const MolCoordPtr &pMol, int resi, const char *name, const char *elem,
            const qlib::Vector4D &pos, double charge = 0.0)
{
    MolAtomPtr pAtom(MB_NEW molstr::MolAtom());
    pAtom->setChainName("A");
    pAtom->setResName("LIG");
    pAtom->setResIndex(ResidIndex(resi));
    pAtom->setName(name);
    pAtom->setElementName(elem);
    pAtom->setPos(pos);
    if (charge != 0.0) pAtom->setAtomPropReal("formal_charge", charge);
    return pMol->appendAtom(pAtom);
}

void addBond(const MolCoordPtr &pMol, int aid1, int aid2, int type)
{
    MolBond *pBond = pMol->makeBond(aid1, aid2, true);
    ASSERT_NE(pBond, nullptr);
    pBond->setType(type);
}

}  // namespace

// What SDFMolWriter writes, SDFMolReader reads back: one block per residue
// (also a lone ion), with the elements, positions to 4 decimals, bond
// orders, formal charges and residue names (the title line). Atom names are
// not part of the round trip: the reader names atoms by element.
TEST(SDFMolReaderTest, ReadsBackWhatTheWriterWrote)
{
    MolCoordPtr pSrc(MB_NEW MolCoord());
    // residue 1: O=C-N(+1)
    const int o1 = addAtom(pSrc, 1, "OX", "O", qlib::Vector4D(1.2345, -2.5, 3.0));
    const int c1 = addAtom(pSrc, 1, "CX", "C", qlib::Vector4D(2.5, -2.5, 3.0));
    const int n1 = addAtom(pSrc, 1, "NX", "N", qlib::Vector4D(3.9, -2.5, 3.25), 1.0);
    addBond(pSrc, o1, c1, MolBond::DOUBLE);
    addBond(pSrc, c1, n1, MolBond::SINGLE);
    // residue 2: C#C..C(-1), the second bond delocalized
    const int c2 = addAtom(pSrc, 2, "CA", "C", qlib::Vector4D(10.0, 0.0, 0.0));
    const int c3 = addAtom(pSrc, 2, "CB", "C", qlib::Vector4D(11.2, 0.0, 0.0));
    const int c4 = addAtom(pSrc, 2, "CC", "C", qlib::Vector4D(12.6, 0.0, 0.0), -1.0);
    addBond(pSrc, c2, c3, MolBond::TRIPLE);
    addBond(pSrc, c3, c4, MolBond::DELOC);
    // residue 3: a sodium ion
    addAtom(pSrc, 3, "NA", "Na", qlib::Vector4D(20.0, 1.0, -1.0), 1.0);

    SDFMolWriter writer;
    writer.attach(qsys::ObjectPtr(pSrc));
    qlib::StrOutStream outs;
    ASSERT_TRUE(writer.write(outs));
    writer.detach();

    SDFMolReader reader;
    const LString text = outs.getString();
    StrInStream ins(text);
    MolCoordPtr mol(reader.load(ins));
    ASSERT_FALSE(mol.isnull());
    EXPECT_EQ(mol->getAtomSize(), 7);
    EXPECT_EQ(mol->getBondSize(), 4);

    auto atom = [&mol](int resi, const char *name) {
        return mol->getAtom("A", ResidIndex(resi), name);
    };
    auto order = [&atom](int resi, const char *name1, const char *name2) {
        MolAtomPtr p1 = atom(resi, name1);
        MolAtomPtr p2 = atom(resi, name2);
        if (p1.isnull() || p2.isnull()) return -1;
        MolBond *pBond = p1->getBond(p2->getID());
        return (pBond == nullptr) ? -1 : pBond->getType();
    };

    MolAtomPtr pO = atom(1, "O1");
    MolAtomPtr pN = atom(1, "N1");
    ASSERT_FALSE(pO.isnull());
    ASSERT_FALSE(pN.isnull());
    EXPECT_STREQ(pO->getResName().c_str(), "LIG");
    EXPECT_NEAR(pO->getPos().x(), 1.2345, 1e-4);
    EXPECT_NEAR(pO->getPos().y(), -2.5, 1e-4);
    EXPECT_NEAR(pN->getPos().z(), 3.25, 1e-4);
    EXPECT_EQ(order(1, "O1", "C1"), MolBond::DOUBLE);
    EXPECT_EQ(order(1, "C1", "N1"), MolBond::SINGLE);
    ASSERT_TRUE(pN->hasAtomProp("formal_charge"));
    EXPECT_DOUBLE_EQ(pN->getAtomPropReal("formal_charge"), 1.0);
    EXPECT_FALSE(pO->hasAtomProp("formal_charge"));

    EXPECT_EQ(order(2, "C1", "C2"), MolBond::TRIPLE);
    EXPECT_EQ(order(2, "C2", "C3"), MolBond::DELOC);
    MolAtomPtr pC3 = atom(2, "C3");
    ASSERT_FALSE(pC3.isnull());
    EXPECT_NEAR(pC3->getPos().x(), 12.6, 1e-4);
    ASSERT_TRUE(pC3->hasAtomProp("formal_charge"));
    EXPECT_DOUBLE_EQ(pC3->getAtomPropReal("formal_charge"), -1.0);

    MolAtomPtr pNa = atom(3, "Na1");
    ASSERT_FALSE(pNa.isnull());
    EXPECT_EQ(pNa->getElement(), (molstr::ElemID)ElemSym::Na);
    EXPECT_NEAR(pNa->getPos().z(), -1.0, 1e-4);
    ASSERT_TRUE(pNa->hasAtomProp("formal_charge"));
    EXPECT_DOUBLE_EQ(pNa->getAtomPropReal("formal_charge"), 1.0);
}

// An atom whose symbol is no element (an R group, a "*" attachment point)
// is read as an atom of unknown element, and several of them get names
// that differ. (Their counter used to be written one past the end of the
// per-element table.)
TEST(SDFMolReaderTest, UnknownElementSymbolsAreReadAsDistinctAtoms)
{
    static const char *const sdf =
        "rgroup\n"
        "  testprog\n"
        "  comment\n"
        "  3  2  0  0  0  0  0  0  0  0999 V2000\n"
        "    0.0000    0.0000    0.0000 C   0  0\n"
        "    1.5000    0.0000    0.0000 R   0  0\n"
        "   -1.5000    0.0000    0.0000 *   0  0\n"
        "  1  2  1  0  0  0\n"
        "  1  3  1  0  0  0\n"
        "M  END\n"
        "$$$$\n";

    SDFMolReader reader;
    auto mol = loadSDF(reader, sdf);
    ASSERT_FALSE(mol.isnull());
    ASSERT_EQ(mol->getAtomSize(), 3);
    EXPECT_EQ(mol->getBondSize(), 2);

    std::vector<std::string> unknownNames;
    for (auto it = mol->beginAtom(); it != mol->endAtom(); ++it)
        if (it->second->getElement() == molstr::ElemSym::XX)
            unknownNames.push_back(it->second->getName().c_str());
    ASSERT_EQ(unknownNames.size(), 2u);
    EXPECT_NE(unknownNames[0], unknownNames[1]);
}
