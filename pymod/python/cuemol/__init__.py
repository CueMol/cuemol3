"""
CueMol for Python: read molecules into NumPy arrays, compute, and show the result.

    import cuemol as cm

    mol = cm.load_file("1abc.pdb")
    ca = mol.select("name CA and chain A")
    print(ca.pos.mean(axis=0), ca.bfac.max())

The names here are the public API. What it does not cover is reached through
the `wrapped` object of each class, which has every property and method of the
C++ class under its own name (`mol.wrapped.getChainsJSON()`); that layer
(`cuemol.internal`, `cuemol.wrappers`) may change between versions.

`cuemol.scripts` holds analyses written with the public API alone. They are
meant to be used, and to be copied and changed. `@cm.command` makes a function
a command of the CueMol application.
"""

from cuemol import internal  # NOQA: F401  (starts CueMol in a plain Python)
from cuemol.commands import FilePath, Selection, command
from cuemol.fileio import load_file, load_scene, load_trajectory
from cuemol.mol import Atoms, MolCoord, Residues, Trajectory
from cuemol.renderer import Renderer
from cuemol.scene import Scene, create_scene, current_scene

__all__ = [
    "Atoms",
    "FilePath",
    "MolCoord",
    "Renderer",
    "Residues",
    "Scene",
    "Selection",
    "Trajectory",
    "command",
    "create_scene",
    "current_scene",
    "load_file",
    "load_scene",
    "load_trajectory",
]
