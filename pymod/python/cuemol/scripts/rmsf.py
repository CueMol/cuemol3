"""How much each residue moves in a simulation."""

from __future__ import annotations

import numpy as np

import cuemol as cm


@cm.command
def rmsf(
    obj: cm.Trajectory, selection: cm.Selection = "name CA", color: bool = True
) -> np.ndarray:
    """Root mean square fluctuation of each residue over a trajectory.

    The frames are superposed on the selected atoms first, so the motion of
    the molecule as a whole does not count. A residue with several selected
    atoms gets their mean. The values stay on the atoms as the property
    "rmsf", and color the molecule unless `color` is False. Returns one value
    (Angstrom) per selected residue.
    """
    atoms = obj.select(selection)
    if len(atoms) < 3:
        raise ValueError(f"{selection!r} selects {len(atoms)} atoms; 3 are needed")

    # The mean structure, superposing on the first frame, ...
    first = next(obj.iter_pos(atoms))
    mean = sum(superpose(pos, first) for pos in obj.iter_pos(atoms)) / obj.nframe
    # ... and the deviations from it. One frame is in memory at a time.
    total = np.zeros(len(atoms))
    for pos in obj.iter_pos(atoms):
        total += ((superpose(pos, mean) - mean) ** 2).sum(axis=1)

    residues = atoms.residues
    result = residues.mean(np.sqrt(total / obj.nframe))
    with obj.undo_txn("RMSF"):
        residues.set_prop("rmsf", result)
        if color:
            for rend in obj.renderers:
                rend.color_by("rmsf")
    return result


def superpose(pos: np.ndarray, ref: np.ndarray) -> np.ndarray:
    """Move pos onto ref by the best rotation and translation (Kabsch)."""
    center, ref_center = pos.mean(axis=0), ref.mean(axis=0)
    u, _, vt = np.linalg.svd((pos - center).T @ (ref - ref_center))
    # No mirror image
    u[:, -1] *= np.sign(np.linalg.det(u @ vt))
    return (pos - center) @ u @ vt + ref_center
