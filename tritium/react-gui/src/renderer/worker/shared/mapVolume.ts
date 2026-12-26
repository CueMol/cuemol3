/**
 * @file worker/shared/mapVolume.ts
 * @description Constants for a map level given as an enclosed volume
 * (ChimeraX `encloseVolume`), shared by the worker (which finds the level)
 * and the Density map pane (which shows the volume as a mass).
 */

/** Volume per heavy atom of a protein (A^3): 1.21 A^3/Da times about 14 Da. */
export const A3_PER_HEAVY_ATOM = 17

/** Protein volume per dalton (A^3/Da), to show a volume as a mass. */
export const A3_PER_DALTON = 1.21

/**
 * The default multiple of the models' volume the pane's Model row encloses.
 * The depositors' recommended levels of EMD-5995, EMD-21375 and EMD-24223
 * enclose 0.27-0.48 x their models' volume (heavy atoms x 17 A^3), so half
 * of it shows the protein without the solvent noise or a micelle shell that
 * 1 x (or the top 1% of grid points) brings in.
 */
export const MODEL_VOLUME_FACTOR = 0.5

/**
 * A volume as text with its mass: `1.3e+5 A^3 (108 kDa)`.
 *
 * @param volume - the volume in A^3
 * @returns the text, in ASCII
 */
export function formatVolume(volume: number): string {
    return `${volume.toExponential(1)} A^3 (${Math.round(volume / A3_PER_DALTON / 1000)} kDa)`
}
