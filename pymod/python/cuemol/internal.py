"""
Thin layer over the native module, for the code of this package.

The functions have the names of the `CueMol` class of the TypeScript binding
(tritium/core/src/cuemol.ts). Not part of the public API.
"""

from __future__ import annotations

import importlib
import os
from pathlib import Path

__all__ = [
    "BaseWrapper",
    "convDictArg",
    "copyFromNDArray",
    "copyObj",
    "copyToNDArray",
    "createObj",
    "createWrapper",
    "fromNDArray",
    "getRefCount",
    "getService",
    "getWrapperClass",
    "isInstanceOf",
    "native",
    "toNDArray",
]


def _loadNative():
    # The extension module of pymod, or else the module the pybr plugin
    # builds into its interpreter.
    try:
        return importlib.import_module("cuemol_internal._cuemol_internal")
    except ModuleNotFoundError:
        return importlib.import_module("_cuemol_internal")


native = _loadNative()

# Always initialized in the embedded interpreter
if not native.isInitialized():
    _confDir = os.getenv("CUEMOL_SYSCONFIG_PATH")
    if _confDir is None:
        native.initCueMol()
    else:
        native.initCueMol(str(Path(_confDir) / "sysconfig.xml"))


class BaseWrapper:
    """Base of the generated classes in cuemol.wrappers."""

    def __init__(self, wrapped):
        self._wrapped = wrapped

    def __repr__(self):
        name = native.getClassName(self._wrapped)
        if hasattr(self, "toString"):
            return f"<CueMol {name} wrapper {self.toString()}>"
        return f"<CueMol {name} wrapper>"


def getWrapperClass(className: str) -> type:
    """Generated wrapper class of a C++ class."""
    module = importlib.import_module(f"cuemol.wrappers.{className}")
    return getattr(module, className)


def createWrapper(obj):
    """Wrap a native object, also inside a dict or list. Other values pass."""
    if isinstance(obj, native.Wrapper):
        return getWrapperClass(native.getClassName(obj))(obj)
    if isinstance(obj, dict):
        return {k: createWrapper(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [createWrapper(v) for v in obj]
    return obj


def convDictArg(d: dict) -> dict:
    """Unwrap the values of a dict argument."""
    return {k: v._wrapped if isinstance(v, BaseWrapper) else v for k, v in d.items()}


def createObj(className: str, strval: str | None = None):
    if strval is None:
        return createWrapper(native.createObj(className))
    return createWrapper(native.createObj(className, strval))


def getService(className: str):
    return createWrapper(native.getService(className))


def copyObj(obj: BaseWrapper):
    return createWrapper(native.copyObj(obj._wrapped))


def getRefCount(obj: BaseWrapper) -> int:
    return native.get_ref_count(obj._wrapped)


def isInstanceOf(obj, className: str) -> bool:
    """Whether obj is a wrapper of the C++ class or of one derived from it."""
    return isinstance(obj, getWrapperClass(className))


def toNDArray(byteArray: BaseWrapper):
    """NumPy array on the memory of a ByteArray (not a copy)."""
    return native.to_ndarray(byteArray._wrapped)


def copyToNDArray(byteArray: BaseWrapper):
    return native.copy_to_ndarray(byteArray._wrapped)


def fromNDArray(array):
    """ByteArray on the memory of a 1-D contiguous NumPy array (not a copy)."""
    return createWrapper(native.from_ndarray(array))


def copyFromNDArray(array):
    return createWrapper(native.copy_from_ndarray(array))
