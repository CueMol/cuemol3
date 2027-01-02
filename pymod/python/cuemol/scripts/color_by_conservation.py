"""Color a chain by how conserved each residue is among related sequences."""

from __future__ import annotations

import numpy as np

import cuemol as cm

ONE_LETTER = {
    "ALA": "A", "ARG": "R", "ASN": "N", "ASP": "D", "CYS": "C", "GLN": "Q",
    "GLU": "E", "GLY": "G", "HIS": "H", "ILE": "I", "LEU": "L", "LYS": "K",
    "MET": "M", "PHE": "F", "PRO": "P", "SER": "S", "THR": "T", "TRP": "W",
    "TYR": "Y", "VAL": "V", "MSE": "M",
}  # fmt: skip
GAPS = "-."


@cm.command
def color_by_conservation(
    obj: cm.MolCoord, path: cm.FilePath, chain: str = "A", color: bool = True
) -> np.ndarray:
    """Color a chain by the conservation in a sequence alignment.

    `path` is an alignment in FASTA format (every sequence of the same
    length, gaps as "-"), whose first sequence is that of the chain. It may
    be longer than what the structure has: the two are aligned. The
    conservation of a column is 1 when every sequence has the same residue
    and 0 when all twenty are equally frequent. It stays on the atoms as the
    property "conservation", and colors the molecule unless `color` is False
    (conserved red, variable white). Returns one value per residue of the
    chain (NaN without a column).
    """
    alignment = read_fasta(path)
    scores = column_conservation(alignment)
    # The columns the first sequence has a residue in
    columns = [i for i, c in enumerate(alignment[0]) if c not in GAPS]
    query = "".join(alignment[0][i] for i in columns).upper()

    residues = obj.select(f"chain {chain} and name CA").residues
    if len(residues) == 0:
        raise ValueError(f"{obj.name} has no chain {chain}")
    names = obj.select(f"chain {chain} and name CA").residName
    sequence = "".join(ONE_LETTER.get(name, "X") for name in names)
    pairs = align(sequence, query)
    same = sum(sequence[i] == query[j] for i, j in pairs)
    if same < len(sequence) / 2:
        raise ValueError(f"the first sequence of {path} is not that of chain {chain}")

    result = np.full(len(residues), np.nan)
    for i, j in pairs:
        result[i] = scores[columns[j]]
    with obj.undo_txn("Color by conservation"):
        residues.set_prop("conservation", result)
        if color:
            for rend in obj.renderers:
                rend.color_by("conservation", 0.0, 1.0, ("white", "red"))
    return result


def read_fasta(path: str) -> list[str]:
    sequences: list[str] = []
    with open(path, encoding="utf-8-sig") as f:
        for line in f:
            line = line.strip()
            if line.startswith(">"):
                sequences.append("")
            elif line and sequences:
                sequences[-1] += line
    if not sequences or len({len(s) for s in sequences}) != 1:
        raise ValueError(f"{path} is not an alignment in FASTA format")
    return sequences


def column_conservation(alignment: list[str]) -> np.ndarray:
    """1 - (entropy / the largest entropy of twenty residues), per column."""
    letters = np.array([list(s.upper()) for s in alignment])
    scores = np.zeros(letters.shape[1])
    for i, column in enumerate(letters.T):
        _, counts = np.unique(column[~np.isin(column, list(GAPS))], return_counts=True)
        if len(counts):
            freq = counts / counts.sum()
            scores[i] = 1 + (freq * np.log(freq)).sum() / np.log(20)
    return scores


def align(a: str, b: str) -> list[tuple[int, int]]:
    """Pairs (i, j) of the best global alignment of a and b (Needleman-Wunsch)."""
    match, mismatch, gap = 2, -1, -1
    score = np.zeros((len(a) + 1, len(b) + 1))
    score[:, 0] = gap * np.arange(len(a) + 1)
    score[0, :] = gap * np.arange(len(b) + 1)
    for i in range(1, len(a) + 1):
        for j in range(1, len(b) + 1):
            diagonal = match if a[i - 1] == b[j - 1] else mismatch
            score[i, j] = max(
                score[i - 1, j - 1] + diagonal,
                score[i - 1, j] + gap,
                score[i, j - 1] + gap,
            )
    pairs = []
    i, j = len(a), len(b)
    while i > 0 and j > 0:
        diagonal = match if a[i - 1] == b[j - 1] else mismatch
        if score[i, j] == score[i - 1, j - 1] + diagonal:
            pairs.append((i - 1, j - 1))
            i, j = i - 1, j - 1
        elif score[i, j] == score[i - 1, j] + gap:
            i -= 1
        else:
            j -= 1
    return pairs[::-1]
