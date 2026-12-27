#include <gtest/gtest.h>
#include <common.h>
#include "qsys/Object.hpp"

using qlib::LString;

namespace {

class ConcreteObject : public qsys::Object {
public:
    qlib::LCloneableObject *clone() const override { return nullptr; }
};

}  // namespace

// Every scene entity (object, renderer, view, scene) is addressed by the UID
// it gets on construction; the UID resolves back to the instance.
TEST(ObjectTest, EachInstanceGetsItsOwnUID)
{
    ConcreteObject obj1;
    ConcreteObject obj2;
    EXPECT_NE(obj1.getUID(), qlib::invalid_uid);
    EXPECT_NE(obj2.getUID(), qlib::invalid_uid);
    EXPECT_NE(obj1.getUID(), obj2.getUID());
    EXPECT_EQ(qlib::ObjectManager::sGetObj<qsys::Object>(obj1.getUID()), &obj1);
}

TEST(ObjectTest, ForceEmbedSetsDataChunkSource)
{
    ConcreteObject obj;
    obj.setSource("/path/to/file.pdb");
    obj.forceEmbed();
    EXPECT_TRUE(obj.getSource().startsWith("datachunk:"));
    EXPECT_TRUE(obj.getAltSource().isEmpty());
}

// getRendererByIndex is script-visible; an index past the table used to
// advance the iterator beyond end().
TEST(ObjectTest, GetRendererByIndexOutOfRangeReturnsNull)
{
    ConcreteObject obj;
    EXPECT_TRUE(obj.getRendererByIndex(0).isnull());
    EXPECT_TRUE(obj.getRendererByIndex(3).isnull());
    EXPECT_TRUE(obj.getRendererByIndex(-1).isnull());
}
