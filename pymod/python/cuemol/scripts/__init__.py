"""
Analyses written with the public API of cuemol only.

They are ready to use, and examples to start a script of your own from: copy
the file and change it.
"""

from cuemol.scripts.color_by_conservation import color_by_conservation
from cuemol.scripts.color_by_file import color_by_file
from cuemol.scripts.displacement import displacement
from cuemol.scripts.interface_residues import interface_residues
from cuemol.scripts.ramachandran import ramachandran
from cuemol.scripts.rmsf import rmsf

__all__ = [
    "color_by_conservation",
    "color_by_file",
    "displacement",
    "interface_residues",
    "ramachandran",
    "rmsf",
]
