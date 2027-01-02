"""The backbone angles phi and psi of each residue."""

from __future__ import annotations

import numpy as np

import cuemol as cm

# Longest distance of the C of a residue and the N of the next (Angstrom)
PEPTIDE_BOND = 2.0


@cm.command
def ramachandran(obj: cm.MolCoord, selection: cm.Selection = "*") -> list[dict]:
    """Measure the backbone angles phi and psi (degrees) of each residue.

    An angle that needs a residue that is not there (the ends of a chain, a
    gap) has no value. The angles stay on the atoms as the properties "phi"
    and "psi", so that a renderer can be colored by one. Returns one row per
    residue of `selection` that has an angle.
    """
    backbone = {name: obj.select(f"name {name}") for name in ("N", "CA", "C")}
    residues = obj.select("name N or name CA or name C").residues
    rows = {key: row for row, key in enumerate(residues.keys)}
    if not rows:
        raise ValueError(f"{obj.name} has no backbone atom")

    # One position per residue and atom name (the first conformation)
    pos = {}
    for name, atoms in backbone.items():
        keys = list(zip(atoms.chainName.tolist(), atoms.residIndex.tolist()))
        where = np.array([rows[key] for key in keys], dtype=int)
        pos[name] = np.full((len(rows), 3), np.nan)
        # Written backwards, the first atom of a residue is the one that stays
        pos[name][where[::-1]] = atoms.pos[::-1]

    # Whether residue i and i+1 are joined
    joined = np.linalg.norm(pos["N"][1:] - pos["C"][:-1], axis=1) < PEPTIDE_BOND
    phi = np.full(len(rows), np.nan)
    psi = np.full(len(rows), np.nan)
    phi[1:] = dihedral(pos["C"][:-1], pos["N"][1:], pos["CA"][1:], pos["C"][1:])
    psi[:-1] = dihedral(pos["N"][:-1], pos["CA"][:-1], pos["C"][:-1], pos["N"][1:])
    phi[1:][~joined] = np.nan
    psi[:-1][~joined] = np.nan

    with obj.undo_txn("Ramachandran angles"):
        residues.set_prop("phi", phi)
        residues.set_prop("psi", psi)

    wanted = set(obj.select(selection).residues.keys)
    return [
        {"chain": key[0], "residue": key[1], "phi": angle(phi[i]), "psi": angle(psi[i])}
        for key, i in rows.items()
        if key in wanted and not (np.isnan(phi[i]) and np.isnan(psi[i]))
    ]


def dihedral(a, b, c, d) -> np.ndarray:
    """Torsion angles (degrees) of rows of four points; NaN with a point missing."""
    b1, b2, b3 = b - a, c - b, d - c
    n1, n2 = np.cross(b1, b2), np.cross(b2, b3)
    unit = b2 / np.linalg.norm(b2, axis=1, keepdims=True)
    x = (n1 * n2).sum(axis=1)
    y = (np.cross(n1, n2) * unit).sum(axis=1)
    return np.degrees(np.arctan2(y, x))


def angle(value: float):
    return None if np.isnan(value) else round(float(value), 1)
