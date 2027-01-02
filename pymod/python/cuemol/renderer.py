"""Renderers."""

from __future__ import annotations

from cuemol import internal

__all__ = ["Renderer"]

# Styles of a new renderer (getDefaultStyleName.ts of tritium)
DEFAULT_STYLES = {
    "tracestick": "DefaultTraceStick,DefaultHSCPaint",
    "tube": "DefaultHSCPaint",
    "spline": "DefaultHSCPaint",
    "ribbon": "DefaultRibbon,DefaultHSCPaint",
    "cartoon": "DefaultCartoon,DefaultHSCPaint",
    "nucl": "DefaultNucl",
    "anisou": "DefaultAnIsoU,DefaultCPKColoring",
    "ballstick": "DefaultBallStick,DefaultCPKColoring",
    "cpk": "DefaultCPK,DefaultCPKColoring",
}


class Renderer:
    """One way a molecule is drawn."""

    def __init__(self, wrapped):
        self.wrapped = wrapped

    def __repr__(self):
        return f"<Renderer {self.name!r} ({self.type_name})>"

    def __eq__(self, other):
        return isinstance(other, Renderer) and self.uid == other.uid

    def __hash__(self):
        return hash(self.uid)

    @property
    def uid(self) -> int:
        return self.wrapped.uid

    @property
    def type_name(self) -> str:
        return self.wrapped.type_name

    @property
    def name(self) -> str:
        return self.wrapped.name

    @property
    def mol(self):
        """The molecule it draws."""
        from cuemol.mol import wrap_mol

        return wrap_mol(self.wrapped.getClientObj())

    def color_by(
        self,
        prop: str,
        low: float | None = None,
        high: float | None = None,
        colors: tuple[str, str] = ("blue", "red"),
    ) -> None:
        """Color by bfac, occ or an atom property set with set_prop().

        The colors run from colors[0] at `low` to colors[1] at `high`; without
        the two, the range of the molecule's values is used. Atoms without a
        value keep the default color of the renderer.
        """
        if (low is None) != (high is None):
            raise ValueError("give both low and high, or neither")
        mol = self.mol
        if prop in ("bfac", "occ"):
            coloring = internal.createObj("BfacColoring")
            coloring.mode = prop
        elif mol.wrapped.hasNumericAtomProp(prop):
            coloring = internal.createObj("AtomPropColoring")
            coloring.propname = prop
        else:
            raise ValueError(f"no atom has a numeric property {prop!r}")
        scene_id = self.wrapped.scene_uid
        style = internal.getService("StyleManager")
        coloring.lowcol = style.compileColor(colors[0], scene_id)
        coloring.highcol = style.compileColor(colors[1], scene_id)
        if low is None:
            coloring.auto = "mol"
        else:
            coloring.auto = "none"
            coloring.lowpar = float(low)
            coloring.highpar = float(high)
        with mol.undo_txn(f"Color by {prop}"):
            self.wrapped.coloring = coloring
