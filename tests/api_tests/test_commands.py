"""@cm.command: what the application is told of a function, and how it is called."""

from typing import Literal, Optional

import pytest

import cuemol as cm
from cuemol import commands


@pytest.fixture
def no_commands(monkeypatch):
    monkeypatch.setattr(commands, "_functions", {})


def test_type_hints_say_what_a_command_takes(no_commands, create_scene, mol_1crn_path):
    calls = []

    @cm.command
    def my_analysis(
        ref_mol: cm.MolCoord,
        rend: cm.Renderer,
        color_mode: Literal["a", "b"],
        cutoff: Optional[float],
        load_sel: cm.Selection = "name CA",
    ):
        """What it does."""
        calls.append((ref_mol, rend, color_mode, cutoff, load_sel))

    @cm.command
    def no_hint(x):
        pass

    specs, problems = commands.specs()
    assert problems == ["no_hint: the parameter x has no type hint"]
    (spec,) = specs
    assert spec["description"] == "What it does."
    assert [(p["name"], p["kind"], p["optional"]) for p in spec["params"]] == [
        ("refMolId", "object", False),
        ("rendId", "renderer", False),
        ("colorMode", "enum", False),
        ("cutoff", "real", True),
        ("loadSel", "selection", True),
    ]

    mol = cm.load_file(mol_1crn_path)
    rend = mol.create_renderer("simple")
    args = {"refMolId": mol.uid, "rendId": rend.uid, "colorMode": "b", "loadSel": None}
    commands.call("my_analysis", args, create_scene)
    # What is left out takes the default of the function, or None without one
    assert calls == [(mol, rend, "b", None, "name CA")]
