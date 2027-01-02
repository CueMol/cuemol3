"""The bundled scripts give the right numbers on inputs with a known answer."""

import struct

import numpy as np
import pytest

import cuemol as cm
from cuemol.scripts import color_by_file, displacement, rmsf


def test_color_by_file(create_scene, mol_1crn_path, tmp_path):
    mol = cm.load_file(mol_1crn_path)
    rend = mol.create_renderer("cartoon")
    path = tmp_path / "values.csv"
    path.write_text("chain,residue,value\nA,2,0.5\nA,4,1.5\nB,1,9\n")

    values = color_by_file(mol, str(path))
    assert values[1] == 0.5 and values[3] == 1.5
    assert np.isnan(np.delete(values, [1, 3])).all()
    assert rend.wrapped.coloring.propname == "value"
    # the values and the colors are one step
    mol.scene.undo()
    with pytest.raises(RuntimeError, match="no atom has"):
        mol.atoms.get_prop("value")


def test_displacement(create_scene, mol_1crn_path):
    ref = cm.load_file(mol_1crn_path, name="ref")
    mol = cm.load_file(mol_1crn_path, name="moved")
    moved = mol.select("resi 3")
    moved.pos = moved.pos + [0.0, 3.0, 4.0]

    dist = displacement(mol, ref)
    assert dist[2] == pytest.approx(5.0, abs=1e-4)
    np.testing.assert_allclose(np.delete(dist, 2), 0.0, atol=1e-6)


def write_gro(path, pos, resn):
    with open(path, "w") as f:
        f.write(f"test\n{len(pos):5d}\n")
        for i, p in enumerate(pos / 10):
            f.write(f"{i + 1:5d}{resn[i]:<5s}{'CA':>5s}{i + 1:5d}")
            f.write("".join(f"{v:8.3f}" for v in p) + "\n")
        f.write("   5.0   5.0   5.0\n")


def write_dcd(path, frames):
    def record(data):
        return struct.pack("=i", len(data)) + data + struct.pack("=i", len(data))

    header = [0] * 20
    header[0] = len(frames)
    with open(path, "wb") as f:
        f.write(record(b"CORD" + struct.pack("=20i", *header)))
        f.write(record(b"test"))
        f.write(record(struct.pack("=i", len(frames[0]))))
        for frame in frames:
            for axis in range(3):
                f.write(record(frame[:, axis].astype("f4").tobytes()))


def test_rmsf_ignores_the_motion_of_the_whole_and_survives_a_save(
    create_scene, tmp_path
):
    # 30 atoms that turn and drift as one; atom 7 also shakes by +-0.5 A.
    # Every third atom is water, left out by load_sel.
    rng = np.random.default_rng(1)
    base = rng.uniform(-15, 15, (45, 3))
    water = np.arange(45) % 3 == 2
    resn = np.where(water, "SOL", "ALA")
    shaking = np.flatnonzero(~water)[7]
    frames = []
    for i in range(20):
        pos = base.copy()
        pos[shaking, 0] += 0.5 if i % 2 else -0.5
        a = 0.3 * i
        rot = [[np.cos(a), -np.sin(a), 0], [np.sin(a), np.cos(a), 0], [0, 0, 1]]
        pos = pos @ np.array(rot) + [i, 0, 0]
        pos[water] = rng.uniform(-15, 15, (water.sum(), 3))
        frames.append(pos)
    write_gro(tmp_path / "a.gro", base, resn)
    write_dcd(tmp_path / "a.dcd", frames)

    traj = cm.load_trajectory(
        tmp_path / "a.gro", tmp_path / "a.dcd", load_sel="!resn SOL"
    )
    assert traj.nframe == 20 and len(traj.atoms) == 30
    result = rmsf(traj)
    assert traj.frame == 0
    assert result[7] == pytest.approx(0.5, abs=0.05)
    assert np.delete(result, 7).max() < 0.05

    traj.scene.save(tmp_path / "a.qsc")
    traj2 = cm.load_scene(tmp_path / "a.qsc").molecules[0]
    assert traj2.nframe == 20
    np.testing.assert_allclose(traj2.atoms.get_prop("rmsf"), result, atol=1e-6)
    np.testing.assert_allclose(rmsf(traj2), result, atol=1e-6)
