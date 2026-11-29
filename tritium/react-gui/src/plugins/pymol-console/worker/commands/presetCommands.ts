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
 * The rainbow colours whole representations here (`spectrum`), so it goes
 * first and the ligands are coloured over it.
 */

import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import type { CmdOutcome, CmdContext, PymCommand } from './types'
import { isAllSelection, resolveObjects } from './helpers'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

/** PyMOL's ligand selection, as this console reads it. */
const LIG = 'organic'

/** The lines of a preset, for a selection `s`. */
function presetLines(name: 'pretty' | 'publication' | 'ligand_sites', s: string, rainbow: boolean): string[] {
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
    ...(rainbow ? [`spectrum count, rainbow, ${s}`] : []),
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
    run(ctx: WorkerContext, args, cc) {
      const s = args.selection.trim() || 'all'
      // The rainbow colours whole objects here, so only for all or one object.
      const whole = isAllSelection(s) || resolveObjects(ctx, cc.sceneId, s).length > 0
      if (!whole && name !== 'ligand_sites') cc.warn(`preset.${name}: the rainbow needs an object or all; left out for "${s}"`)
      return runLines(cc, presetLines(name, s, whole))
    },
  }
}

export const PRESET_COMMANDS: PymCommand[] = [presetCommand('pretty'), presetCommand('publication'), presetCommand('ligand_sites')]
