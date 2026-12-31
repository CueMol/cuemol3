/**
 * @file plugins/pymol-console/worker/commands/presetCommands.ts
 * @description PyMOL's `preset.*` looks, as the console commands they are
 * made of.
 *
 * Each preset in PyMOL (`modules/pymol/preset.py`) is a short list of
 * show / colour / set calls. The ones figure scripts use are written here as
 * the same lines of this console and run as a script, so every step is the
 * command a user could type (and is skipped or warned about the same way):
 *
 *   pretty       cartoon, ligands as sticks coloured by chain with atomic
 *                non-carbons, the polymer in a rainbow
 *   publication  pretty, with the helix inner faces grey
 *   ligand_sites the polymer as a ribbon, the residues around the ligands as
 *                lines, the ligands as sticks, and the polar contacts
 *
 *   ball_and_stick  thin white sticks with a ball per atom, by its van der
 *                Waals radius (mode 1: spheres, mode 2: stick_ball)
 *
 * The rainbow (`spectrum`) goes first and the ligands are coloured over it.
 */

import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import type { CmdOutcome, CmdContext, PymCommand } from './types'
import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'

/** PyMOL's ligand selection, as this console reads it. */
const LIG = 'organic'

/** The lines of a preset, for a selection `s`. */
function presetLines(name: 'pretty' | 'publication' | 'ligand_sites', s: string): string[] {
  const sel = `(${s})`
  if (name === 'ligand_sites') {
    return [
      `hide everything, ${sel}`,
      `show ribbon, polymer and ${sel}`,
      `util.cbc ${LIG} and ${sel}`,
      `util.cnc ${sel}`,
      `show lines, ${sel} and byres (polymer within 5 of (${LIG} and ${sel}))`,
      `show sticks, ${LIG} and ${sel}`,
      `distance polar_contacts, polymer and ${sel}, ${LIG} and ${sel}, mode=2`,
    ]
  }
  return [
    `hide everything, ${sel}`,
    `show cartoon, ${sel}`,
    `show sticks, ${LIG} and ${sel}`,
    `spectrum count, rainbow, ${sel}`,
    `util.cbc ${LIG} and ${sel}`,
    `util.cnc ${LIG} and ${sel}`,
    `set cartoon_highlight_color, ${name === 'publication' ? 'grey50' : '-1'}`,
  ]
}

/** Run lines as a console script. */
async function runLines(cc: CmdContext, lines: string[]): Promise<CmdOutcome> {
  const file = path.join(os.tmpdir(), `cuemol-preset-${process.pid}-${Date.now()}.pml`)
  fs.writeFileSync(file, `${lines.join('\n')}\n`)
  try {
    return await cc.runScript(file)
  } finally {
    fs.rmSync(file, { force: true })
  }
}

function presetCommand(name: 'pretty' | 'publication' | 'ligand_sites'): PymCommand {
  return {
    name: `preset.${name}`,
    params: [{ name: 'selection', default: '(all)' }],
    mode: 'strict',
    mutates: true,
    summary: `PyMOL's ${name} preset, made of this console's show / colour / set commands.`,
    completions: [{ source: 'selections', description: 'selection', suffix: '' }],
    run(_ctx: WorkerContext, args, cc) {
      return runLines(cc, presetLines(name, args.selection.trim() || 'all'))
    },
  }
}

/** The lines of `preset.ball_and_stick`, or null for a mode it does not have. */
function ballAndStickLines(s: string, mode: string): string[] | null {
  const sel = `(${s})`
  const sticks = [`hide everything, ${sel}`, `set_bond stick_radius, 0.14, ${sel}, ${sel}`]
  if (mode === '1') {
    return [...sticks, `set_bond stick_color, white, ${sel}, ${sel}`, `set sphere_scale, 0.25, ${sel}`, `show sticks, ${sel}`, `show spheres, ${sel}`]
  }
  // PyMOL colours the sticks white and the balls by atom; a CueMol stick
  // and its balls have one colouring, so both keep the atoms' colours.
  if (mode === '2') return [...sticks, `set stick_ball, 1`, `set stick_ball_ratio, -1`, `show sticks, ${sel}`]
  return null
}

const ballAndStick: PymCommand = {
  name: 'preset.ball_and_stick',
  params: [{ name: 'selection', default: '(all)' }, { name: 'mode', default: '1' }],
  mode: 'strict',
  mutates: true,
  summary: "PyMOL's ball_and_stick preset, made of this console's show / set commands.",
  completions: [{ source: 'selections', description: 'selection', suffix: '' }],
  run(_ctx: WorkerContext, args, cc) {
    const lines = ballAndStickLines(args.selection.trim() || 'all', args.mode.trim())
    if (lines === null) return { ok: false, error: `Error: preset.ball_and_stick: mode must be 1 or 2, not "${args.mode}"` }
    return runLines(cc, lines)
  },
}

export const PRESET_COMMANDS: PymCommand[] = [presetCommand('pretty'), presetCommand('publication'), presetCommand('ligand_sites'), ballAndStick]
