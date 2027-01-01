/**
 * @file worker/integration/opMatrix.ts
 * @description One call of every op, for `ops.itest.ts`: what the scene must
 * hold first and the smallest arguments the op takes.
 *
 * A new op gets a row here (`ops.itest.ts` fails until it has one), or a
 * line in `NOT_RUN` saying why the engine alone cannot run it. The test only
 * checks that the call succeeds: that the op's arguments reach a service and
 * the C++ library accepts them. What the op computes is for unit tests.
 *
 * Every row runs in a scene of its own, so a row may delete or replace
 * whatever it likes.
 */
import { writeFileSync } from 'node:fs'

/** What a row's scene holds before `pre` and the op run. */
export type Base =
  /** Nothing. */
  | 'empty'
  /** Crambin as `1CRN`, drawn by a `simple` renderer `lines`. */
  | 'mol'
  /** `mol`, and a second copy of crambin as `ref`. */
  | 'mols'
  /** A small density map `map`, drawn by a `contour` renderer `mesh`. */
  | 'map'
  /** A scene the stand-in window shows in a tab (for the scene-tab ops). */
  | 'tab'

/** What a row can refer to, once its scene is ready. */
export interface Fixture {
  sceneId: number
  /** The uid of the object or renderer with this name. */
  id(name: string): number
  /** A path in the test's temporary directory. */
  tmp(name: string): string
  /** The files of the repository's `tests/test_data`. */
  data(name: string): string
  /** Run another op first, for a row that needs what it returns. */
  run(op: string, input: Record<string, unknown>): Promise<{ ok: boolean; data?: unknown }>
}

export interface Row {
  op: string
  base: Base
  /** Native console lines to run first (`$tmp` and `$data` are the two directories). */
  pre?: string
  args: (f: Fixture) => Record<string, unknown> | Promise<Record<string, unknown>>
}

/** Why an op is not run. */
export type Reason =
  /** It downloads from a server. */
  | 'network'
  /** It reads the drawn image, which needs a GL context. */
  | 'gl'
  /** It runs another program (APBS, a ray tracer in its own process). */
  | 'external'

export const NOT_RUN: Record<string, Reason> = {
  fetch_pdb: 'network',
  fetch_url: 'network',
  fetch_entry: 'network',
  fetch_map: 'network',
  fetch_emdb: 'network',
  fetch_map_url: 'network',
  capture_view: 'gl',
  export_image: 'gl',
  render_image: 'external',
  calc_elepot: 'external',
}

const MOL = (f: Fixture) => ({ objId: f.id('1CRN') })
const LINES = (f: Fixture) => ({ rendId: f.id('lines') })
const LINES_NODE = (f: Fixture) => ({ nodeId: f.id('lines'), nodeType: 'renderer' })
const IDENTITY = '1 0 0 0  0 1 0 0  0 0 1 0  0 0 0 1'
const CA = (resid: string) => ({ chain: 'A', resid, atomName: 'CA' })
const TUBE = 'create_renderer 1CRN, tube, tube'
const WIDTHS = `${TUBE}\nadd_scalar_paint 1CRN/tube, resi 1:10, 1`
const PAINTED = 'set_renderer_coloring 1CRN/lines, paint-type-paint\nadd_paint 1CRN/lines, resi 1:10, red\nadd_paint 1CRN/lines, resi 11:20, blue'
const SPIN = 'add_anim spin, spin1\nadd_anim wait, wait1'
const STYLES = 'create_style_set mine\ndefine_color mycol, #ff0000, mine\ndefine_selection mysel, resi 1:5, mine'
const SURFACE = 'create_surface 1CRN, *, surf'
const SKIN = `${SURFACE}\ncreate_renderer surf, molsurf, skin`
const MEASURED = (f: Fixture) => ({ ...MOL(f), selections: 'resi 1 & name CA; resi 10 & name CA', label: 'measure' })
/** A style the `lines` renderer can take, from the op that lists them. */
async function firstStyle(f: Fixture): Promise<string> {
  const listed = (await f.run('list_renderer_styles', LINES(f))).data as { typeStyles: { name: string }[] }
  return listed.typeStyles[0].name
}
const WATER = (f: Fixture) => ({ topology: f.data('water.prmtop'), paths: [f.data('water.dcd'), f.data('water.inpcrd')] })
/** Open a water as a trajectory of two blocks, for a row that needs one. */
async function waterTraj(f: Fixture): Promise<{ objId: number }> {
  await f.run('load_trajectory', { ...WATER(f), name: 'water' })
  return { objId: f.id('water') }
}
const MORPH = 'convert_to_morph 1CRN\nadd_morph_frame 1CRN, $data/1crn_af2_1.pdb'

export const ROWS: Row[] = [
  // --- Scene tabs (answered by the stand-in window) ---
  { op: 'list_scenes', base: 'tab', args: () => ({}) },
  { op: 'create_scene', base: 'tab', args: () => ({ name: 'made' }) },
  { op: 'switch_scene', base: 'tab', args: (f) => ({ sceneId: f.sceneId }) },
  { op: 'close_scene', base: 'tab', args: (f) => ({ sceneId: f.sceneId, discardChanges: true }) },

  // --- Scene, view and undo ---
  { op: 'get_scene_state', base: 'mol', args: () => ({}) },
  { op: 'clear_undo', base: 'mol', args: () => ({}) },
  { op: 'set_projection', base: 'empty', args: () => ({ perspective: true }) },
  { op: 'pan_view', base: 'empty', args: () => ({ dx: 1, dy: 0 }) },
  { op: 'rotate_view', base: 'empty', args: () => ({ axis: 'y', angle: 10 }) },
  { op: 'set_view', base: 'empty', args: () => ({ zoom: 50, center: [1, 2, 3] }) },
  { op: 'orient_view', base: 'mol', args: (f) => ({ ...MOL(f), selection: '*' }) },
  { op: 'focus_node', base: 'mol', args: (f) => ({ nodeId: f.id('1CRN'), nodeType: 'object' }) },
  { op: 'focus_nodes', base: 'mol', args: (f) => ({ nodeIds: [f.id('1CRN')] }) },
  { op: 'focus_selection', base: 'mol', args: (f) => ({ ...MOL(f), selection: 'resi 1:10' }) },
  { op: 'set_render_settings', base: 'empty', args: () => ({ settings: 'width=800; height=600' }) },

  // --- Properties ---
  { op: 'list_node_props', base: 'mol', args: (f) => ({ nodeType: 'renderer', nodeId: f.id('lines') }) },
  { op: 'set_node_prop', base: 'mol', args: (f) => ({ nodeType: 'renderer', nodeId: f.id('lines'), prop: 'width', value: '2.5' }) },
  { op: 'get_prop', base: 'mol', args: () => ({ path: '1CRN/lines.width' }) },
  { op: 'set_prop', base: 'mol', args: () => ({ path: '1CRN/lines.width', value: '2.5' }) },
  { op: 'reset_prop', base: 'mol', pre: 'set_prop 1CRN/lines.width, 2.5', args: () => ({ path: '1CRN/lines.width' }) },

  // --- Files ---
  { op: 'load_file', base: 'empty', args: (f) => ({ path: f.data('1CRN.pdb') }) },
  { op: 'load_pdb', base: 'empty', args: (f) => ({ path: f.data('1CRN.pdb') }) },
  { op: 'load_mmcif', base: 'empty', args: (f) => ({ path: f.data('1crn.cif') }) },
  { op: 'load_ccp4', base: 'empty', args: (f) => ({ path: writeCcp4(f.tmp('synth.ccp4')) }) },
  { op: 'load_psf', base: 'empty', args: (f) => ({ path: f.data('water.psf'), coordFile: f.data('water.coor') }) },
  { op: 'load_mtz', base: 'empty', args: (f) => ({ path: writeMtz(f.tmp('coeffs.mtz')) }) },
  { op: 'load_amber', base: 'empty', args: (f) => ({ path: f.data('water.prmtop'), coordFile: f.data('water.inpcrd') }) },
  { op: 'load_msms', base: 'empty', args: (f) => ({ path: f.data('tetrahedron.face') }) },
  { op: 'save_scene', base: 'mol', args: (f) => ({ path: f.tmp('saved.qsc'), embedAll: true }) },
  { op: 'save_object', base: 'mol', args: (f) => ({ ...MOL(f), fileName: f.tmp('saved.pdb') }) },
  { op: 'export_scene', base: 'mol', args: (f) => ({ path: f.tmp('exported.pov'), format: 'pov' }) },

  // --- Nodes ---
  { op: 'list_renderer_types', base: 'mol', args: MOL },
  { op: 'create_renderer', base: 'mol', args: (f) => ({ ...MOL(f), rendererType: 'ballstick', name: 'sticks' }) },
  { op: 'create_preset_renderer', base: 'mol', args: (f) => ({ ...MOL(f), preset: 'DefaultPymRendPreset', name: 'preset' }) },
  { op: 'create_group', base: 'mol', args: (f) => ({ ...MOL(f), name: 'grp' }) },
  { op: 'set_renderer_type', base: 'mol', args: (f) => ({ ...LINES(f), rendererType: 'ballstick' }) },
  { op: 'set_renderer_selection', base: 'mol', args: (f) => ({ ...LINES(f), selection: 'resi 1:10' }) },
  { op: 'set_visible', base: 'mol', args: (f) => ({ ...LINES_NODE(f), visible: false }) },
  { op: 'rename_node', base: 'mol', args: (f) => ({ ...LINES_NODE(f), name: 'renamed' }) },
  { op: 'move_node', base: 'mol', pre: 'create_renderer 1CRN, ballstick, sticks', args: (f) => ({ ...LINES_NODE(f), end: 'bottom' }) },
  { op: 'copy_node', base: 'mol', args: LINES_NODE },
  {
    op: 'paste_node',
    base: 'mol',
    args: async (f) => {
      const copied = (await f.run('copy_node', LINES_NODE(f))).data as { xml: string }
      return { kind: 'renderer', form: 'single', xml: copied.xml, target: f.id('1CRN'), targetType: 'object' }
    },
  },
  { op: 'delete_node', base: 'mol', args: LINES_NODE },
  { op: 'clip_renderer', base: 'mol', args: (f) => ({ ...LINES(f), normal: [0, 0, 1], point: [0, 0, 0] }) },
  { op: 'remove_clip_plane', base: 'mol', pre: 'clip_renderer 1CRN/lines, 0 0 1, 0 0 0', args: LINES },

  // --- Renderer styles and coloring ---
  { op: 'list_renderer_styles', base: 'mol', args: LINES },
  { op: 'apply_renderer_style', base: 'mol', args: async (f) => ({ ...LINES(f), style: await firstStyle(f) }) },
  { op: 'set_renderer_styles', base: 'mol', args: async (f) => ({ ...LINES(f), styles: await firstStyle(f) }) },
  { op: 'list_coloring_styles', base: 'empty', args: () => ({}) },
  { op: 'set_renderer_coloring', base: 'mol', args: (f) => ({ ...LINES_NODE(f), mode: 'paint-type-bfac' }) },
  { op: 'set_coloring_prop', base: 'mol', pre: 'set_renderer_coloring 1CRN/lines, paint-type-cpk', args: (f) => ({ ...LINES_NODE(f), prop: 'col_C', value: 'red' }) },
  { op: 'set_default_color', base: 'mol', pre: 'set_renderer_coloring 1CRN/lines, paint-type-paint', args: (f) => ({ ...LINES_NODE(f), color: 'red' }) },
  { op: 'list_paint', base: 'mol', pre: PAINTED, args: LINES_NODE },
  { op: 'add_paint', base: 'mol', pre: PAINTED, args: (f) => ({ ...LINES_NODE(f), selection: 'resi 21:30', color: 'green' }) },
  { op: 'add_paint_at', base: 'mol', pre: PAINTED, args: (f) => ({ ...LINES_NODE(f), selection: 'resi 21:30', color: 'green', at: 1 }) },
  { op: 'set_paint', base: 'mol', pre: PAINTED, args: (f) => ({ ...LINES_NODE(f), number: 1, color: 'yellow' }) },
  { op: 'move_paint', base: 'mol', pre: PAINTED, args: (f) => ({ ...LINES_NODE(f), number: 1, end: 'bottom' }) },
  { op: 'remove_paint', base: 'mol', pre: PAINTED, args: (f) => ({ ...LINES_NODE(f), number: 1 }) },
  { op: 'clear_paint', base: 'mol', pre: PAINTED, args: LINES_NODE },
  {
    op: 'set_multigrad_nodes',
    base: 'mol',
    pre: `${SKIN}\nset_renderer_coloring surf/skin, paint-type-multigrad`,
    args: (f) => ({ rendId: f.id('skin'), nodes: '0 blue; 50 white; 100 red', nodeType: 'renderer' }),
  },
  { op: 'set_scalar_scheme', base: 'mol', pre: TUBE, args: (f) => ({ rendId: f.id('tube'), scheme: 'bfac' }) },
  { op: 'list_scalar_paint', base: 'mol', pre: WIDTHS, args: (f) => ({ rendId: f.id('tube') }) },
  { op: 'add_scalar_paint', base: 'mol', pre: TUBE, args: (f) => ({ rendId: f.id('tube'), selection: 'resi 1:10', value: 1 }) },
  { op: 'set_scalar_paint', base: 'mol', pre: WIDTHS, args: (f) => ({ rendId: f.id('tube'), number: 1, value: 2 }) },
  { op: 'remove_scalar_paint', base: 'mol', pre: WIDTHS, args: (f) => ({ rendId: f.id('tube'), number: 1 }) },

  // --- Molecules ---
  { op: 'list_chains', base: 'mol', args: MOL },
  { op: 'list_residues', base: 'mol', args: (f) => ({ ...MOL(f), chain: 'A' }) },
  { op: 'count_selection', base: 'mol', args: (f) => ({ ...MOL(f), selection: 'resi 1:10' }) },
  { op: 'get_models', base: 'mol', args: MOL },
  { op: 'set_mol_selection', base: 'mol', args: (f) => ({ ...MOL(f), selection: 'resi 1:10' }) },
  { op: 'delete_atoms', base: 'mol', args: (f) => ({ ...MOL(f), selection: 'resi 1:10' }) },
  { op: 'rename_chain', base: 'mol', args: (f) => ({ ...MOL(f), selection: 'resi 1:10', chain: 'B' }) },
  { op: 'renumber_residues', base: 'mol', args: (f) => ({ ...MOL(f), mode: 'shift', value: 100 }) },
  { op: 'set_secondary_structure', base: 'mol', args: (f) => ({ ...MOL(f), selection: 'resi 1:10', type: 'helix' }) },
  { op: 'add_bond', base: 'mol', args: (f) => ({ ...MOL(f), atoms: [CA('1'), CA('10')] }) },
  { op: 'remove_bond', base: 'mol', args: (f) => ({ ...MOL(f), atoms: [{ chain: 'A', resid: '1', atomName: 'N' }, CA('1')] }) },
  { op: 'move_atoms', base: 'mol', args: (f) => ({ ...MOL(f), matrix: IDENTITY }) },
  { op: 'merge_molecules', base: 'mols', pre: 'rename_chain ref, *, B', args: (f) => ({ fromId: f.id('ref'), toId: f.id('1CRN'), copy: true }) },
  { op: 'superpose', base: 'mols', args: (f) => ({ movId: f.id('1CRN'), refId: f.id('ref'), algo: 'LSQ' }) },
  { op: 'set_atom_colors', base: 'mol', args: (f) => ({ ...MOL(f), selection: 'resi 1:10', color: 'red' }) },
  { op: 'set_atom_colors_by', base: 'mol', args: (f) => ({ ...MOL(f), selection: '*', by: 'b', colors: 'blue,red' }) },
  { op: 'get_atom_color', base: 'mol', args: (f) => ({ ...MOL(f), selection: 'resi 1' }) },
  { op: 'set_atom_label', base: 'mol', args: (f) => ({ ...MOL(f), atoms: [CA('1')], on: true }) },
  { op: 'set_atom_labels', base: 'mol', args: (f) => ({ ...MOL(f), selection: 'resi 1:3 & name CA' }) },

  // --- Symmetry ---
  { op: 'set_symmetry', base: 'mol', args: (f) => ({ ...MOL(f), a: 40.96, b: 18.65, c: 22.52, alpha: 90, beta: 90.77, gamma: 90, spaceGroup: 4 }) },
  { op: 'show_symmetry', base: 'mol', args: MOL },
  { op: 'show_unit_cell', base: 'mol', args: MOL },
  { op: 'get_symmetry_mates', base: 'mol', args: (f) => ({ ...MOL(f), selection: '*', cutoff: 5 }) },
  { op: 'create_symmetry_copy', base: 'mol', args: (f) => ({ ...MOL(f), matrix: IDENTITY, name: 'mate' }) },

  // --- Measurement and analysis ---
  { op: 'measure_geometry', base: 'mol', args: (f) => ({ ...MOL(f), atoms: [CA('1'), CA('10')], draw: true, label: 'measure' }) },
  { op: 'measure_selections', base: 'mol', args: MEASURED },
  { op: 'analyze_interactions', base: 'mol', args: (f) => ({ ...MOL(f), selection: 'resi 1:20' }) },
  {
    op: 'list_interactions',
    base: 'mol',
    args: async (f) => {
      await f.run('measure_selections', MEASURED(f))
      return { rendId: f.id('measure') }
    },
  },
  {
    op: 'remove_interaction',
    base: 'mol',
    args: async (f) => {
      await f.run('measure_selections', MEASURED(f))
      return { rendId: f.id('measure'), number: 1 }
    },
  },

  // --- Surfaces ---
  { op: 'create_surface', base: 'mol', args: (f) => ({ ...MOL(f), name: 'surf' }) },
  { op: 'recalc_surface', base: 'mol', pre: SURFACE, args: (f) => ({ surfId: f.id('surf') }) },
  { op: 'cut_surface', base: 'mol', pre: SURFACE, args: (f) => ({ surfId: f.id('surf'), mode: 'full' }) },
  {
    op: 'set_elepot_coloring',
    base: 'mol',
    pre: `${SKIN}\nload $data/small_tabsep_opendx.dx, name=pot`,
    args: (f) => ({ rendId: f.id('skin'), map: 'pot' }),
  },

  // --- Morphing and frames ---
  { op: 'convert_to_morph', base: 'mol', args: MOL },
  { op: 'add_morph_frame', base: 'mol', pre: 'convert_to_morph 1CRN', args: (f) => ({ ...MOL(f), file: f.data('1crn_af2_1.pdb') }) },
  { op: 'list_morph_frames', base: 'mol', pre: MORPH, args: MOL },
  { op: 'remove_morph_frame', base: 'mol', pre: MORPH, args: (f) => ({ ...MOL(f), frame: 2 }) },
  { op: 'set_frame', base: 'mol', pre: MORPH, args: (f) => ({ ...MOL(f), frame: 0 }) },

  // --- MD trajectories ---
  { op: 'load_trajectory', base: 'empty', args: WATER },
  { op: 'add_traj_block', base: 'empty', args: async (f) => ({ ...(await waterTraj(f)), paths: [f.data('water.dcd')] }) },
  { op: 'list_traj_blocks', base: 'empty', args: waterTraj },
  { op: 'remove_traj_block', base: 'empty', args: async (f) => ({ ...(await waterTraj(f)), index: 0 }) },
  { op: 'move_traj_block', base: 'empty', args: async (f) => ({ ...(await waterTraj(f)), index: 0, by: 1 }) },

  // --- Maps ---
  { op: 'list_map_contours', base: 'map', args: () => ({}) },
  { op: 'set_map_contour', base: 'map', args: (f) => ({ rendId: f.id('mesh'), level: 1.5 }) },
  { op: 'recenter_map', base: 'map', args: (f) => ({ rendId: f.id('mesh') }) },
  { op: 'show_full_map', base: 'map', args: (f) => ({ rendId: f.id('mesh') }) },
  { op: 'set_map_filter', base: 'map', args: (f) => ({ objId: f.id('map'), sdev: 1 }) },
  { op: 'create_surface_from_map', base: 'map', pre: 'create_renderer map, isosurf, iso', args: (f) => ({ rendId: f.id('iso') }) },

  // --- Cameras ---
  { op: 'list_cameras', base: 'empty', args: () => ({}) },
  { op: 'save_camera', base: 'empty', args: () => ({ name: 'cam1' }) },
  { op: 'apply_camera', base: 'empty', pre: 'save_camera cam1', args: () => ({ name: 'cam1' }) },
  { op: 'reload_camera', base: 'empty', pre: 'save_camera cam1\nsave_camera_file cam1, $tmp/reload.cam\ndelete_camera cam1\nload_camera_file $tmp/reload.cam', args: () => ({ name: 'cam1' }) },
  { op: 'rename_camera', base: 'empty', pre: 'save_camera cam1', args: () => ({ name: 'cam1', newName: 'cam2' }) },
  { op: 'move_camera', base: 'empty', pre: 'save_camera cam1\nsave_camera cam2', args: () => ({ name: 'cam1', end: 'bottom' }) },
  { op: 'delete_camera', base: 'empty', pre: 'save_camera cam1', args: () => ({ name: 'cam1' }) },
  { op: 'set_camera_visibility', base: 'mol', pre: 'save_camera cam1', args: () => ({ name: 'cam1', entries: 'off 1CRN/lines' }) },
  { op: 'clear_camera_visibility', base: 'mol', pre: 'save_camera cam1, true', args: () => ({ name: 'cam1' }) },
  { op: 'save_camera_file', base: 'empty', pre: 'save_camera cam1', args: (f) => ({ name: 'cam1', path: f.tmp('cam1.cam') }) },
  { op: 'load_camera_file', base: 'empty', pre: 'save_camera cam1\nsave_camera_file cam1, $tmp/cam1.cam', args: (f) => ({ path: f.tmp('cam1.cam') }) },

  // --- Styles ---
  { op: 'create_style_set', base: 'empty', args: () => ({ name: 'mine' }) },
  { op: 'define_color', base: 'empty', pre: 'create_style_set mine', args: () => ({ name: 'mycol', color: '#ff0000', styleSet: 'mine' }) },
  { op: 'define_selection', base: 'empty', pre: 'create_style_set mine', args: () => ({ name: 'mysel', selection: 'resi 1:5', styleSet: 'mine' }) },
  { op: 'remove_color', base: 'empty', pre: STYLES, args: () => ({ styleSet: 'mine', name: 'mycol' }) },
  { op: 'remove_selection', base: 'empty', pre: STYLES, args: () => ({ styleSet: 'mine', name: 'mysel' }) },
  { op: 'set_style_readonly', base: 'empty', pre: `${STYLES}\nsave_style_file mine, $tmp/readonly.xml`, args: () => ({ styleSet: 'mine', readonly: true }) },
  { op: 'save_style_file', base: 'empty', pre: STYLES, args: (f) => ({ styleSet: 'mine', path: f.tmp('mine.xml') }) },
  { op: 'load_style_file', base: 'empty', pre: `${STYLES}\nsave_style_file mine, $tmp/mine.xml\ndelete_style_set mine`, args: (f) => ({ path: f.tmp('mine.xml') }) },
  {
    // No op makes a style (the GUI makes one from a renderer), so it comes from a file.
    op: 'remove_style',
    base: 'empty',
    args: async (f) => {
      writeFileSync(f.tmp('styled.xml'), '<?xml version="1.0" encoding="utf-8"?>\n<styles id="styled">\n  <style id="Thick" type="simple" width="3"/>\n</styles>\n')
      await f.run('load_style_file', { path: f.tmp('styled.xml') })
      await f.run('set_style_readonly', { styleSet: 'styled', readonly: false })
      return { styleSet: 'styled', name: 'Thick' }
    },
  },
  { op: 'delete_style_set', base: 'empty', pre: STYLES, args: () => ({ styleSet: 'mine' }) },

  // --- Animation ---
  { op: 'list_anims', base: 'empty', args: () => ({}) },
  { op: 'add_anim', base: 'empty', args: () => ({ type: 'spin', name: 'spin1' }) },
  { op: 'list_anim_props', base: 'empty', pre: SPIN, args: () => ({ element: 'spin1' }) },
  { op: 'set_anim_prop', base: 'empty', pre: SPIN, args: () => ({ element: 'spin1', prop: 'angle', value: '180' }) },
  { op: 'set_anim_generic_prop', base: 'empty', pre: SPIN, args: () => ({ element: 'spin1', prop: 'angle', value: '90' }) },
  { op: 'reset_anim_prop', base: 'empty', pre: `${SPIN}\nset_anim_generic_prop spin1, angle, 90`, args: () => ({ element: 'spin1', props: 'angle' }) },
  { op: 'set_anim_time', base: 'empty', pre: SPIN, args: () => ({ element: 'spin1', startMs: 0, endMs: 2000 }) },
  { op: 'move_anim', base: 'empty', pre: SPIN, args: () => ({ element: 'spin1', end: 'bottom' }) },
  { op: 'remove_anim', base: 'empty', pre: SPIN, args: () => ({ element: 'spin1' }) },
  { op: 'set_anim_options', base: 'empty', args: () => ({ loop: true }) },
  { op: 'animate', base: 'empty', pre: SPIN, args: () => ({ action: 'stop' }) },
]

/**
 * Write a small CCP4 map (mode 2, an 8x8x8 grid with one peak in the middle)
 * and return its path. The repository has no density map outside Git LFS,
 * which CI does not fetch.
 */
export function writeCcp4(path: string): string {
  const n = 8
  const buf = Buffer.alloc(1024 + n * n * n * 4)
  const int = (word: number, v: number) => buf.writeInt32LE(v, (word - 1) * 4)
  const real = (word: number, v: number) => buf.writeFloatLE(v, (word - 1) * 4)
  let sum = 0
  let sq = 0
  let max = 0
  for (let z = 0; z < n; z++) {
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const d2 = (x - 3.5) ** 2 + (y - 3.5) ** 2 + (z - 3.5) ** 2
        const v = Math.exp(-d2 / 4)
        buf.writeFloatLE(v, 1024 + ((z * n + y) * n + x) * 4)
        sum += v
        sq += v * v
        max = Math.max(max, v)
      }
    }
  }
  const mean = sum / n ** 3
  ;[n, n, n, 2, 0, 0, 0, n, n, n].forEach((v, i) => int(i + 1, v))
  ;[16, 16, 16, 90, 90, 90].forEach((v, i) => real(11 + i, v))
  ;[1, 2, 3].forEach((v, i) => int(17 + i, v))
  real(20, 0)
  real(21, max)
  real(22, mean)
  int(23, 1)
  buf.write('MAP ', 52 * 4, 'ascii')
  buf.writeUInt8(0x44, 53 * 4)
  buf.writeUInt8(0x41, 53 * 4 + 1)
  real(55, Math.sqrt(sq / n ** 3 - mean * mean))
  writeFileSync(path, buf)
  return path
}

/** Write an MTZ file with one reflection of a P 1 crystal, and return its path. */
export function writeMtz(path: string): string {
  const refl = [1, 2, 3, 100, 40] // H K L FWT PHWT
  const head = Buffer.alloc(80)
  head.write('MTZ ', 'ascii')
  head.writeInt32LE(20 + refl.length + 1, 4) // word the records start at
  head.writeUInt8(0x44, 8)
  head.writeUInt8(0x41, 9)
  const body = Buffer.alloc(refl.length * 4)
  refl.forEach((v, i) => body.writeFloatLE(v, i * 4))
  const records = [
    'VERS MTZ:V1.1',
    'NCOL 5 1 0',
    "SYMINF 1 1 P 1 'P 1' PG1",
    `RESO ${1 / 400} ${1 / 9}`,
    ...['H H', 'K H', 'L H', 'FWT F', 'PHWT P'].map((c) => `COLUMN ${c} 0 1 1`),
    'DCELL 1 13 11 17 90 90 90',
    'END',
  ]
  writeFileSync(path, Buffer.concat([head, body, Buffer.from(records.map((r) => r.padEnd(80)).join(''), 'ascii')]))
  return path
}
