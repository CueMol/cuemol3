"""What the application calls in its Python (PythonBridge.callFunction).

Each function takes one string and returns one, both JSON. An error of the
code it runs is part of the answer and not an exception. Not public API.
"""

from __future__ import annotations

import contextlib
import io
import json
import math
import os
import runpy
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
    return json.dumps({"commands": specs, "problems": problems})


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
