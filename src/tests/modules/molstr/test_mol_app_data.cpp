// -*-Mode: C++;-*-
//
// What the app reads from a molecule in one call: the chain / residue / atom
// lists of the structure tree (JSON), and the per-atom arrays (raw bytes it
// views as float32 or int32).
//

#include <gtest/gtest.h>
#include <common.h>
#include <qlib/LByteArray.hpp>
#include <cstring>
#include <vector>
#include "molstr/MolAtom.hpp"
#include "molstr/MolChain.hpp"
#include "molstr/MolCoord.hpp"
#include "molstr/MolResidue.hpp"
#include "molstr/SelCommand.hpp"

using molstr::MolAtom;
using molstr::MolAtomPtr;
using molstr::MolCoord;
using molstr::MolCoordPtr;
using molstr::ResidIndex;
using molstr::SelCommand;
using molstr::SelectionPtr;
using qlib::LString;

namespace {

int addAtom(MolCoordPtr pMol, const char *chain, const char *resn, ResidIndex resi,
            const char *name, const char *elem, double bfac)
{
    MolAtomPtr pAtom(MB_NEW MolAtom());
    pAtom->setChainName(chain);
    pAtom->setResName(resn);
    pAtom->setResIndex(resi);
    pAtom->setName(name);
    pAtom->setElementName(elem);
    pAtom->setPos(qlib::Vector4D(1.5 * pMol->getAtomSize(), 0.0, 0.0));
    pAtom->setBfac(bfac);
    pAtom->setOcc(bfac / 100.0);
    return pMol->appendAtom(pAtom);
}

SelectionPtr sel(const char *str)
{
    return SelectionPtr(MB_NEW SelCommand(LString(str)));
}

template <typename T>
std::vector<T> bytesAs(const qlib::LByteArrayPtr &pArr)
{
    std::vector<T> v(pArr->getSize() / sizeof(T));
    std::memcpy(v.data(), pArr->data(), v.size() * sizeof(T));
    return v;
}

}  // namespace

TEST(MolAppData, StructureListsAsJSON)
{
    MolCoordPtr pMol(MB_NEW MolCoord());
    const int aidN = addAtom(pMol, "A", "ALA", ResidIndex(10), "N", "N", 0.0);
    const int aidCa = addAtom(pMol, "A", "ALA", ResidIndex(10), "CA", "C", 0.0);
    // out of sequence, and with an insertion code
    addAtom(pMol, "A", "GLY", ResidIndex(10, 'A'), "CA", "C", 0.0);
    addAtom(pMol, "A", "XYZ", ResidIndex(9), "C1", "C", 0.0);
    addAtom(pMol, "B", "ALA", ResidIndex(1), "CA", "C", 0.0);
    pMol->applyTopology();
    pMol->setSelection(sel("resn GLY"));

    EXPECT_STREQ(pMol->getChainsJSON().c_str(), "[\"A\",\"B\"]");
    // in residue order; the one-letter code is the dictionary's
    EXPECT_STREQ(pMol->getChain("A")->getResidsJSON().c_str(),
                 "[{\"name\":\"XYZ\",\"single\":\"\",\"sel\":false,\"index\":\"9\"},"
                 "{\"name\":\"ALA\",\"single\":\"A\",\"sel\":false,\"index\":\"10\"},"
                 "{\"name\":\"GLY\",\"single\":\"G\",\"sel\":true,\"index\":\"10A\"}]");
    // in the order of the atom names
    const LString atoms = LString::format(
        "[{\"name\":\"CA\",\"id\":%d,\"elem\":\"C\"},{\"name\":\"N\",\"id\":%d,\"elem\":\"N\"}]",
        aidCa, aidN);
    EXPECT_STREQ(pMol->getResidue("A", ResidIndex(10))->getAtomsJSON().c_str(),
                 atoms.c_str());
}

TEST(MolAppData, PerAtomArraysAreFloat32ValuesAndInt32Ids)
{
    MolCoordPtr pMol(MB_NEW MolCoord());
    addAtom(pMol, "A", "ALA", ResidIndex(1), "N", "N", 12.5);
    const int aid2 = addAtom(pMol, "A", "ALA", ResidIndex(2), "N", "N", 25.0);
    const int aid3 = addAtom(pMol, "A", "ALA", ResidIndex(3), "N", "N", 50.0);

    EXPECT_EQ(bytesAs<qfloat32>(pMol->getPropArray("bfac")),
              (std::vector<qfloat32>{12.5f, 25.0f, 50.0f}));
    EXPECT_EQ(bytesAs<qfloat32>(pMol->getPropArray("occ")),
              (std::vector<qfloat32>{0.125f, 0.25f, 0.5f}));
    EXPECT_EQ(bytesAs<qint32>(pMol->getSelArray(sel("resi 2:3"))),
              (std::vector<qint32>{aid2, aid3}));
}
