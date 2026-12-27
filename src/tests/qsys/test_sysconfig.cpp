#include <gtest/gtest.h>
#include <common.h>
#include "qsys/SysConfig.hpp"

using qsys::SysConfig;

// ---- SysConfig::Section (standalone, no singleton needed) ----

TEST(SysConfigSectionTest, ChildrenPushAndFind)
{
    SysConfig::Section parent;
    SysConfig::Section *child1 = new SysConfig::Section("alpha");
    SysConfig::Section *child2 = new SysConfig::Section("beta");
    parent.push_back(child1);
    parent.push_back(child2);
    EXPECT_EQ(parent.size(), 2);

    auto it = parent.findName(parent.begin(), "alpha");
    EXPECT_NE(it, parent.end());
    EXPECT_EQ((*it)->getName(), "alpha");

    it = parent.findName(parent.begin(), "gamma");
    EXPECT_EQ(it, parent.end());
}

// ---- SysConfig singleton (initialized via qsys::init("")) ----

TEST(SysConfigTest, PutAndGet)
{
    SysConfig *pConf = SysConfig::getInstance();
    ASSERT_NE(pConf, nullptr);

    pConf->put("test_key", "test_value");
    EXPECT_EQ(pConf->get("test_key"), "test_value");

    // a key that was never put reads as empty
    EXPECT_TRUE(pConf->get("no_such_key_xyz").isEmpty());
}

TEST(SysConfigTest, GetSectionCreatesHierarchy)
{
    SysConfig *pConf = SysConfig::getInstance();
    ASSERT_NE(pConf, nullptr);

    SysConfig::Section *pSec = pConf->getSection("a:b:c", true);
    ASSERT_NE(pSec, nullptr);

    // same path returns the same node
    SysConfig::Section *pSec2 = pConf->getSection("a:b:c", false);
    EXPECT_EQ(pSec, pSec2);
}

TEST(SysConfigTest, GetSectionMissingReturnsNull)
{
    SysConfig *pConf = SysConfig::getInstance();
    ASSERT_NE(pConf, nullptr);

    SysConfig::Section *pSec = pConf->getSection("no:such:path", false);
    EXPECT_EQ(pSec, nullptr);
}

TEST(SysConfigTest, ConvPathNameNoDirective)
{
    SysConfig *pConf = SysConfig::getInstance();
    ASSERT_NE(pConf, nullptr);

    // path without any directive is returned unchanged
    EXPECT_EQ(pConf->convPathName("/usr/local/bin"), "/usr/local/bin");
}

TEST(SysConfigTest, ConvPathNameConfDir)
{
    SysConfig *pConf = SysConfig::getInstance();
    ASSERT_NE(pConf, nullptr);

    pConf->put("config_dir", "/etc/cuemol");
    EXPECT_EQ(pConf->convPathName("%%CONFDIR%%/data"), "/etc/cuemol/data");
    EXPECT_EQ(pConf->convPathName("%%CONFDIR%%"), "/etc/cuemol");
}
