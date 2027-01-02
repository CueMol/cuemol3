"""Opening files."""

from __future__ import annotations

import json
import os
import warnings
from typing import Sequence

from cuemol import internal
from cuemol.mol import MolCoord, Trajectory, compile_selection, wrap_mol
from cuemol.scene import Scene, create_scene, current_scene, scene_exists

__all__ = ["load_file", "load_scene", "load_trajectory"]

# Readers by extension (trajFormats.ts of the mdtools plugin of tritium)
TOPOLOGY_READERS = {
    "gro": "gro",
    "prmtop": "amberprm",
    "parm7": "amberprm",
    "psf": "psf",
}
TRAJ_READERS = {
    "dcd": "dcdtraj",
    "xtc": "xtctraj",
    "trr": "trrtraj",
    "nc": "ambnetcdftraj",
    "rst7": "amberrst",
    "inpcrd": "amberrst",
    "restrt": "amberrst",
    "coor": "namdcoortraj",
}
SINGLE_FRAME_READERS = {"amberrst", "namdcoortraj"}


def _existing_path(path) -> str:
    path = os.path.abspath(os.path.expanduser(os.fspath(path)))
    if not os.path.isfile(path):
        raise FileNotFoundError(path)
    return path


def _stem(path: str) -> str:
    return os.path.splitext(os.path.basename(path))[0]


def _ext(path: str) -> str:
    return os.path.splitext(path)[1][1:].lower()


def _guess_reader(path: str) -> str:
    """Reader by the extension; by the content when several readers share it."""
    manager = internal.getService("StreamManager")
    is_gz = path.lower().endswith(".gz")
    ext = "." + _ext(path[:-3] if is_gz else path)
    found = [
        info["name"]
        for info in json.loads(manager.getInfoJSON2())
        if info["category"] == manager.OBJECT_READER
        and ext in [e.strip().lstrip("*").lower() for e in info["fext"].split(";")]
    ]
    if len(found) > 1:
        hit = manager.searchReaderByContent(
            path, ",".join(found), manager.OBJECT_READER, is_gz, 65536
        )
        if hit:
            return hit
    if not found:
        raise ValueError(f"no reader for the extension of {path}")
    return found[0]


def _create_reader(name: str):
    manager = internal.getService("StreamManager")
    reader = manager.createHandler(name, manager.OBJECT_READER)
    if reader is None:
        raise ValueError(f"no reader named {name!r}")
    return reader


def _read(reader, path: str, obj=None):
    """Read a file into obj, or into a new object of the reader's own kind."""
    reader.setPath(path)
    if obj is None:
        obj = reader.createDefaultObj()
    reader.attach(obj)
    try:
        reader.read()
    finally:
        reader.detach()
    return obj


def load_file(
    path,
    name: str | None = None,
    reader: str | None = None,
    scene: Scene | None = None,
) -> MolCoord:
    """Open a molecule file (.pdb, .cif, .sdf, ...; also .gz) into the scene.

    It is not drawn until MolCoord.create_renderer() is called.
    """
    path = _existing_path(path)
    scene = scene or current_scene()
    handler = _create_reader(reader or _guess_reader(path))
    is_gz = path.lower().endswith(".gz")
    if is_gz:
        handler.compress = "gzip"
    obj = _read(handler, path)
    if not internal.isInstanceOf(obj, "MolCoord"):
        raise ValueError(f"{path} is not a molecule file")
    obj.name = name or _stem(path[:-3] if is_gz else path)
    with scene.undo_txn("Open file"):
        scene.wrapped.addObject(obj)
    return wrap_mol(obj)


def load_trajectory(
    topology,
    paths: Sequence | str | os.PathLike,
    name: str | None = None,
    nevery: int = 1,
    load_sel: str | None = None,
    reader: str | None = None,
    scene: Scene | None = None,
) -> Trajectory:
    """Open a simulation: a topology (.gro, .prmtop, .psf) and its frames.

    The frames of `paths` (.dcd, .xtc, .trr, .nc, ...) follow each other.
    `nevery` takes every Nth frame. `load_sel` keeps only the atoms it
    selects, which saves memory: "!resn SOL" leaves out the water.
    """
    topology = _existing_path(topology)
    if isinstance(paths, (str, os.PathLike)):
        paths = [paths]
    paths = [_existing_path(p) for p in paths]
    if not paths:
        raise ValueError("no trajectory file is given")
    if nevery < 1:
        raise ValueError("nevery must be 1 or more")
    topology_reader = TOPOLOGY_READERS.get(_ext(topology))
    if topology_reader is None:
        raise ValueError(f"not a topology format: {topology}")
    readers = [reader or TRAJ_READERS.get(_ext(p)) for p in paths]
    for path, reader_name in zip(paths, readers):
        if reader_name is None:
            raise ValueError(f"not a trajectory format: {path}")

    scene = scene or current_scene()
    with scene.undo_txn("Open MD trajectory"):
        traj = _read(
            _create_reader(topology_reader), topology, internal.createObj("Trajectory")
        )
        if load_sel is not None:
            traj.applyLoadSel(compile_selection(load_sel, scene.uid))
        traj.name = name or _stem(topology)
        # The block readers look their trajectory up in the scene.
        scene.wrapped.addObject(traj)
        for path, reader_name in zip(paths, readers):
            handler = _create_reader(reader_name)
            handler.targTrajUID = traj.uid
            if nevery > 1 and reader_name not in SINGLE_FRAME_READERS:
                handler.nevery = nevery
            traj.append(_read(handler, path))
    return Trajectory(traj)


def load_scene(path) -> Scene:
    """Open a scene file (.qsc) as a new scene and make it the current one.

    Warns when a part of the file is broken; the scene is then there without
    it. A missing file the scene refers to is an error.
    """
    path = _existing_path(path)
    manager = internal.getService("StreamManager")
    scenes = internal.getService("SceneManager")
    previous = scenes.activeSceneID
    scene = create_scene()
    reader = manager.createHandler("qsc_xml", manager.SCENE_READER)
    reader.setPath(path)
    reader.attach(scene.wrapped)
    try:
        reader.read()
    except BaseException:
        reader.detach()
        scenes.destroyScene(scene.uid)
        # 0, or the ID of a scene closed since, when none was the current one
        if scene_exists(previous):
            scenes.setActiveSceneID(previous)
        raise
    reader.detach()
    problems = reader.getWarnings()
    if problems:
        warnings.warn(f"{path}: {problems}", stacklevel=2)
    scene.wrapped.setName(os.path.basename(path))
    return scene
