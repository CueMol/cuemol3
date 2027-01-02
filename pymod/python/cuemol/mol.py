"""Molecules, and groups of their atoms and residues."""

from __future__ import annotations

import contextlib
from typing import Iterator

import numpy as np

from cuemol import internal
from cuemol.renderer import DEFAULT_STYLES, Renderer
from cuemol.scene import Scene

__all__ = ["Atoms", "MolCoord", "Residues", "Trajectory"]


def compile_selection(selection: str, scene_id: int = 0):
    """Compile a selection expression; ValueError when it is not one."""
    sel = internal.createObj("SelCommand")
    if not sel.compile(selection, scene_id):
        raise ValueError(f"invalid selection {selection!r}: {sel.error_msg}")
    return sel


def _to_reals(value, shape: tuple[int, ...]) -> np.ndarray:
    """A new float64 array of the shape; a scalar or a row is repeated."""
    return np.array(np.broadcast_to(value, shape), dtype=np.float64, order="C")


def wrap_mol(wrapped) -> MolCoord:
    """MolCoord or Trajectory of a C++ object."""
    is_traj = internal.isInstanceOf(wrapped, "Trajectory")
    return Trajectory(wrapped) if is_traj else MolCoord(wrapped)


class MolCoord:
    """A molecule."""

    def __init__(self, wrapped):
        self.wrapped = wrapped

    def __repr__(self):
        n = self.wrapped.getAtomSize()
        return f"<{type(self).__name__} {self.name!r}, {n} atoms>"

    def __eq__(self, other):
        return isinstance(other, MolCoord) and self.uid == other.uid

    def __hash__(self):
        return hash(self.uid)

    @property
    def uid(self) -> int:
        return self.wrapped.uid

    @property
    def name(self) -> str:
        return self.wrapped.name

    @property
    def scene(self) -> Scene:
        return Scene(self.wrapped.getScene())

    @property
    def atoms(self) -> Atoms:
        """Every atom."""
        return self.select("*")

    @property
    def residues(self) -> Residues:
        """Every residue."""
        return self.atoms.residues

    def select(self, selection: str) -> Atoms:
        """The atoms a selection expression matches now."""
        sel = compile_selection(selection, self.wrapped.scene_uid)
        return Atoms(self, internal.copyToNDArray(self.wrapped.getSelArray(sel)))

    @property
    def renderers(self) -> list[Renderer]:
        """The renderers that color the atoms of the molecule."""
        uids = [int(u) for u in self.wrapped.rend_uids.split(",") if u]
        rends = [self.wrapped.getRenderer(u) for u in uids]
        return [
            Renderer(r)
            for r in rends
            if hasattr(r, "coloring") and not r.type_name.startswith("*")
        ]

    def create_renderer(
        self, renderer_type: str, selection: str = "*", name: str | None = None
    ) -> Renderer:
        """Draw the molecule (or a part of it) as simple, cartoon, cpk, ..."""
        types = self.wrapped.searchCompatibleRendererNames().split(",")
        if renderer_type not in types:
            raise ValueError(
                f"no renderer type {renderer_type!r}; there are {', '.join(types)}"
            )
        sel = compile_selection(selection, self.wrapped.scene_uid)
        with self.undo_txn(f"Create {renderer_type} renderer"):
            rend = self.wrapped.createRenderer(renderer_type)
            rend.applyStyles(DEFAULT_STYLES.get(renderer_type, "DefaultCPKColoring"))
            rend.name = name or self._unused_renderer_name(renderer_type)
            rend.sel = sel
        return Renderer(rend)

    def _unused_renderer_name(self, renderer_type: str) -> str:
        n = 1
        while self.wrapped.getRendererByName(f"{renderer_type}{n}") is not None:
            n += 1
        return f"{renderer_type}{n}"

    def undo_txn(self, label: str):
        """Scene.undo_txn() of the scene of the molecule."""
        scene = self.wrapped.getScene()
        if scene is None:
            return contextlib.nullcontext()
        return Scene(scene).undo_txn(label)


class Atoms:
    """Some atoms of a molecule, in a fixed order.

    The arrays read from it have one row per atom in that order, and assigning
    an array changes the molecule:

        ca = mol.select("name CA")
        ca.bfac = ca.bfac - ca.bfac.mean()

    It refers to the atoms themselves, so it stays right when others are
    deleted. Using it after one of its own was deleted raises RuntimeError.
    """

    def __init__(self, mol: MolCoord, ids):
        self.mol = mol
        #: atom IDs (int32)
        self.ids = np.array(ids, dtype=np.int32, order="C")

    def __repr__(self):
        return f"<Atoms: {len(self)} of {self.mol.name!r}>"

    def __len__(self):
        return len(self.ids)

    def __getitem__(self, index) -> Atoms:
        """The atoms of a slice, an index array or a boolean mask."""
        return Atoms(self.mol, np.atleast_1d(self.ids[index]))

    def _id_array(self):
        return internal.fromNDArray(self.ids)

    def _get_str(self, name: str) -> np.ndarray:
        data = self.mol.wrapped.getPropStrArrayByID(name, self._id_array())
        text = internal.toNDArray(data).tobytes().decode("utf-8")
        return np.array(text.split("\0")[:-1], dtype=str)

    @property
    def pos(self) -> np.ndarray:
        """Positions in Angstrom, (N, 3)."""
        data = self.mol.wrapped.getCrdArrayByID(self._id_array())
        return internal.toNDArray(data).reshape(-1, 3).astype(np.float64)

    @pos.setter
    def pos(self, value) -> None:
        pos = _to_reals(value, (len(self), 3))
        with self.mol.undo_txn("Move atoms"):
            self.mol.wrapped.setCrdArrayByID(
                self._id_array(), internal.fromNDArray(pos.ravel())
            )

    @property
    def bfac(self) -> np.ndarray:
        return self.get_prop("bfac")

    @bfac.setter
    def bfac(self, value) -> None:
        self.set_prop("bfac", value)

    @property
    def occ(self) -> np.ndarray:
        return self.get_prop("occ")

    @occ.setter
    def occ(self, value) -> None:
        self.set_prop("occ", value)

    @property
    def name(self) -> np.ndarray:
        return self._get_str("name")

    @property
    def element(self) -> np.ndarray:
        return self._get_str("element")

    @property
    def confid(self) -> np.ndarray:
        """Alternate conformation ("" for none)."""
        return self._get_str("confid")

    @property
    def chainName(self) -> np.ndarray:
        return self._get_str("chainName")

    @property
    def residName(self) -> np.ndarray:
        return self._get_str("residName")

    @property
    def residIndex(self) -> np.ndarray:
        """Residue number with the insertion code, as strings ("10", "10A")."""
        return self._get_str("residIndex")

    def get_prop(self, name: str) -> np.ndarray:
        """bfac, occ or an atom property. NaN for the atoms without it."""
        data = self.mol.wrapped.getPropArrayByID(name, self._id_array())
        return internal.copyToNDArray(data)

    def set_prop(self, name: str, values) -> None:
        """Set bfac, occ or an atom property of any name to real numbers.

        The property is saved with the scene and can be used for coloring
        (Renderer.color_by). NaN leaves an atom without a value.
        """
        vals = _to_reals(values, (len(self),))
        with self.mol.undo_txn(f"Set {name}"):
            self.mol.wrapped.setPropArrayByID(
                name, self._id_array(), internal.fromNDArray(vals)
            )

    @property
    def residues(self) -> Residues:
        """The residues the atoms belong to."""
        return Residues(self)


class Residues:
    """The residues of some atoms, in the order the atoms come in."""

    def __init__(self, atoms: Atoms):
        self.mol = atoms.mol
        rows: dict[tuple[str, str], int] = {}
        pairs = zip(atoms.chainName.tolist(), atoms.residIndex.tolist())
        #: for each of the atoms, the row of its residue
        self.rows = np.array(
            [rows.setdefault(key, len(rows)) for key in pairs], dtype=np.intp
        )
        #: (chain name, residue number) of each residue
        self.keys = list(rows)

    def __repr__(self):
        return f"<Residues: {len(self)} of {self.mol.name!r}>"

    def __len__(self):
        return len(self.keys)

    @property
    def chainName(self) -> np.ndarray:
        return np.array([chain for chain, _ in self.keys], dtype=str)

    @property
    def residIndex(self) -> np.ndarray:
        return np.array([index for _, index in self.keys], dtype=str)

    def mean(self, atom_values) -> np.ndarray:
        """Mean over each residue of one value per atom (of the Atoms this is from)."""
        vals = np.asarray(atom_values, dtype=np.float64)
        if vals.shape != self.rows.shape:
            raise ValueError(f"{vals.shape} values for {len(self.rows)} atoms")
        n = len(self)
        return np.bincount(self.rows, vals, n) / np.bincount(self.rows, minlength=n)

    def set_prop(self, name: str, values) -> None:
        """Give every atom of each residue the value of the residue.

        Every atom of the molecule in the residue, not only those this was
        made from: a cartoon takes its color from one atom, a surface from all.
        """
        vals = np.broadcast_to(np.asarray(values, dtype=np.float64), (len(self),))
        rows = {key: row for row, key in enumerate(self.keys)}
        atoms = self.mol.atoms
        pairs = zip(atoms.chainName.tolist(), atoms.residIndex.tolist())
        atom_rows = np.array([rows.get(key, -1) for key in pairs], dtype=np.intp)
        mask = atom_rows >= 0
        atoms[mask].set_prop(name, vals[atom_rows[mask]])


class Trajectory(MolCoord):
    """A molecule with the frames of a simulation (see load_trajectory)."""

    @property
    def nframe(self) -> int:
        """Number of frames."""
        return self.wrapped.nframe

    @property
    def frame(self) -> int:
        """The frame shown. Atoms.pos gives the positions in it."""
        return self.wrapped.frame

    @frame.setter
    def frame(self, value: int) -> None:
        if not 0 <= value < self.nframe:
            raise IndexError(f"frame {value} of {self.nframe}")
        self.wrapped.frame = int(value)

    def iter_pos(
        self, atoms: Atoms, start: int = 0, stop: int | None = None, step: int = 1
    ) -> Iterator[np.ndarray]:
        """Positions (N, 3) of the atoms in each frame, without showing it."""
        if atoms.mol != self:
            raise ValueError("the atoms are of another molecule")
        for frame in range(self.nframe)[start:stop:step]:
            data = self.wrapped.getFrameCrdArrayByID(frame, atoms._id_array())
            yield internal.toNDArray(data).reshape(-1, 3).astype(np.float64)
