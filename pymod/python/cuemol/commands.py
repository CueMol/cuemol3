"""Functions offered as commands of the CueMol application.

    import cuemol as cm

    @cm.command
    def rmsf(obj: cm.MolCoord, selection: cm.Selection = "name CA"):
        "Per-residue fluctuation over a trajectory."

The console of the application gets a command of the name of the function, and
so do its macros and the AI agent. In Python the function is what it was.
"""

from __future__ import annotations

import inspect
import re
import types
import typing
from typing import Annotated, Any, Literal, Union

from cuemol.mol import MolCoord, Trajectory, wrap_mol
from cuemol.renderer import Renderer
from cuemol.scene import Scene

__all__ = ["FilePath", "Selection", "command"]

#: A parameter that takes a selection expression. An ordinary str in Python.
Selection = Annotated[str, "selection"]
#: A parameter that takes the path of a file. An ordinary str in Python.
FilePath = Annotated[str, "path"]

_functions: dict[str, Any] = {}
# The commands of the scripts of the user (cuemol.host), which come first
_user_functions: dict[str, Any] = {}
USER_MODULE_PREFIX = "cuemol_user_scripts."

# What a tool name may be for every AI provider
_NAME = re.compile(r"[A-Za-z][A-Za-z0-9_]{0,63}")

_KINDS = {
    bool: {"kind": "boolean"},
    int: {"kind": "integer"},
    float: {"kind": "real"},
    str: {"kind": "string"},
    Selection: {"kind": "selection"},
    FilePath: {"kind": "path"},
    MolCoord: {"kind": "object", "objClass": "MolCoord"},
    Trajectory: {"kind": "object", "objClass": "Trajectory"},
    Renderer: {"kind": "renderer"},
}
_NODE_KINDS = ("object", "renderer")


def command(func):
    """Offer a function as a command of the application (a decorator).

    The type hints of the parameters say what the command takes: bool, int,
    float, str, Literal["a", "b"], Selection, FilePath, MolCoord, Trajectory
    or Renderer; `| None` may be added. A parameter with a default may be left
    out. The docstring is the help of the command.
    """
    is_user = func.__module__.startswith(USER_MODULE_PREFIX)
    (_user_functions if is_user else _functions)[func.__name__] = func
    return func


def forget_user_module(module: str) -> None:
    """Drop the commands a script of the user defined before it failed."""
    for name, func in list(_user_functions.items()):
        if func.__module__ == module:
            del _user_functions[name]


def _all_functions() -> dict[str, Any]:
    return {**_functions, **_user_functions}


def specs() -> tuple[list[dict], list[str]]:
    """What the application needs to know of each command, and the reason for
    each function that cannot be one."""
    commands, problems = [], []
    for name, func in _all_functions().items():
        try:
            commands.append(_spec(name, func))
        except Exception as e:
            problems.append(f"{name}: {e}")
    return commands, problems


def _spec(name: str, func) -> dict:
    return {
        "name": _checked_name(name),
        "description": inspect.getdoc(func) or f"The Python function {name}.",
        "params": _params(func),
    }


def _checked_name(name: str) -> str:
    if not _NAME.fullmatch(name):
        raise ValueError(f"{name!r} cannot be the name of a command or an argument")
    return name


def _params(func) -> list[dict]:
    # The hints are read here and not by the decorator: `str | None` is an
    # error in Python 3.9, where a script can still be imported and called.
    hints = typing.get_type_hints(func, include_extras=True)
    params = []
    for p in inspect.signature(func).parameters.values():
        if p.kind not in (p.POSITIONAL_OR_KEYWORD, p.KEYWORD_ONLY):
            raise TypeError(f"the parameter {p.name} has no name to be given by")
        if p.name not in hints:
            raise TypeError(f"the parameter {p.name} has no type hint")
        kind, nullable = _kind(p.name, hints[p.name])
        has_default = p.default is not p.empty
        params.append(
            {
                **kind,
                "name": _arg_name(p.name, kind["kind"]),
                "pyName": p.name,
                "optional": has_default or nullable,
                "hasDefault": has_default,
                "default": repr(p.default) if has_default else None,
            }
        )
    return params


def _kind(name: str, hint) -> tuple[dict, bool]:
    """The kind of a parameter, and whether it may be None."""
    nullable = False
    if typing.get_origin(hint) in (Union, getattr(types, "UnionType", Union)):
        members = [t for t in typing.get_args(hint) if t is not type(None)]
        nullable = len(members) < len(typing.get_args(hint))
        if len(members) == 1:
            hint = members[0]
    if typing.get_origin(hint) is Literal:
        values = typing.get_args(hint)
        if all(isinstance(v, str) for v in values):
            return {"kind": "enum", "values": list(values)}, nullable
    for known, kind in _KINDS.items():
        if hint == known:
            return kind, nullable
    raise TypeError(f"the parameter {name} has a type no command can take: {hint}")


def _arg_name(name: str, kind: str) -> str:
    """Name of the argument, as those of the other commands: renderer_type is
    rendererType, and a molecule or renderer `obj` is objId."""
    camel = re.sub(r"_+([A-Za-z0-9])", lambda m: m.group(1).upper(), name)
    return _checked_name(camel + "Id" if kind in _NODE_KINDS else camel)


def call(name: str, args: dict, scene: Scene):
    """Call a command with the arguments the application read for it."""
    func = _all_functions()[name]
    kwargs = {}
    for p in _params(func):
        value = args.get(p["name"])
        if value is None:
            # Left out: the default of the function, if it has one
            if not p["hasDefault"]:
                kwargs[p["pyName"]] = None
            continue
        kwargs[p["pyName"]] = _to_python(p["kind"], value, scene)
    return func(**kwargs)


def _to_python(kind: str, value, scene: Scene):
    if kind == "object":
        return wrap_mol(scene.wrapped.getObject(value))
    if kind == "renderer":
        return Renderer(scene.wrapped.getRenderer(value))
    if kind == "real":
        return float(value)
    return value
