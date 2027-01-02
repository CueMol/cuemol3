"""What the application calls in its Python (PythonBridge.callFunction).

Each function takes one string and returns one, both JSON. An error of the
code it runs is part of the answer and not an exception. Not public API.
"""

from __future__ import annotations

import contextlib
import importlib.util
import io
import json
import math
import os
import runpy
import shutil
import sys
import traceback

import numpy as np

import cuemol
from cuemol import commands, internal, scene

# The names typed at the console, kept from one line to the next
_namespace = {"__name__": "__console__", "cm": cuemol, "np": np}


def list_commands(_: str) -> str:
    """The commands of the bundled scripts and of those imported so far."""
    import cuemol.scripts  # NOQA: F401  (defines its commands)

    specs, problems = commands.specs()
    bundled = sorted(
        name[:-3]
        for name in os.listdir(os.path.dirname(cuemol.scripts.__file__))
        if name.endswith(".py") and not name.startswith("_")
    )
    return json.dumps({"commands": specs, "problems": problems, "bundled": bundled})


def load_user_scripts(request: str) -> str:
    """Run the scripts of a folder (dir), in place of those it ran before.

    Each *.py file is a module of its own; a file whose name starts with "_"
    is left for the others to import. One that fails is told of, and the rest
    still run. The folder site-packages next to it is for packages they use.
    """
    folder = json.loads(request)["dir"]
    prefix = commands.USER_MODULE_PREFIX
    commands._user_functions.clear()
    for name in [n for n in sys.modules if n.startswith(prefix)]:
        del sys.modules[name]
    try:
        names = sorted(os.listdir(folder))
    except OSError:
        names = []
    # Last, so that no file of the user hides a module of Python
    packages = os.path.join(os.path.dirname(folder), "site-packages")
    for extra in (folder, packages):
        if os.path.isdir(extra) and extra not in sys.path:
            sys.path.append(extra)
    importlib.invalidate_caches()
    files, problems = [], []
    for name in names:
        if not name.endswith(".py") or name.startswith(("_", ".")):
            continue
        path = os.path.join(folder, name)
        if not os.path.isfile(path):
            continue
        module_name = prefix + name[:-3]
        spec = importlib.util.spec_from_file_location(module_name, path)
        module = importlib.util.module_from_spec(spec)
        sys.modules[module_name] = module
        try:
            spec.loader.exec_module(module)
            files.append(name)
        except Exception as e:
            del sys.modules[module_name]
            commands.forget_user_module(module_name)
            problems.append(f"{name}: {_traceback(e)}")
            # To the log of the application, for a failure at startup
            print(f"Python> {problems[-1]}")
    return json.dumps({"files": files, "problems": problems})


def copy_script(request: str) -> str:
    """Copy a bundled script (name) into the folder of the user (dir)."""
    req = json.loads(request)
    scripts = os.path.dirname(cuemol.scripts.__file__)
    source = os.path.join(scripts, req["name"] + ".py")
    target = os.path.join(req["dir"], req["name"] + ".py")
    if os.path.exists(target):
        return json.dumps({"ok": False, "error": f"{target} is there already"})
    os.makedirs(req["dir"], exist_ok=True)
    shutil.copyfile(source, target)
    return json.dumps({"ok": True, "path": target})


def call_command(request: str) -> str:
    """Run a command: name, args, sceneId, viewId."""
    req = json.loads(request)
    return _run(req, lambda: commands.call(req["name"], req["args"], _scene(req)))


def run_code(request: str) -> str:
    """Run a line typed at the console, printing its value as Python does."""
    code = json.loads(request)["code"]
    return _run(
        json.loads(request),
        lambda: exec(compile(code, "<console>", "single"), _namespace),
    )


def run_file(request: str) -> str:
    """Run a script file, as `python file` would."""
    req = json.loads(request)
    path = req["path"]

    def body():
        old_argv, old_path = sys.argv, list(sys.path)
        sys.argv = [path]
        sys.path.insert(0, os.path.dirname(path))
        try:
            runpy.run_path(path, run_name="__main__")
        finally:
            sys.argv, sys.path[:] = old_argv, old_path

    return _run(req, body)


def _scene(req: dict) -> scene.Scene:
    manager = internal.getService("SceneManager")
    return scene.Scene(manager.getScene(req["sceneId"]))


def _run(req: dict, body) -> str:
    """Run body on the scene of the request, and report what came of it."""
    out = io.StringIO()
    reply = {"ok": True}
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
        scene.in_host_txn = True
        try:
            # The application does not keep the current scene of the library,
            # so it is set for each call (the view sets its scene as well).
            _scene(req).wrapped.setActiveViewID(req["viewId"])
            reply["result"] = to_json(body())
        except SystemExit as e:
            if e.code not in (None, 0):
                reply = {"ok": False, "error": f"exit: {e.code}"}
        except Exception as e:
            reply = {"ok": False, "error": _message(e), "traceback": _traceback(e)}
        finally:
            scene.in_host_txn = False
    return json.dumps({**reply, "output": out.getvalue()})


def _message(e: Exception) -> str:
    return "".join(traceback.format_exception_only(type(e), e)).strip()


def _traceback(e: Exception) -> str:
    """The traceback without the frames of this package's plumbing."""
    te = traceback.TracebackException.from_exception(e)
    # runpy is among the frozen modules of the embedded Python
    plumbing = (__file__, commands.__file__)
    frames = [
        f
        for f in te.stack
        if f.filename not in plumbing and not f.filename.startswith("<frozen")
    ]
    te.stack = traceback.StackSummary.from_list(frames)
    return "".join(te.format()).strip()


def to_json(value):
    """The value as JSON has it: NaN is null, and what has no form is its repr."""
    if value is None or isinstance(value, (bool, int, str)):
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, (np.ndarray, np.generic)):
        return to_json(value.tolist())
    if isinstance(value, (list, tuple)):
        return [to_json(v) for v in value]
    if isinstance(value, dict):
        return {str(k): to_json(v) for k, v in value.items()}
    return repr(value)
