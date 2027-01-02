# Writing your own analysis in Python

The CueMol build with Python (the installer with `-py` in its name) lets you add commands of your own: a
Python function in a file becomes a command of the console, with completion and help, and a tool of the AI
agent. This page goes from one line at the console to such a command.

## 1. Try Python at the console

`py` runs one line of Python. The package is there as `cm`, NumPy as `np`, and the names you set stay.

```
load 1crn.pdb, rendererType=cartoon
py mol = cm.current_scene().get_molecule("1crn")
py ca = mol.select("name CA")
py ca.bfac.mean()
py ca.pos.shape
```

- `mol.select(...)` gives `Atoms`. What you read from it is a NumPy array with one row per atom: `pos`
  (N x 3), `bfac`, `occ`, `name`, `element`, `chainName`, `residName`, `residIndex`.
- Assigning changes the molecule, and is one undo step: `py ca.bfac = ca.bfac - ca.bfac.mean()`.
- `;` ends a console line, so two Python statements go on two lines, or in a file.

## 2. Run a file

Longer code goes in a file, which `run` (or `@file.py`) runs. It works on the scene you are looking at, and all of it is one undo step; when
it fails, what it did is taken back and the traceback is shown.

```python
# ~/work/center.py
import cuemol as cm

mol = cm.current_scene().molecules[0]
atoms = mol.atoms
atoms.pos = atoms.pos - atoms.pos.mean(axis=0)
print("moved", len(atoms), "atoms")
```

```
run ~/work/center.py
```

## 3. Make it a command

Put a file in the folder `~/.cuemol/scripts/` (make the folder if it is not there), and mark a function
with `@cm.command`:

```python
# ~/.cuemol/scripts/contacts.py
import numpy as np

import cuemol as cm


@cm.command
def count_contacts(obj: cm.MolCoord, selection: cm.Selection = "name CA", cutoff: float = 8.0):
    """Count the atoms near each residue, and color by the count.

    The atoms of `selection` within `cutoff` Angstrom are counted.
    """
    atoms = obj.select(selection)
    pos = atoms.pos
    dist = np.linalg.norm(pos[:, None, :] - pos[None, :, :], axis=2)
    counts = (dist < cutoff).sum(axis=1) - 1

    residues = atoms.residues
    per_residue = residues.mean(counts)
    residues.set_prop("contacts", per_residue)
    for rend in obj.renderers:
        rend.color_by("contacts")
    return per_residue
```

The scripts are run when CueMol starts. After a change, run them again without restarting:

```
reload_python_scripts
count_contacts 1crn
count_contacts 1crn, cutoff=10
help count_contacts
```

- **The type hints say what the command takes.** `cm.MolCoord`, `cm.Trajectory` and `cm.Renderer` are
  named at the console by their names (`1crn`, `1crn/cartoon1`); `cm.Selection` is a selection expression
  and `cm.FilePath` a file; `bool`, `int`, `float`, `str` and `Literal["a", "b"]` are what they say. A
  parameter without a hint makes the function no command, and the reason is told by
  `reload_python_scripts`.
- **A parameter with a default may be left out.**
- **The docstring is the help**, and what the AI agent reads to decide when to use the command: say what
  it does in the first sentence.
- **What the function returns is printed**, and goes back to the AI agent. Arrays are fine. A list of
  dicts with the same keys is shown as a table, one row each (`interface_residues` and `ramachandran` do
  this).
- **Values on atoms** (`set_prop`) are saved with the scene, and any renderer can be colored by them
  (`color_by`). `residues.set_prop` gives the value to every atom of the residue, so that a cartoon and a
  surface both get it.
- A file whose name starts with `_` is not run by itself: put what several scripts share there, and
  `import` it.
- A script that fails does not stop CueMol or the other scripts.

## 4. Start from a bundled script

The bundled commands (`help python`) are written the same way, with nothing you cannot use yourself.
`copy_python_script` puts one in your folder, where your copy is used in place of the bundled one:

```
copy_python_script rmsf
```

Edit `~/.cuemol/scripts/rmsf.py`, then `reload_python_scripts`. Delete the file to get the bundled one back.

| Script | What it shows |
|---|---|
| `color_by_file` | values from a CSV file onto residues, and coloring by them |
| `displacement` | matching the atoms of two molecules, and array arithmetic |
| `rmsf` | going through the frames of a trajectory |
| `interface_residues` | distances between two sets of atoms, and a table as the result |
| `ramachandran` | atoms of neighbouring residues, and torsion angles |
| `color_by_conservation` | reading a sequence alignment and matching it to the residues |

## 5. Things to know

- Python runs where the drawing does: the window does not respond during a long calculation, and it
  cannot be stopped.
- The Python is the one inside CueMol (`py import sys; sys.version` tells its version), with NumPy. A
  package your scripts need goes in `~/.cuemol/site-packages/`: install it there with a Python of the
  same version, `python3 -m pip install --target ~/.cuemol/site-packages <package>`. A package that
  needs another NumPy than the one inside will not work.
- Scripts are only run from your folder and when you ask; a scene file never runs Python.
- The same package works in a Python of your own (the `cuemol` module), where `@cm.command` changes
  nothing: a script can be developed there and dropped into the folder.
