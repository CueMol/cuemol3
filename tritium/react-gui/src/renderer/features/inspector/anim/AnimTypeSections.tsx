/**
 * @file features/inspector/anim/AnimTypeSections.tsx
 * @description The part of the animation element editor that depends on the
 * element's type: one section per type (spin, rock, camera motion, show /
 * hide, slide, morph). Display and input only; the editor
 * (`AnimElementInspector.tsx`) owns the detail, the form draft and the writes.
 */

import React from "react";
import {
  PropertyField,
  SelectField,
  DragNumericField,
  SliderField,
  NumberCell,
  SwitchField,
} from "@renderer/h3-kit/form";
import { FlatSection } from "@renderer/features/inspector/AccordionSection";
import type {
  AnimElementDetail,
  AnimElementPropKey,
  AnimRendererOption,
  AnimCameraOption,
  AnimMolOption,
  SetAnimElementPropArgs,
} from "@renderer/worker/server/services/anim/anim.service";
import { axisPreset, fmtAxis, type FormState } from "@renderer/features/inspector/anim/animElementForm";

/** The names a target field can pick from. */
export interface AnimTargetOptions {
  renderers: AnimRendererOption[];
  cameras: AnimCameraOption[];
  mols: AnimMolOption[];
}

interface AnimTypeSectionsProps {
  detail: AnimElementDetail;
  form: FormState;
  options: AnimTargetOptions;
  /** The spin-axis preset the user picked, or null to derive it from the vector. */
  axisMode: string | null;
  onAxisMode: (mode: string) => void;
  /** Change the draft only (a drag in progress). */
  setField: (patch: Partial<FormState>) => void;
  /** Write one property. */
  commit: (prop: AnimElementPropKey, value: SetAnimElementPropArgs["value"]) => void;
}

export function AnimTypeSections({
  detail,
  form,
  options,
  axisMode,
  onAxisMode,
  setField,
  commit,
}: AnimTypeSectionsProps): React.JSX.Element {
  const t = detail.typeProps;
  const type = detail.common.type;
  const axis = { x: t.axisX ?? 0, y: t.axisY ?? 0, z: t.axisZ ?? 0 };
  // UXP parity: the x/y/z boxes are editable only in Cartesian mode.
  const axisSel = axisMode ?? axisPreset(axis.x, axis.y, axis.z);
  const axisEditable = axisSel === "cart";

  /** Write one axis component, keeping the other two; near-zero keeps the old vector. */
  const commitAxisComp = (key: "x" | "y" | "z", s: string) => {
    const n = parseFloat(s);
    if (!Number.isFinite(n)) return;
    const v = { ...axis, [key]: n };
    if (Math.hypot(v.x, v.y, v.z) < 1e-6) return; // near-zero: keep old
    commit("axis", v);
  };
  const onAxisPreset = (p: string) => {
    onAxisMode(p);
    if (p === "cart") return; // enable manual editing; keep the current vector
    const v = p === "x" ? { x: 1, y: 0, z: 0 } : p === "y" ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: 1 };
    commit("axis", v);
  };

  // Axis preset + (x, y, z): shared by SimpleSpin and RockSpin.
  const axisRow = (
    <div className="anim-axis-row">
      <SelectField fill={false} value={axisSel} onChange={onAxisPreset}>
        <option value="x">X axis</option>
        <option value="y">Y axis</option>
        <option value="z">Z axis</option>
        <option value="cart">Cartesian</option>
      </SelectField>
      {/* The "(x, y, z)" group stays on one line; a narrow inspector
          wraps it below the preset select as a whole. */}
      <span className="anim-axis-vec">
        <span className="anim-axis-paren">(</span>
        <NumberCell value={fmtAxis(axis.x)} onCommit={(s) => commitAxisComp("x", s)} disabled={!axisEditable} aria-label="Axis X" />
        <span className="anim-axis-paren">,</span>
        <NumberCell value={fmtAxis(axis.y)} onCommit={(s) => commitAxisComp("y", s)} disabled={!axisEditable} aria-label="Axis Y" />
        <span className="anim-axis-paren">,</span>
        <NumberCell value={fmtAxis(axis.z)} onCommit={(s) => commitAxisComp("z", s)} disabled={!axisEditable} aria-label="Axis Z" />
        <span className="anim-axis-paren">)</span>
      </span>
    </div>
  );

  // ShowHide/Slide can target several renderers; `rend` is a comma-joined list
  // of bare names (C++ RendPropAnim splits on ',').
  const rendSet = new Set(
    (t.rend ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  );
  const toggleRend = (name: string) => {
    const next = new Set(rendSet);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    commit("rend", [...next].join(","));
  };

  return (
    <>
      {type === "SimpleSpin" && (
        <FlatSection title="SimpleSpin">
          <PropertyField label="Rotation angle">
            {/* Unbounded, like the View pane rotation fields: the angle is the
                total turn over the element (negative = reverse, 720 = two
                turns), so it is stored as typed. */}
            <DragNumericField
              value={form.angle}
              step={1}
              pxPerStep={1}
              decimals={0}
              unit="°"
              onChange={(v) => setField({ angle: v })}
              onRelease={(v) => commit("angle", v)}
            />
          </PropertyField>
          <PropertyField label="Spin axis">{axisRow}</PropertyField>
        </FlatSection>
      )}

      {type === "RockSpin" && (
        <FlatSection title="RockSpin">
          <PropertyField label="Pattern">
            {/* The worker re-seeds `aspect` for the new pattern. */}
            <SelectField value={t.pattern ?? "rock"} onChange={(v) => commit("pattern", v)}>
              <option value="rock">Rock</option>
              <option value="nutate">Nutate</option>
              <option value="wobble">Wobble</option>
            </SelectField>
          </PropertyField>
          <PropertyField label="Axis">{axisRow}</PropertyField>
          <PropertyField label="Swing angle">
            {/* The full swing (+/- half of it); unbounded like Rotation angle. */}
            <DragNumericField
              value={form.angle}
              step={1}
              pxPerStep={1}
              decimals={0}
              unit="°"
              onChange={(v) => setField({ angle: v })}
              onRelease={(v) => commit("angle", v)}
            />
          </PropertyField>
          <PropertyField label="Cycles">
            <DragNumericField
              value={form.cycles}
              min={0}
              step={0.5}
              decimals={2}
              onChange={(v) => setField({ cycles: v })}
              onRelease={(v) => commit("cycles", v)}
            />
          </PropertyField>
          <PropertyField label="Phase">
            <DragNumericField
              value={form.phase}
              step={5}
              decimals={0}
              unit="°"
              onChange={(v) => setField({ phase: v })}
              onRelease={(v) => commit("phase", v)}
            />
          </PropertyField>
          {t.pattern !== undefined && t.pattern !== "rock" && (
            <PropertyField label="Aspect">
              <DragNumericField
                value={form.aspect}
                min={0}
                step={0.05}
                decimals={2}
                onChange={(v) => setField({ aspect: v })}
                onRelease={(v) => commit("aspect", v)}
              />
            </PropertyField>
          )}
          <PropertyField label="Envelope">
            <SelectField value={t.envelope ?? "none"} onChange={(v) => commit("envelope", v)}>
              <option value="none">None</option>
              <option value="grow">Grow</option>
              <option value="shrink">Shrink</option>
            </SelectField>
          </PropertyField>
        </FlatSection>
      )}

      {type === "CamMotion" && (
        <FlatSection title="Camera motion">
          <PropertyField label="Target camera">
            <SelectField value={t.endcam ?? ""} onChange={(v) => commit("endcam", v)}>
              <option value="">(none)</option>
              {options.cameras.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </SelectField>
          </PropertyField>
          <PropertyField label="Ignore rotation" inline>
            <SwitchField checked={!!t.ignorerotate} onChange={(c) => commit("ignorerotate", c)} />
          </PropertyField>
          <PropertyField label="Ignore center" inline>
            <SwitchField checked={!!t.ignorecenter} onChange={(c) => commit("ignorecenter", c)} />
          </PropertyField>
          <PropertyField label="Ignore zoom" inline>
            <SwitchField checked={!!t.ignorezoom} onChange={(c) => commit("ignorezoom", c)} />
          </PropertyField>
          <PropertyField label="Ignore slab" inline>
            <SwitchField checked={!!t.ignoreslab} onChange={(c) => commit("ignoreslab", c)} />
          </PropertyField>
        </FlatSection>
      )}

      {(type === "ShowHideAnim" || type === "SlideInOutAnim") && (
        <FlatSection title={type === "ShowHideAnim" ? "Show/Hide" : "Slide in/out"}>
          <PropertyField label="Target renderers">
            <div className="anim-rend-list">
              {options.renderers.length === 0 ? (
                <span className="anim-rend-empty type-row">(no renderers)</span>
              ) : (
                options.renderers.map((r) => (
                  <label key={`${r.objName}/${r.name}`} className="anim-rend-row type-row">
                    <input
                      type="checkbox"
                      className="anim-rend-check"
                      checked={rendSet.has(r.name)}
                      onChange={() => toggleRend(r.name)}
                    />
                    <span className="anim-rend-name">
                      {r.objName}/{r.name}
                    </span>
                  </label>
                ))
              )}
            </div>
          </PropertyField>
          {type === "SlideInOutAnim" && (
            <PropertyField label="Direction angle">
              <div className="anim-dir-row">
                {/* A whole-degree bearing: typed or stepped, not dragged --
                    the cardinal presets beside it are what a coarse sweep is
                    for. */}
                <SliderField
                  label="Direction angle"
                  hideLabel
                  slider={false}
                  value={form.direction}
                  min={0}
                  max={360}
                  step={1}
                  unit="°"
                  onCommit={(v) => {
                    setField({ direction: v });
                    commit("direction", v);
                  }}
                />
                <SelectField
                  fill={false}
                  value={String(form.direction)}
                  onChange={(v) => {
                    const n = Number(v);
                    setField({ direction: n });
                    commit("direction", n);
                  }}
                >
                  <option value="0">Left</option>
                  <option value="90">Up</option>
                  <option value="180">Right</option>
                  <option value="270">Down</option>
                </SelectField>
              </div>
            </PropertyField>
          )}
          {type === "SlideInOutAnim" && (
            <PropertyField label="Distance">
              <DragNumericField
                value={form.distance}
                min={0}
                max={2}
                step={0.1}
                decimals={1}
                unit="W/2"
                onChange={(v) => setField({ distance: v })}
                onRelease={(v) => commit("distance", v)}
              />
            </PropertyField>
          )}
          <PropertyField label="Show/Hide">
            <SelectField value={t.hide ? "true" : "false"} onChange={(v) => commit("hide", v === "true")}>
              <option value="false">Show</option>
              <option value="true">Hide</option>
            </SelectField>
          </PropertyField>
          {type === "ShowHideAnim" && (
            <>
              <PropertyField label="Fade" inline>
                <SwitchField checked={!!t.fade} onChange={(c) => commit("fade", c)} />
              </PropertyField>
              <PropertyField label="Target opacity">
                <DragNumericField
                  value={form.tgtAlpha}
                  min={0}
                  max={1}
                  step={0.1}
                  decimals={1}
                  onChange={(v) => setField({ tgtAlpha: v })}
                  onRelease={(v) => commit("tgtAlpha", v)}
                />
              </PropertyField>
            </>
          )}
        </FlatSection>
      )}

      {type === "MolAnim" && (
        <FlatSection title="Mol morphing">
          <PropertyField label="Target MorphMol">
            <SelectField value={t.mol ?? ""} onChange={(v) => commit("mol", v)}>
              <option value="">(none)</option>
              {options.mols.map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name}
                </option>
              ))}
            </SelectField>
          </PropertyField>
          <PropertyField label="Start value">
            <DragNumericField
              value={form.startValue}
              min={0}
              max={1}
              step={0.1}
              decimals={2}
              onChange={(v) => setField({ startValue: v })}
              onRelease={(v) => commit("startValue", v)}
            />
          </PropertyField>
          <PropertyField label="End value">
            <DragNumericField
              value={form.endValue}
              min={0}
              max={1}
              step={0.1}
              decimals={2}
              onChange={(v) => setField({ endValue: v })}
              onRelease={(v) => commit("endValue", v)}
            />
          </PropertyField>
        </FlatSection>
      )}
    </>
  );
}
