from cuemol import internal


def test_load_object_command(mol_1crn_path, create_scene):
    mgr = internal.getService("CmdMgr")
    scene = create_scene.wrapped
    args = {
        "target_scene": scene,
        "file_path": str(mol_1crn_path),
        "object_name": "1CRN",
        "file_format": "pdb",
    }
    result = mgr.runCmdArgs("load_object", args)

    assert "result_object" in result
    assert result["result_object"] is not None
    mol = result["result_object"]
    assert internal.isInstanceOf(mol, "Object")
    assert mol.name == "1CRN"

