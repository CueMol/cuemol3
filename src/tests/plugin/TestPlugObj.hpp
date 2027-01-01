// -*-Mode: C++;-*-
//
// A scriptable class that only the test plugin provides
//

#ifndef TEST_PLUG_OBJ_HPP_INCLUDED
#define TEST_PLUG_OBJ_HPP_INCLUDED

#include <qlib/LScrObjects.hpp>
#include <qlib/LScrSmartPtr.hpp>
#include <qlib/mcutils.hpp>
#include <qlib/qlib.hpp>

namespace testplug {

class TestPlugObj : public qlib::LSimpleCopyScrObject
{
    MC_SCRIPTABLE;
    MC_CLONEABLE;

public:
    int getAnswer() const
    {
        return 42;
    }
};

}  // namespace testplug

#endif
