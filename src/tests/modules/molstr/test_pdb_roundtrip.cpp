// -*-Mode: C++;-*-
//
// PDB write -> read round trips: what PDBFileWriter puts on a line is what
// PDBFileReader takes from the same columns. Each test reads a hand-written
// file, writes the molecule, reads the written text again, and checks the
// second molecule against the values of the first file.
//

#include <gtest/gtest.h>
#include <common.h>
#include <qlib/StringStream.hpp>
#include <qsys/Object.hpp>
#include <cstdio>
#include <string>
#include "molstr/ElemSym.hpp"
#include "molstr/MolAtom.hpp"
#include "molstr/MolBond.hpp"
#include "molstr/MolCoord.hpp"
#include "molstr/MolResidue.hpp"
#include "molstr/PDBFileReader.hpp"
#include "molstr/PDBFileWriter.hpp"

using molstr::ElemSym;
using molstr::MolAtomPtr;
using molstr::MolBond;
using molstr::MolCoord;
using molstr::MolCoordPtr;
using molstr::MolResiduePtr;
using molstr::PDBFileReader;
using molstr::ResidIndex;
using qlib::LString;

namespace {

/// One ATOM / HETATM line. `name` is the 4-column atom name field as it
/// stands in the file, `elem` the right-justified element field.
std::string atomLine(const char *rec, int serial, const char *name, char alt,
                     const char *resn, char chain, int resi, char icode, double x,
                     double y, double z, double occ, double bfac, const char *elem)
{
    char buf[128];
    std::snprintf(buf, sizeof(buf),
                  "%-6s%5d %-4s%c%-3s %c%4d%c   %8.3f%8.3f%8.3f%6.2f%6.2f          %2s\n",
                  rec, serial, name, alt, resn, chain, resi, icode, x, y, z, occ, bfac,
                  elem);
    return buf;
}

std::string caLine(int serial, const char *resn, char chain, int resi, double x)
{
    return atomLine("ATOM", serial, " CA ", ' ', resn, chain, resi, ' ', x, 0.0, 0.0, 1.0,
                    20.0, " C");
}

// Coordinates are kept in single precision; the file has 3 decimals.
const double kPosTol = 1e-4;

MolCoordPtr readPdb(const std::string &text)
{
    PDBFileReader reader;
    reader.m_bBuild2ndry = false;
    qlib::StrInStream ins(text.data(), static_cast<int>(text.size()));
    return MolCoordPtr(reader.load(ins));
}

std::string writePdb(MolCoordPtr pMol)
{
    molstr::PDBFileWriter writer;
    writer.attach(pMol);
    qlib::StrOutStream os;
    EXPECT_TRUE(writer.write(os));
    writer.detach();
    return std::string(os.getString().c_str());
}

/// The persistent bond between two atoms, or null.
MolBond *persistentBond(MolCoordPtr pMol, MolAtomPtr pA, MolAtomPtr pB)
{
    if (pA.isnull() || pB.isnull()) return nullptr;
    const int a = pA->getID();
    const int b = pB->getID();
    for (MolCoord::BondIter it = pMol->beginBond(); it != pMol->endBond(); ++it) {
        MolBond *pBond = it->second;
        if (!pBond->isPersist()) continue;
        if ((pBond->getAtom1() == a && pBond->getAtom2() == b) ||
            (pBond->getAtom1() == b && pBond->getAtom2() == a))
            return pBond;
    }
    return nullptr;
}

LString sec2(MolCoordPtr pMol, int resi)
{
    LString val;
    MolResiduePtr pRes = pMol->getResidue("A", ResidIndex(resi));
    if (!pRes.isnull()) pRes->getPropStr("secondary2", val);
    return val;
}

}  // namespace

// Atom identity and the per-atom values survive: the name column (a
// C-alpha and a calcium are both "CA", told apart by where the name sits
// in its 4 columns), a 4-character name, the alternate location, the
// insertion code, occupancy, B factor and the anisotropic U.
TEST(PDBRoundTrip, AtomRecordsKeepIdentityAndValues)
{
    const std::string text =
        atomLine("ATOM", 1, " N  ", ' ', "ALA", 'A', 1, ' ', 1.0, 2.0, 3.0, 1.0, 10.5, " N") +
        "ANISOU    1  N   ALA A   1     1250   2500   3750   -500    625   -875       N\n" +
        atomLine("ATOM", 2, " CA ", 'A', "ALA", 'A', 1, ' ', 2.0, 2.5, 3.0, 0.6, 12.25, " C") +
        atomLine("ATOM", 3, " CA ", 'B', "ALA", 'A', 1, ' ', 2.1, 2.6, 3.1, 0.4, 13.75, " C") +
        atomLine("ATOM", 4, " CA ", ' ', "ALA", 'A', 1, 'A', 5.0, 2.5, 3.0, 1.0, 20.0, " C") +
        atomLine("ATOM", 5, "HD21", ' ', "ASN", 'A', 2, ' ', 8.0, -1.125, 3.0, 1.0, 30.0, " H") +
        atomLine("HETATM", 6, "CA  ", ' ', " CA", 'B', 101, ' ', -12.345, 0.0, 99.999, 1.0,
                 40.0, "CA") +
        "END\n";

    MolCoordPtr pFirst = readPdb(text);
    ASSERT_FALSE(pFirst.isnull());
    ASSERT_EQ(pFirst->getAtomSize(), 6);

    const std::string written = writePdb(pFirst);
    // the name column tells the two "CA" apart
    EXPECT_NE(written.find("  CA AALA A   1 "), std::string::npos) << written;
    EXPECT_NE(written.find(" CA    CA B 101 "), std::string::npos) << written;

    MolCoordPtr pMol = readPdb(written);
    ASSERT_FALSE(pMol.isnull());
    ASSERT_EQ(pMol->getAtomSize(), 6);

    MolAtomPtr pN = pMol->getAtom("A", ResidIndex(1), "N");
    ASSERT_FALSE(pN.isnull());
    EXPECT_NEAR(pN->getPos().x(), 1.0, kPosTol);
    EXPECT_NEAR(pN->getPos().y(), 2.0, kPosTol);
    EXPECT_NEAR(pN->getPos().z(), 3.0, kPosTol);
    EXPECT_NEAR(pN->getBfac(), 10.5, 1e-6);
    ASSERT_TRUE(pN->hasAnIsoU());
    EXPECT_NEAR(pN->getU(0, 0), 0.1250, 1e-9);
    EXPECT_NEAR(pN->getU(1, 1), 0.2500, 1e-9);
    EXPECT_NEAR(pN->getU(2, 2), 0.3750, 1e-9);
    EXPECT_NEAR(pN->getU(0, 1), -0.0500, 1e-9);
    EXPECT_NEAR(pN->getU(0, 2), 0.0625, 1e-9);
    EXPECT_NEAR(pN->getU(1, 2), -0.0875, 1e-9);

    MolAtomPtr pCaA = pMol->getAtom("A", ResidIndex(1), "CA", 'A');
    MolAtomPtr pCaB = pMol->getAtom("A", ResidIndex(1), "CA", 'B');
    ASSERT_FALSE(pCaA.isnull());
    ASSERT_FALSE(pCaB.isnull());
    EXPECT_EQ(pCaA->getElement(), ElemSym::C);
    EXPECT_NEAR(pCaA->getOcc(), 0.6, 1e-6);
    EXPECT_NEAR(pCaA->getBfac(), 12.25, 1e-6);
    EXPECT_NEAR(pCaB->getOcc(), 0.4, 1e-6);
    EXPECT_NEAR(pCaB->getPos().x(), 2.1, kPosTol);
    EXPECT_FALSE(pCaA->hasAnIsoU());

    // residue 1A is not residue 1
    MolAtomPtr pIns = pMol->getAtom("A", ResidIndex(1, 'A'), "CA");
    ASSERT_FALSE(pIns.isnull());
    EXPECT_NEAR(pIns->getPos().x(), 5.0, kPosTol);

    MolAtomPtr pHd = pMol->getAtom("A", ResidIndex(2), "HD21");
    ASSERT_FALSE(pHd.isnull());
    EXPECT_EQ(pHd->getResName(), LString("ASN"));
    EXPECT_NEAR(pHd->getPos().y(), -1.125, kPosTol);

    MolAtomPtr pCal = pMol->getAtom("B", ResidIndex(101), "CA");
    ASSERT_FALSE(pCal.isnull());
    EXPECT_EQ(pCal->getElement(), ElemSym::Ca);
    EXPECT_NEAR(pCal->getPos().x(), -12.345, kPosTol);
    EXPECT_NEAR(pCal->getPos().z(), 99.999, kPosTol);
}

// SSBOND and LINK become persistent bonds, are written back as the same
// two records, and are bonds again after the second read. The atoms are
// far apart, so no distance rule makes these bonds.
TEST(PDBRoundTrip, SsbondAndLinkBecomePersistentBondsAndAreWrittenBack)
{
    const std::string text =
        std::string("SSBOND   1 CYS A    3    CYS A   10A\n") +
        "LINK         NE2 HIS A   5                ZN    ZN B 201     1555   1555  2.10\n" +
        atomLine("ATOM", 1, " SG ", ' ', "CYS", 'A', 3, ' ', 0.0, 0.0, 0.0, 1.0, 20.0, " S") +
        atomLine("ATOM", 2, " NE2", ' ', "HIS", 'A', 5, ' ', 20.0, 0.0, 0.0, 1.0, 20.0, " N") +
        atomLine("ATOM", 3, " SG ", ' ', "CYS", 'A', 10, 'A', 40.0, 0.0, 0.0, 1.0, 20.0, " S") +
        atomLine("HETATM", 4, "ZN  ", ' ', " ZN", 'B', 201, ' ', 60.0, 0.0, 0.0, 1.0, 20.0,
                 "ZN") +
        "END\n";

    auto expectBonds = [](MolCoordPtr pMol) {
        ASSERT_FALSE(pMol.isnull());
        EXPECT_NE(persistentBond(pMol, pMol->getAtom("A", ResidIndex(3), "SG"),
                                 pMol->getAtom("A", ResidIndex(10, 'A'), "SG")),
                  nullptr);
        EXPECT_NE(persistentBond(pMol, pMol->getAtom("A", ResidIndex(5), "NE2"),
                                 pMol->getAtom("B", ResidIndex(201), "ZN")),
                  nullptr);
    };

    MolCoordPtr pFirst = readPdb(text);
    expectBonds(pFirst);

    const std::string written = writePdb(pFirst);
    EXPECT_NE(written.find("SSBOND"), std::string::npos) << written;
    EXPECT_NE(written.find("LINK"), std::string::npos) << written;

    expectBonds(readPdb(written));
}

// HELIX and SHEET records set the secondary structure of the residues in
// their range (start and end marked), with the helix class kept, and the
// writer puts out records that read back to the same assignment.
TEST(PDBRoundTrip, HelixAndSheetRecordsKeepTheirRangesAndHelixClass)
{
    std::string text = std::string("HELIX    1   1 ALA A    2  ALA A    4  1\n") +
                       "HELIX    2   2 ALA A    6  ALA A    7  5\n" +
                       "SHEET    1   1 1 ALA A   9  ALA A  11  0\n";
    for (int i = 1; i <= 12; ++i) text += caLine(i, "ALA", 'A', i, 3.8 * i);
    text += "END\n";

    auto expectSecondary = [](MolCoordPtr pMol) {
        ASSERT_FALSE(pMol.isnull());
        EXPECT_EQ(sec2(pMol, 1), LString());
        EXPECT_EQ(sec2(pMol, 2), LString("Hs"));
        EXPECT_EQ(sec2(pMol, 3), LString("H"));
        EXPECT_EQ(sec2(pMol, 4), LString("He"));
        EXPECT_EQ(sec2(pMol, 5), LString());
        // class 5 is a 3-10 helix
        EXPECT_EQ(sec2(pMol, 6), LString("Gs"));
        EXPECT_EQ(sec2(pMol, 7), LString("Ge"));
        EXPECT_EQ(sec2(pMol, 9), LString("Es"));
        EXPECT_EQ(sec2(pMol, 10), LString("E"));
        EXPECT_EQ(sec2(pMol, 11), LString("Ee"));
        EXPECT_EQ(sec2(pMol, 12), LString());

        LString kind;
        pMol->getResidue("A", ResidIndex(3))->getPropStr("secondary", kind);
        EXPECT_EQ(kind, LString("helix"));
        pMol->getResidue("A", ResidIndex(10))->getPropStr("secondary", kind);
        EXPECT_EQ(kind, LString("sheet"));
    };

    MolCoordPtr pFirst = readPdb(text);
    expectSecondary(pFirst);
    expectSecondary(readPdb(writePdb(pFirst)));
}

// A LINK record cut after the second residue number (no trailing blanks,
// as an editor that strips them leaves it) still makes its bond.
TEST(PDBRoundTrip, LinkRecordWithoutTrailingColumnsMakesItsBond)
{
    const std::string text =
        std::string("LINK         NE2 HIS A   5                ZN    ZN B 201\n") +
        atomLine("ATOM", 1, " NE2", ' ', "HIS", 'A', 5, ' ', 20.0, 0.0, 0.0, 1.0, 20.0, " N") +
        atomLine("HETATM", 2, "ZN  ", ' ', " ZN", 'B', 201, ' ', 60.0, 0.0, 0.0, 1.0, 20.0,
                 "ZN") +
        "END\n";

    MolCoordPtr pMol = readPdb(text);
    ASSERT_FALSE(pMol.isnull());
    EXPECT_NE(persistentBond(pMol, pMol->getAtom("A", ResidIndex(5), "NE2"),
                             pMol->getAtom("B", ResidIndex(201), "ZN")),
              nullptr);
}
