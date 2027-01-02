// -*-Mode: C++;-*-
//
//  Python Interpreter Bridge
//

#include <common.h>
#include <qlib/LDebug.hpp>
#include <qlib/LChar.hpp>
#include <qlib/FsPath.hpp>

#include <Python.h>

#include "pybr.hpp"
#include "PythonBridge.hpp"

using namespace pybr;
using qlib::LChar;

SINGLETON_BASE_IMPL(PythonBridge);

// automatic initialization by ClassRegistry
bool PythonBridge::initClass(qlib::LClass *pcls)
{
  return qlib::SingletonBase<PythonBridge>::init();
}

// automatic finalization by ClassRegistry (not used!!)
void PythonBridge::finiClass(qlib::LClass *pcls)
{
  qlib::SingletonBase<PythonBridge>::fini();
}

PythonBridge::PythonBridge()
{
}

PythonBridge::~PythonBridge()
{
}

void PythonBridge::runFile(const LString &path)
{
#ifdef WIN32
  // The path is UTF-8; the narrow fopen would read it in the ANSI code page.
  FILE *fp = _wfopen(qlib::utf8ToPath(path).c_str(), L"r");
#else
  FILE *fp = fopen(path.c_str(), "r");
#endif
  if (fp==NULL) {
    LString msg = LString::format("cannot open file: %s", path.c_str());
    // return false;
    MB_THROW(qlib::IOException, msg);
    return;
  }
  
  // sys.argv (set as an object: PySys_SetArgvEx is deprecated)
  PyObject *pArgv = PyList_New(0);
  for (const LString &arg : m_cmdargs) {
    PyObject *pItem = PyUnicode_DecodeFSDefault(arg.c_str());
    if (pItem != NULL) {
      PyList_Append(pArgv, pItem);
      Py_DECREF(pItem);
    }
  }
  PySys_SetObject("argv", pArgv);
  Py_DECREF(pArgv);

  int res = PyRun_SimpleFile(fp, path.c_str());
  
  fclose(fp);
  
  if (res<0) {
    LString msg = LString::format("cannot run file: %s", path.c_str());
    MB_THROW(qlib::IOException, msg);
    return;
  }

}

void PythonBridge::runFile3(const LString &filename, qlib::uid_t scene_id, qlib::uid_t view_id, const LString &args)
{
  LString cmd;

  // WARNING: args must be properly formatted!
  cmd = LString("arguments = ") + args;
  PyRun_SimpleString(cmd);

  cmd = LString::format("scene_id = %d", scene_id);
  PyRun_SimpleString(cmd);

  cmd = LString::format("view_id = %d", view_id);
  PyRun_SimpleString(cmd);

  runFile(filename);
}

void PythonBridge::runFile2(const LString &filename, qlib::uid_t scene_id, qlib::uid_t view_id)
{
  LString argv = "None";

  runFile3(filename, scene_id, view_id, argv);
}

void PythonBridge::runString(const LString &src)
{
  // PyRun_SimpleString prints the traceback of an uncaught exception (to the
  // redirected stderr, i.e. the log) and returns -1.
  if (PyRun_SimpleString(src.c_str()) != 0) {
    MB_THROW(qlib::RuntimeException, "Python code raised an exception (see the log)");
  }
}

namespace {
/// Take the current Python exception, as "Type: message".
LString fetchPyError()
{
  PyObject *pType = NULL, *pValue = NULL, *pTrace = NULL;
  PyErr_Fetch(&pType, &pValue, &pTrace);
  PyErr_NormalizeException(&pType, &pValue, &pTrace);
  LString msg = "unknown Python error";
  if (pType != NULL && PyExceptionClass_Check(pType)) msg = PyExceptionClass_Name(pType);
  PyObject *pStr = pValue != NULL ? PyObject_Str(pValue) : NULL;
  const char *psz = pStr != NULL ? PyUnicode_AsUTF8(pStr) : NULL;
  if (psz != NULL) msg += LString(": ") + psz;
  PyErr_Clear();
  Py_XDECREF(pStr);
  Py_XDECREF(pType);
  Py_XDECREF(pValue);
  Py_XDECREF(pTrace);
  return msg;
}
}  // namespace

LString PythonBridge::callFunction(const LString &module, const LString &func,
                                   const LString &arg)
{
  PyObject *pModule = PyImport_ImportModule(module.c_str());
  PyObject *pResult = NULL;
  if (pModule != NULL) {
    pResult = PyObject_CallMethod(pModule, func.c_str(), "s", arg.c_str());
    Py_DECREF(pModule);
  }
  // NULL with an exception set when there is no result or it is no string
  const char *psz = pResult != NULL ? PyUnicode_AsUTF8(pResult) : NULL;
  if (psz == NULL) {
    const LString msg = fetchPyError();
    Py_XDECREF(pResult);
    MB_THROW(qlib::RuntimeException, msg);
    return LString();
  }
  const LString result(psz);
  Py_DECREF(pResult);
  return result;
}

void PythonBridge::runInteractiveShell()
{
  //runString("import code\n"
  //"import readline\n"
  //"code.interact()\n");

#if !defined(WIN32)
  // readline module is not available in WIN32
  PyImport_ImportModule("readline");
#endif
  
  PyRun_InteractiveLoop(stdin, "");
}


