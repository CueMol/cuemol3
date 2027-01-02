"""How far each residue is from the same residue of another structure."""

from __future__ import annotations

import numpy as np

import cuemol as cm


@cm.command
def displacement(
    obj: cm.MolCoord,
    ref: cm.MolCoord,
    selection: cm.Selection = "name CA",
    color: bool = True,
) -> np.ndarray:
    """Distance of each residue from its place in the structure `ref`.

    Superpose the two structures first: the positions are compared as they
    are. Atoms are paired by chain, residue number and atom name; a residue
    with several selected atoms gets their mean. The values stay on the atoms
    of `obj` as the property "disp", and color it unless `color` is False.
    Returns one distance per selected residue (NaN without a partner).
    """
    atoms = obj.select(selection)
    ref_atoms = ref.select(selection)
    ref_pos = ref_atoms.pos
    ref_rows = {key: row for row, key in enumerate(atom_keys(ref_atoms))}
    partner = np.array([ref_rows.get(key, -1) for key in atom_keys(atoms)], dtype=int)
    paired = partner >= 0
    if not paired.any():
        raise ValueError(f"{obj.name} and {ref.name} have no atom in common")

    atoms = atoms[paired]
    dist = np.linalg.norm(atoms.pos - ref_pos[partner[paired]], axis=1)
    residues = atoms.residues
    by_residue = dict(zip(residues.keys, residues.mean(dist)))

    residues = obj.select(selection).residues
    result = np.array([by_residue.get(key, np.nan) for key in residues.keys])
    with obj.undo_txn("Displacement"):
        residues.set_prop("disp", result)
        if color:
            for rend in obj.renderers:
                rend.color_by("disp")
    return result


def atom_keys(atoms: cm.Atoms) -> list[tuple]:
    columns = (atoms.chainName, atoms.residIndex, atoms.name, atoms.confid)
    return list(zip(*(c.tolist() for c in columns)))
