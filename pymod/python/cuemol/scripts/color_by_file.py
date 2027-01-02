"""Color a molecule by one value per residue from a CSV file."""

from __future__ import annotations

import csv

import numpy as np

import cuemol as cm


@cm.command
def color_by_file(
    obj: cm.MolCoord, path: cm.FilePath, prop: str = "value"
) -> np.ndarray:
    """Color a molecule by the values of a CSV file.

    The file has the columns chain, residue number and value:

        chain,residue,value
        A,10,0.53
        A,10A,0.71

    A first line that is not data is taken as a heading. Residues without a
    value get the default color of the renderer. The values stay on the atoms as the property
    `prop`. Returns one value per residue of the molecule (NaN for none).
    """
    values = read_values(path)
    residues = obj.residues
    result = np.array([values.get(key, np.nan) for key in residues.keys])
    if np.isnan(result).all():
        raise ValueError(f"no residue of {path} is in {obj.name}")

    with obj.undo_txn(f"Color by {path}"):
        residues.set_prop(prop, result)
        for rend in obj.renderers:
            rend.color_by(prop)
    return result


def read_values(path: str) -> dict[tuple[str, str], float]:
    values = {}
    with open(path, newline="", encoding="utf-8-sig") as f:
        for i, row in enumerate(csv.reader(f)):
            if not row:
                continue
            try:
                chain, residue, value = (cell.strip() for cell in row[:3])
                values[chain, residue] = float(value)
            except ValueError:
                if i > 0:
                    raise ValueError(f"{path}, line {i + 1}: {row}") from None
    return values
