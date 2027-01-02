/**
 * @file worker/server/catalog/toolsets.ts
 * @description The groups a tool caller can switch on beyond the core tools.
 *
 * A model picks tools less reliably as the list grows (OpenAI's guidance is
 * about twenty), while the catalogue only grows. So an op offered as a tool
 * is either `core` -- always in the list, chosen for how often it is needed --
 * or belongs to one of these toolsets, which the model switches on when a
 * request needs it (the AI agent's `enable_toolsets`). A console sees every
 * op regardless: it has no list to keep short.
 */

/** The toolsets there are. */
export type ToolsetId =
  | 'analysis'
  | 'files'
  | 'formats'
  | 'coloring'
  | 'view'
  | 'camera'
  | 'map'
  | 'molops'
  | 'xtal'
  | 'style'
  | 'style_sets'
  | 'selection'
  | 'scene'
  | 'tools'
  | 'render'
  | 'anim'
  | 'anim_edit'
  | 'md'
  | 'python'

export interface Toolset {
  id: ToolsetId
  /** When to switch it on; the model reads this to decide. */
  description: string
  /** Its ops are there in some builds only; without them it is not offered. */
  optional?: true
}

/** Every toolset, in the order they are listed to a model. */
export const TOOLSETS: readonly Toolset[] = [
  {
    id: 'analysis',
    description:
      'More measuring and analysing: distances between selections, close contacts around a ' +
      'selection and the list of them, atom labels, and listing the residues of a chain. ' +
      '(Distances, angles and torsions between named atoms, measure_geometry, are always available.)',
  },
  {
    id: 'files',
    description:
      'More files: saving a molecule, or the scene in another format (VRML, POV-Ray, ...), and ' +
      'downloading from other structure databases: PDBe, PDBj, PDB-REDO, AlphaFold DB (by ' +
      'UniProt accession) and PubChem, or from any URL. (Opening a file, saving a PNG of the ' +
      'view, saving the scene and downloading from the RCSB PDB are always available.)',
  },
  {
    id: 'formats',
    description:
      'Opening a file with one named reader and its options: PDB, mmCIF, MTZ (map columns), ' +
      'CCP4 / MRC maps (scaling), MSMS surfaces, PSF and AMBER topologies with coordinates.',
  },
  {
    id: 'coloring',
    description:
      'More colouring: the named styles set_renderer_coloring accepts, a painted renderer\'s ' +
      'paint entries (list, change, add at a position, reorder, remove, clear), multi-gradient ' +
      'colours, and a painted renderer\'s base colour.',
  },
  {
    id: 'view',
    description:
      'View: perspective or orthographic projection, sliding the view, fitting it to one ' +
      "object or renderer, and fitting or orienting it on a selection without changing the object's " +
      'selection.',
  },
  {
    id: 'camera',
    description:
      'Saved cameras (named views): listing, saving, restoring, renaming, reordering and ' +
      'deleting them, which renderers each one shows, and camera files.',
  },
  {
    id: 'map',
    description:
      'Electron density maps: fetching a PDB entry\'s map, setting contour level, extent and ' +
      'colour, re-centring a map, and a surface made from a map.',
  },
  {
    id: 'molops',
    description:
      'Changing MolCoord objects: superposing one onto another, molecular surfaces, deleting atoms, ' +
      'renaming chains, renumbering residues, adding and removing bonds, merging MolCoord objects, ' +
      'and secondary structure.',
  },
  {
    id: 'xtal',
    description:
      'Crystal structures: symmetry mates, copies of them as molecules, the unit cell, and ' +
      'setting the cell and space group.',
  },
  {
    id: 'style',
    description:
      'Renderer types and styles: the types and presets an object can take, redrawing a ' +
      'renderer as another type (cartoon to ribbon, keeping its selection and colours), named ' +
      'renderer styles (preset looks and outlines), removing a style from a style set, and sphere ' +
      'radii or tube widths per atom (by selection, element, B-factor, distance or atom property).',
  },
  {
    id: 'style_sets',
    description:
      'Style sets (the Style Editor): making, deleting and locking them, loading and saving style ' +
      'files, and named colours.',
  },
  {
    id: 'selection',
    description: 'Naming a selection expression for later use, and removing a named one.',
  },
  {
    id: 'scene',
    description:
      'Scenes as tabs: listing the open scenes, making a new scene, switching to another one and ' +
      'closing one. Also the scene tree: renaming, moving, copying and pasting objects and ' +
      'renderers, renderer groups, and resetting properties to their defaults.',
  },
  {
    id: 'tools',
    description:
      'The Tools menu: electrostatic potential (APBS) and colouring by it, cutting and ' +
      'recalculating molecular surfaces, and morphing between structures.',
  },
  {
    id: 'render',
    description:
      'High-quality rendering: ray-traced images with global illumination or a hatched ' +
      'illustration style, saved as PNG (like PyMOL ray), and the scene\'s render settings.',
  },
  {
    id: 'anim',
    description: 'Playing the scene\'s animation, and listing its steps.',
  },
  {
    id: 'anim_edit',
    description: 'Editing the scene\'s animation: adding, removing, reordering and timing its steps, and their properties.',
  },
  {
    id: 'md',
    description:
      'MD trajectories: opening a topology with its trajectory files, adding trajectory files ' +
      'to a molecule or trajectory, and removing or reordering its blocks of frames.',
  },
  {
    id: 'python',
    description:
      'Analyses written in Python: fluctuation over a trajectory (RMSF), displacement between two ' +
      'structures, colouring by the values of a CSV file, and what the user has added.',
    optional: true,
  },
]
