// -*-Mode: C++;-*-
//
// Tests for the crystallographic / cryo-EM map kind detection from
// CCP4/MRC header evidence (pure function, no I/O).
//

#include <gtest/gtest.h>
#include <common.h>
#include <cmath>
#include <limits>
#include "xtal/MapKindDetect.hpp"

using xtal::MrcHeaderInfo;
using xtal::detectMapKind;
using xtal::mrcOriginIsValid;

namespace {

/// A typical CCP4 crystallographic map header: P212121, a cropped block
/// with non-zero starts inside a 48x60x72 cell grid.
MrcHeaderInfo xtalHeader()
{
    MrcHeaderInfo h;
    h.nc = 30; h.nr = 40; h.ns = 50;
    h.ncstart = -5; h.nrstart = 3; h.nsstart = 10;
    h.nx = 48; h.ny = 60; h.nz = 72;
    h.alpha = h.beta = h.gamma = 90.0;
    h.ispg = 19;
    h.nversion = 0;
    return h;
}

/// A typical MRC2014 cryo-EM volume: P1, cubic, block == cell, zero
/// starts, no ORIGIN, no labels.
MrcHeaderInfo emVolumeHeader()
{
    MrcHeaderInfo h;
    h.nc = h.nr = h.ns = 256;
    h.ncstart = h.nrstart = h.nsstart = 0;
    h.nx = h.ny = h.nz = 256;
    h.alpha = h.beta = h.gamma = 90.0;
    h.ispg = 1;
    h.nversion = 20140;
    h.exttyp = "MRCO";
    return h;
}

}  // namespace

// Strong evidence decides alone, starting from a header that is otherwise
// crystallographic: ISPG 0 (image) or >= 401 (volume stack), a non-zero
// MRC2014 ORIGIN, or a label written by EM software / EMDB (matched without
// regard to case). A label of crystallographic software is no evidence.
TEST(MapKindDetect, StrongEvidenceMakesACrystalHeaderEM)
{
    struct Row {
        const char *what;
        void (*change)(MrcHeaderInfo &);
        int expect;
    };
    const Row rows[] = {
        {"unchanged", [](MrcHeaderInfo &) {}, xtal::MAPKIND_XTAL},
        {"ispg 0", [](MrcHeaderInfo &h) { h.ispg = 0; }, xtal::MAPKIND_EM},
        {"ispg 400", [](MrcHeaderInfo &h) { h.ispg = 400; }, xtal::MAPKIND_XTAL},
        {"ispg 401", [](MrcHeaderInfo &h) { h.ispg = 401; }, xtal::MAPKIND_EM},
        {"origin",
         [](MrcHeaderInfo &h) {
             h.hasOrigin = true;
             h.origin[0] = 12.5;
         },
         xtal::MAPKIND_EM},
        {"EMDB label",
         [](MrcHeaderInfo &h) { h.labels.push_back("::::EMDataBank.org::::EMD-1234::::"); },
         xtal::MAPKIND_EM},
        {"RELION label", [](MrcHeaderInfo &h) { h.labels.push_back("Created by RELION 4.0"); },
         xtal::MAPKIND_EM},
        {"CCP4 label",
         [](MrcHeaderInfo &h) { h.labels.push_back("Created by CCP4 fft version 7.1"); },
         xtal::MAPKIND_XTAL},
    };
    for (const Row &r : rows) {
        MrcHeaderInfo h = xtalHeader();
        r.change(h);
        EXPECT_EQ(detectMapKind(h), r.expect) << r.what;
    }
}

// The moderate rule: an MRC2014 P1 volume is EM only with every part of
// the volume signature. The default is conservative, so without the
// MRC2014 version word, with a non-zero start, with a block that is not
// the whole cell or with a non-orthogonal cell it stays crystallographic.
TEST(MapKindDetect, Mrc2014P1VolumeNeedsTheWholeSignature)
{
    struct Row {
        const char *what;
        void (*change)(MrcHeaderInfo &);
        int expect;
    };
    const Row rows[] = {
        {"whole signature", [](MrcHeaderInfo &) {}, xtal::MAPKIND_EM},
        {"no version", [](MrcHeaderInfo &h) { h.nversion = 0; }, xtal::MAPKIND_XTAL},
        {"start", [](MrcHeaderInfo &h) { h.ncstart = 4; }, xtal::MAPKIND_XTAL},
        {"block != cell", [](MrcHeaderInfo &h) { h.nc = 200; }, xtal::MAPKIND_XTAL},
        {"gamma 120", [](MrcHeaderInfo &h) { h.gamma = 120.0; }, xtal::MAPKIND_XTAL},
    };
    for (const Row &r : rows) {
        MrcHeaderInfo h = emVolumeHeader();
        r.change(h);
        EXPECT_EQ(detectMapKind(h), r.expect) << r.what;
    }
}

// An ORIGIN is used only when it is non-zero, finite and within a sane
// bound (uninitialized header words decode to huge or non-finite floats).
TEST(MapKindDetect, OriginValidity)
{
    const float zero[3] = {0.0f, 0.0f, 0.0f};
    EXPECT_FALSE(mrcOriginIsValid(zero));

    const float ok[3] = {-12.5f, 0.0f, 300.0f};
    EXPECT_TRUE(mrcOriginIsValid(ok));

    const float huge[3] = {1.0e12f, 0.0f, 0.0f};
    EXPECT_FALSE(mrcOriginIsValid(huge));

    const float nan[3] = {std::numeric_limits<float>::quiet_NaN(), 0.0f, 0.0f};
    EXPECT_FALSE(mrcOriginIsValid(nan));
}
