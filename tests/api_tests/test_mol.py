"""The public API on a molecule: arrays in and out, undo, coloring, saving."""

import numpy as np
import pytest

import cuemol as cm
from cuemol import internal


@pytest.fixture
def mol(create_scene, mol_1crn_path):
    return cm.load_file(mol_1crn_path, name="crambin")


def test_arrays_describe_the_selected_atoms(mol):
    ca = mol.select("name CA")
    assert len(ca) == len(ca.residues) == 46
    assert set(ca.name) == {"CA"} and set(ca.chainName) == {"A"}
    assert ca.residName[0] == "THR" and ca.residIndex[-1] == "46"
    # first CA of 1CRN.pdb
    np.testing.assert_allclose(ca.pos[0], [16.967, 12.784, 4.338], atol=1e-4)
    assert ca[ca.residName == "CYS"].pos.shape == (6, 3)
    with pytest.raises(ValueError, match="invalid selection"):
        mol.select("name (")


def test_edits_are_undo_steps_and_join_in_a_txn(mol):
    ca = mol.select("name CA")
    pos, bfac = ca.pos, ca.bfac

    ca.pos = pos + [1.0, 0.0, 0.0]
    np.testing.assert_allclose(ca.pos - pos, [[1.0, 0.0, 0.0]] * 46, atol=1e-5)
    mol.scene.undo()
    np.testing.assert_array_equal(ca.pos, pos)

    with mol.undo_txn("both"):
        ca.bfac = 0
        ca.occ = 0.5
    mol.scene.undo()
    np.testing.assert_array_equal(ca.bfac, bfac)
    assert (ca.occ == 1).all()

    # an error takes back what the block did, and is not swallowed
    with pytest.raises(ZeroDivisionError):
        with mol.undo_txn("fails"):
            ca.bfac = 0
            1 / 0
    np.testing.assert_array_equal(ca.bfac, bfac)


def test_atoms_stay_the_same_atoms_when_others_are_deleted(mol):
    last = mol.select("resi 46")
    first = mol.select("resi 1")
    pos = last.pos
    mol.wrapped.deleteAtoms(first_sel(mol))
    np.testing.assert_array_equal(last.pos, pos)
    with pytest.raises(RuntimeError, match="not in the molecule"):
        first.pos


def first_sel(mol):
    from cuemol.mol import compile_selection

    return compile_selection("resi 1", mol.scene.uid)


def test_residue_values_color_the_molecule_and_are_saved(mol, tmp_path):
    rend = mol.create_renderer("cartoon")
    ca = mol.select("name CA and resi 1:10")
    ca.residues.set_prop("disp", np.arange(10.0))
    rend.color_by("disp", low=0, high=9)
    assert rend.wrapped.coloring.propname == "disp"
    with pytest.raises(ValueError, match="no atom has"):
        rend.color_by("dips")

    mol.scene.save(tmp_path / "a.qsc")
    mol2 = cm.load_scene(tmp_path / "a.qsc").get_molecule("crambin")
    values = mol2.select("name CB").get_prop("disp")
    assert np.nanmax(values) == 9.0
    assert np.isnan(mol2.select("resi 11:46").get_prop("disp")).all()
    assert mol2.renderers[0].wrapped.coloring.highpar == 9.0

    # a file cut short opens without the lost part, and says so
    data = (tmp_path / "a.qsc").read_bytes()
    (tmp_path / "cut.qsc").write_bytes(data[: len(data) * 2 // 3])
    with pytest.warns(UserWarning, match="cut.qsc"):
        cm.load_scene(tmp_path / "cut.qsc")

    # a file that is no scene leaves the current scene as it was
    current = cm.current_scene()
    (tmp_path / "bad.qsc").write_text("not a scene")
    with pytest.raises(RuntimeError):
        cm.load_scene(tmp_path / "bad.qsc")
    assert cm.current_scene() == current
    # ... and says why also when there was none
    internal.getService("SceneManager").destroyAllScenes()
    with pytest.raises(RuntimeError) as e:
        cm.load_scene(tmp_path / "bad.qsc")
    assert "scene ID" not in str(e.value)
