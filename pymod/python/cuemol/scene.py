"""Scenes."""

from __future__ import annotations

import contextlib
import os

from cuemol import internal

__all__ = ["Scene", "create_scene", "current_scene"]

# The application runs its Python inside an undo step of its own (cuemol.host)
in_host_txn = False


def _check_no_txn(what: str) -> None:
    if in_host_txn:
        raise RuntimeError(f"cannot {what} here: all of this run is one undo step")


class Scene:
    """A scene: molecules, their renderers and the undo history."""

    def __init__(self, wrapped):
        self.wrapped = wrapped

    def __repr__(self):
        return f"<Scene {self.name!r}>"

    def __eq__(self, other):
        return isinstance(other, Scene) and self.uid == other.uid

    def __hash__(self):
        return hash(self.uid)

    @property
    def uid(self) -> int:
        return self.wrapped.uid

    @property
    def name(self) -> str:
        return self.wrapped.name

    @property
    def molecules(self) -> list:
        """The molecules (MolCoord) of the scene, trajectories included."""
        from cuemol.mol import wrap_mol

        uids = [int(u) for u in self.wrapped.obj_uids.split(",") if u]
        objs = [self.wrapped.getObject(u) for u in uids]
        return [wrap_mol(o) for o in objs if internal.isInstanceOf(o, "MolCoord")]

    def get_molecule(self, name: str):
        """The molecule of that name."""
        for mol in self.molecules:
            if mol.name == name:
                return mol
        raise KeyError(f"no molecule named {name!r} in the scene")

    @contextlib.contextmanager
    def undo_txn(self, label: str):
        """Make the edits in the block one undo step, taken back on an error.

        Every edit of this package is a step already; this joins several.
        A block inside another is a part of it: an error caught between the
        two takes nothing back, only one that leaves the outer block does.
        """
        self.wrapped.startUndoTxn(label)
        try:
            yield self
        except BaseException:
            self.wrapped.rollbackUndoTxn()
            raise
        self.wrapped.commitUndoTxn()

    def undo(self) -> None:
        _check_no_txn("undo")
        if not self.wrapped.isUndoable() or not self.wrapped.undo(0):
            raise RuntimeError("nothing to undo")

    def redo(self) -> None:
        _check_no_txn("redo")
        if not self.wrapped.isRedoable() or not self.wrapped.redo(0):
            raise RuntimeError("nothing to redo")

    def save(self, path) -> None:
        """Write the scene to a .qsc file. This clears the undo history."""
        path = os.path.abspath(os.fspath(path))
        view_id = self.wrapped.activeViewID
        if view_id:
            self.wrapped.saveViewToCam(view_id, "__current")
        manager = internal.getService("StreamManager")
        writer = manager.createHandler("qsc_xml", manager.SCENE_WRITER)
        writer.setDefaultOpts(self.wrapped)
        if not writer.compat:
            writer.compat = "3.0"
        writer.setPath(path)
        writer.attach(self.wrapped)
        try:
            writer.write()
        finally:
            writer.detach()
        self.wrapped.clearUndoData()


def scene_exists(uid: int) -> bool:
    uids = internal.getService("SceneManager").getSceneUIDList()
    return str(uid) in uids.split(",")


def create_scene(name: str = "") -> Scene:
    """Create a scene and make it the current one."""
    manager = internal.getService("SceneManager")
    wrapped = manager.createScene()
    wrapped.setName(name)
    manager.setActiveSceneID(wrapped.uid)
    return Scene(wrapped)


def current_scene() -> Scene:
    """The current scene. One is created when there is none."""
    manager = internal.getService("SceneManager")
    if not manager.getSceneUIDList():
        return create_scene()
    uid = manager.activeSceneID
    if not scene_exists(uid):
        raise RuntimeError("there are scenes, but none of them is the current one")
    return Scene(manager.getScene(uid))
