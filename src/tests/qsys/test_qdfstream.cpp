#include <gtest/gtest.h>
#include <common.h>
#include "qsys/QdfStream.hpp"
#include <qlib/StringStream.hpp>

using namespace qsys;
using qlib::LString;

// The byte size of each column type is part of the QDF file format: a
// reader steps over a record by these numbers. A string column counts as
// the 4 byte length field of its fixed-length form.

TEST(QdfDataTypeTest, ColumnTypeSizesAreTheOnesOfTheFileFormat)
{
    const struct {
        int type;
        int nbytes;
    } table[] = {
        {QdfDataType::QDF_TYPE_FLOAT32, 4}, {QdfDataType::QDF_TYPE_FLOAT64, 8},
        {QdfDataType::QDF_TYPE_INT64, 8},   {QdfDataType::QDF_TYPE_UINT64, 8},
        {QdfDataType::QDF_TYPE_INT32, 4},   {QdfDataType::QDF_TYPE_UINT32, 4},
        {QdfDataType::QDF_TYPE_INT16, 2},   {QdfDataType::QDF_TYPE_UINT16, 2},
        {QdfDataType::QDF_TYPE_INT8, 1},    {QdfDataType::QDF_TYPE_UINT8, 1},
        {QdfDataType::QDF_TYPE_VEC3, 12},   {QdfDataType::QDF_TYPE_VEC4, 16},
        {QdfDataType::QDF_TYPE_RGB, 3},     {QdfDataType::QDF_TYPE_RGBA, 4},
        {QdfDataType::QDF_TYPE_UTF8STR, 4},
    };
    for (const auto &row : table)
        EXPECT_EQ(QdfDataType::getSize(row.type, true), row.nbytes) << "type " << row.type;
}

// The version is the 4 character signature a QDF stream starts with: the
// hexadecimal number, left padded with as much of "QDF" as fits.

TEST(QdfDataTypeTest, VersionSignatureIsWrittenAndParsedBothWays)
{
    const struct {
        int version;
        const char *signature;
    } table[] = {
        {0, "QDF0"}, {1, "QDF1"}, {0xf, "QDFf"}, {0x10, "QD10"}, {0xff, "QDff"}, {0x100, "Q100"},
    };
    for (const auto &row : table) {
        EXPECT_EQ(QdfDataType::createVerString(row.version), LString(row.signature));
        EXPECT_EQ(QdfDataType::parseVerString(row.signature), row.version) << row.signature;
    }
}

// --- QdfOutStream / QdfInStream round-trip ---

TEST(QdfStreamTest, RoundTripInt32StringAndFloat32)
{
    // Write
    qlib::StrOutStream sos;
    {
        QdfOutStream qos(sos);
        qos.setVersion(0);
        qos.start();
        qos.writeFileType("TEST");
        qos.defData("data", 2);
        qos.defInt32("ival");
        qos.defStr("sval");
        qos.defFloat32("fval");
        qos.startData();
        qos.startRecord();
        qos.writeInt32("ival", 42);
        qos.writeStr("sval", "hello");
        qos.writeFloat32("fval", 3.14f);
        qos.endRecord();
        qos.startRecord();
        qos.writeInt32("ival", -7);
        qos.writeStr("sval", "");
        qos.writeFloat32("fval", -0.5f);
        qos.endRecord();
        qos.endData();
        qos.end();
    }

    // Read back
    int nsize;
    char *buf = sos.getData(nsize);
    qlib::StrInStream sis(buf, nsize);
    {
        QdfInStream qis(sis);
        qis.start();
        EXPECT_EQ(qis.getFileType(), LString("TEST"));

        int nrec = qis.readDataDef("data");
        EXPECT_EQ(nrec, 2);
        qis.readRecordDef();

        qis.startRecord();
        EXPECT_EQ(qis.readInt32("ival"), 42);
        EXPECT_EQ(qis.readStr("sval"), LString("hello"));
        EXPECT_EQ(qis.readFloat32("fval"), 3.14f);
        qis.endRecord();

        qis.startRecord();
        EXPECT_EQ(qis.readInt32("ival"), -7);
        EXPECT_EQ(qis.readStr("sval"), LString(""));
        EXPECT_EQ(qis.readFloat32("fval"), -0.5f);
        qis.endRecord();

        qis.end();
    }
}

// The record definition comes from the file: reading one more field than it
// defines used to index past m_recdefs.
TEST(QdfStreamTest, ReadingPastRecordDefinitionThrows)
{
    qlib::StrOutStream sos;
    {
        QdfOutStream qos(sos);
        qos.setVersion(0);
        qos.start();
        qos.writeFileType("TEST");
        qos.defData("data", 1);
        qos.defInt32("ival");
        qos.startData();
        qos.startRecord();
        qos.writeInt32("ival", 42);
        qos.endRecord();
        qos.endData();
        qos.end();
    }

    int nsize;
    char *buf = sos.getData(nsize);
    qlib::StrInStream sis(buf, nsize);
    QdfInStream qis(sis);
    qis.start();
    EXPECT_EQ(qis.readDataDef("data"), 1);
    qis.readRecordDef();
    qis.startRecord();
    EXPECT_EQ(qis.readInt32("ival"), 42);
    EXPECT_THROW(qis.readInt32("other"), qlib::FileFormatException);
}

// A reader asking for a block skips the blocks before it. A skipped block
// may have a fixed-length string column, whose definition carries the
// length after the type. (The skip used to read name and type only, and
// lost its place in the stream.)
TEST(QdfStreamTest, BlockWithAFixedStringColumnIsSkipped)
{
    qlib::StrOutStream sos;
    {
        QdfOutStream qos(sos);
        qos.setVersion(0);
        qos.start();
        qos.writeFileType("TEST");

        qos.defData("names", 2);
        qos.defFixedStr("name", 4);
        qos.defInt32("num");
        qos.startData();
        qos.startRecord();
        qos.writeFixedStr("name", "CA");
        qos.writeInt32("num", 1);
        qos.endRecord();
        qos.startRecord();
        qos.writeFixedStr("name", "OXT");
        qos.writeInt32("num", 2);
        qos.endRecord();
        qos.endData();

        qos.defData("values", 1);
        qos.defInt32("ival");
        qos.startData();
        qos.startRecord();
        qos.writeInt32("ival", 4242);
        qos.endRecord();
        qos.endData();
        qos.end();
    }

    int nsize;
    char *buf = sos.getData(nsize);
    qlib::StrInStream sis(buf, nsize);
    {
        QdfInStream qis(sis);
        qis.start();
        ASSERT_EQ(qis.readDataDef("values"), 1);  // skips "names"
        qis.readRecordDef();
        qis.startRecord();
        EXPECT_EQ(qis.readInt32("ival"), 4242);
        qis.endRecord();
        qis.end();
    }
    delete[] buf;
}
