/**
 * @file features/inspector/schema/labels.ts
 * @description Enum labels shared by more than one renderer page.
 *
 * A label table belongs to the page that uses it; these are the ones the
 * spline-family pages (cartoon / tube / ribbon / nucl) all name the same way,
 * so they live here rather than being repeated per page. The C++ `enumdef` is
 * alphabetical, so an option list is what fixes the reading order.
 */

import { isOff, or } from './predicates'
import type { Predicate, SchemaSectionDef } from './types'

/** Cap-type enum labels shared by the spline-family renderers (cartoon / tube). */
export const CAP_LABELS: Record<string, string> = {
  sphere: "Round",
  flat: "Flat",
  none: "None",
};

/** Cross-section type labels (a `TubeSection` `type`). */
export const SECTION_TYPE_LABELS: Record<string, string> = {
  elliptical: "Elliptical",
  roundsquare: "Round square",
  rectangle: "Rectangle",
  fancy1: "Fancy",
};

/** Section types offered when the UXP dialog omits "fancy1". */
export const SECTION_TYPES_NO_FANCY = ["elliptical", "roundsquare", "rectangle"];

/** Section types whose corners expose a meaningful sharpness (UXP gate). */
export const SHARP_TYPES = ["roundsquare", "fancy1"];

/** Junction (`JctTable`) head/tail type labels (UXP "Round" / "Flat" / "Arrow"). */
export const JCT_TYPE_LABELS: Record<string, string> = {
  smooth: "Round",
  flat: "Flat",
  arrow: "Arrow",
};
export const JCT_TYPE_OPTIONS = ["smooth", "flat", "arrow"];

/** CSS font-style values offered by the label renderers (atomintr / namelabel). */
export const FONT_STYLE_OPTIONS = [
  { label: "Normal", value: "normal" },
  { label: "Italic", value: "italic" },
];

/** CSS font-weight values offered by the label renderers (atomintr / namelabel). */
export const FONT_WEIGHT_OPTIONS = [
  { label: "Normal", value: "normal" },
  { label: "Bold", value: "bold" },
];

/**
 * The label effect pages (outline, drop shadow, background box) of the label
 * renderers (atomintr / namelabel), over the C++ `gfx::LabelEffects`
 * properties. Lengths are screen pixels.
 *
 * @param prefix - section key prefix (the renderer page name)
 * @param off - when the whole pages are disabled (atomintr: labels hidden)
 * @returns the three sections
 * @remarks The colour rows write `#RRGGBB` (no alpha), so the shadow and the
 * box take their opacity from separate `*_alpha` rows. A shadow with no
 * offset is a glow.
 */
export function labelEffectSections(prefix: string, off?: Predicate): SchemaSectionDef[] {
  const gated = (p: Predicate): Predicate => (off ? or(off, p) : p)
  const px = { step: 1, decimals: 0, unit: 'px', realtime: true } as const
  const noOutline: Predicate = (ctx) => !(Number(ctx.value('outline_width')) > 0)
  const noShadow = isOff('shadow')
  const noBg = isOff('bg')
  return [
    {
      key: `${prefix}-outline`,
      title: 'Outline',
      defaultExpanded: false,
      disabledWhen: off,
      rows: [
        { kind: 'num', key: 'outline_width', label: 'Width', min: 0, max: 10, ...px },
        { kind: 'color', key: 'outline_color', label: 'Color', disabledWhen: gated(noOutline) },
      ],
    },
    {
      key: `${prefix}-shadow`,
      title: 'Shadow',
      defaultExpanded: false,
      disabledWhen: off,
      rows: [
        { kind: 'bool', key: 'shadow', label: 'Shadow' },
        { kind: 'color', key: 'shadow_color', label: 'Color', disabledWhen: gated(noShadow) },
        { kind: 'num', key: 'shadow_alpha', label: 'Opacity', min: 0, max: 1, step: 0.05, decimals: 2, realtime: true, disabledWhen: gated(noShadow) },
        { kind: 'num', key: 'shadow_offset_x', label: 'Offset X', min: -20, max: 20, ...px, disabledWhen: gated(noShadow) },
        { kind: 'num', key: 'shadow_offset_y', label: 'Offset Y', min: -20, max: 20, ...px, disabledWhen: gated(noShadow) },
        { kind: 'num', key: 'shadow_blur', label: 'Blur', min: 0, max: 20, ...px, disabledWhen: gated(noShadow) },
      ],
    },
    {
      key: `${prefix}-bg`,
      title: 'Background',
      defaultExpanded: false,
      disabledWhen: off,
      rows: [
        { kind: 'bool', key: 'bg', label: 'Background' },
        { kind: 'color', key: 'bg_color', label: 'Color', disabledWhen: gated(noBg) },
        { kind: 'num', key: 'bg_alpha', label: 'Opacity', min: 0, max: 1, step: 0.05, decimals: 2, realtime: true, disabledWhen: gated(noBg) },
        { kind: 'num', key: 'bg_padding', label: 'Padding', min: 0, max: 20, ...px, disabledWhen: gated(noBg) },
        { kind: 'num', key: 'bg_radius', label: 'Corner radius', min: 0, max: 20, ...px, disabledWhen: gated(noBg) },
      ],
    },
  ]
}
