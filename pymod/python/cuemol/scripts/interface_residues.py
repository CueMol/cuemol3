"""The residues of one part of a structure that touch another part."""

from __future__ import annotations

from typing import Optional

import numpy as np

import cuemol as cm


@cm.command
def interface_residues(
    obj: cm.MolCoord,
    selection: cm.Selection,
    other: cm.Selection,
    cutoff: float = 4.0,
    other_obj: Optional[cm.MolCoord] = None,
    color: bool = True,
) -> list[dict]:
    """Find the residues of `selection` with an atom within `cutoff` of `other`.

    For the interface of two chains, give "chain A" and "chain B". `other` is
    a selection of the same molecule, or of `other_obj` when that is given (a
    ligand docked as a molecule of its own). The distance to the nearest atom
    of `other` stays on the atoms of each residue found as the property
    "interface", and colors the molecule unless `color` is False: the closest
    red, those at the cutoff white. Returns the residues found, with that distance.
    """
    atoms = obj.select(selection)
    partner = (other_obj or obj).select(other)
    if len(atoms) == 0 or len(partner) == 0:
        raise ValueError("a selection has no atom")

    residues = atoms.residues
    nearest = np.full(len(residues), np.inf)
    np.minimum.at(nearest, residues.rows, nearest_distance(atoms.pos, partner.pos))
    found = nearest < cutoff
    if not found.any():
        raise ValueError(f"no residue is within {cutoff} of the other selection")

    with obj.undo_txn("Interface residues"):
        residues.set_prop("interface", np.where(found, nearest, np.nan))
        if color:
            for rend in obj.renderers:
                rend.color_by("interface", 0.0, cutoff, ("red", "white"))
    return [
        {"chain": chain, "residue": index, "distance": round(float(dist), 2)}
        for (chain, index), dist in zip(residues.keys, nearest)
        if dist < cutoff
    ]


def nearest_distance(pos: np.ndarray, other: np.ndarray) -> np.ndarray:
    """For each row of pos, the distance to the nearest row of other."""
    result = np.empty(len(pos))
    # Some rows at a time: all pairs at once would not fit in memory
    step = max(1, 1_000_000 // len(other))
    for i in range(0, len(pos), step):
        diff = pos[i : i + step, None, :] - other[None, :, :]
        result[i : i + step] = np.sqrt((diff**2).sum(axis=2).min(axis=1))
    return result
