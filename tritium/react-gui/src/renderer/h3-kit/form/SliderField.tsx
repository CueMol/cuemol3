/**
 * @file h3-kit/form/SliderField.tsx
 * @description Canonical "label + Blueprint Slider + numeric input + custom
 * stepper" row, with an optional unit suffix and a stored<->shown `scale`
 * transform. This is the form-kit home for the stepper-numeric widget: use it
 * with `slider={false}` when only the numeric box and its stepper are wanted.
 *
 * Sizing/spacing/colors come entirely from `.h3-form-sliderfield*` in
 * `styles/_form-kit.css` (driven by the `--field-*` / color tokens); no size
 * prop is exposed, matching every other catalog control.
 *
 * Commit timing:
 *   - Slider: commit on release (`onCommit` via `onRelease`); drag updates the
 *     local draft only (live preview without an undo step per frame).
 *   - Numeric input typing: commit on blur or Enter; mid-typing stays local.
 *   - Stepper buttons: a press steps the shown value, a hold keeps stepping
 *     (auto-repeat), and the value is committed once on release. The native browser steppers
 *     on `<input type="number">` are hidden via CSS so we own the click event
 *     and apply step-precision rounding (avoiding IEEE-754 drift like
 *     `0.2 + 0.1 = 0.30000000000000004`).
 *
 * Validation: typed / slider / stepper values are CLAMPED into `[min, max]`
 * (via `clampAndQuantize`). This is distinct from the reject-and-revert
 * semantics of `RejectNumberInput`; pick the slider field when clamping is the
 * desired behaviour (e.g. the coloring panel's Rainbow Start/End/Bri/Sat).
 *
 * Empty-field guard: while the numeric input is being edited it shows the user's
 * literal keystrokes (`editText`), so momentarily clearing the field does NOT
 * snap the value to 0 -- blurring an empty field reverts to the current value
 * instead of committing 0.
 *
 * @module form/SliderField
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Slider } from '@blueprintjs/core';
import { AppIcon } from '@renderer/h3-kit/primitives';
import { clampAndQuantize, quantize } from './numericMath';
import { STEP_REPEAT_DELAY_MS, STEP_REPEAT_INTERVAL_MS } from './DragNumericField/dragMath';
import { isImeKey } from './imeGuard';

void React; // classic JSX runtime (vitest)

export interface SliderFieldProps {
    /** Label text shown to the left of the slider. */
    label: string;
    /**
     * Drop the label element, leaving just the control. For use inside a
     * form-kit `Field`, which already supplies the label -- `label` is then
     * only the accessible name. Same convention as `ObjectSelect`.
     */
    hideLabel?: boolean;
    /** Stored value (post-`scale` division). */
    value: number;
    min: number;
    max: number;
    /** Slider / spinbox step. Defaults to 1. */
    step?: number;
    /**
     * Grid the shown and typed value is rounded to, when finer than `step`
     * (defaults to `step`). A value set elsewhere at a finer resolution (e.g.
     * a marker dragged on a histogram) is then shown as it is, and a stepper
     * click still moves it by one `step`.
     */
    precision?: number;
    /**
     * Optional unit suffix (e.g. "deg", "%"). When omitted the suffix span is
     * not rendered, so consumers wanting raw numbers get no empty right gutter.
     */
    unit?: string;
    /**
     * Ratio between the displayed value and the stored value
     * (`displayed = stored * scale`). Defaults to 1. Use 100 when the widget
     * should show e.g. 0-100 % but the underlying property is stored as 0-1.
     */
    scale?: number;
    onCommit: (next: number) => void;
    disabled?: boolean;
    /**
     * Show the slider track (default true). Set false for a plain number box
     * with the same custom +/- stepper but no slider (e.g. an integer count /
     * stride where dragging a slider is not meaningful).
     */
    slider?: boolean;
    /**
     * Let the number box take the free width of its row instead of the fixed
     * four-digit width (for a value whose digits are not bounded, e.g. a
     * density level). Without the slider track only.
     */
    fill?: boolean;
    /** Extra class applied to the outer row (layout only -- never sizing). */
    className?: string;
}

/** Timers of a stepper button being held. */
interface StepPress {
    delayTimer: ReturnType<typeof setTimeout> | null;
    repeatTimer: ReturnType<typeof setInterval> | null;
}

/**
 * Slider + numeric input + custom stepper row. Commits the STORED value via
 * `onCommit(storedValue)` (post-`scale` division). See the file header for the
 * commit-timing model, clamp validation and the empty-field guard.
 */
export const SliderField: React.FC<SliderFieldProps> = ({
    label,
    hideLabel,
    value,
    min,
    max,
    step = 1,
    precision,
    unit,
    scale = 1,
    onCommit,
    disabled,
    slider = true,
    fill,
    className,
}) => {
    const shown = value * scale;
    const [draft, setDraft] = useState<number>(shown);
    useEffect(() => setDraft(shown), [shown]);

    // Raw text held while the user is editing the numeric input. When null, the
    // input mirrors `draft` (step-quantized) so it follows the slider / stepper
    // / external value. When non-null, the user is mid-edit and we show their
    // literal keystrokes -- this is what lets an empty field stay empty instead
    // of snapping to 0.
    const [editText, setEditText] = useState<string | null>(null);

    // Format a value to the precision implied by `step`, stripping IEEE-754
    // noise (e.g. 0.30000000000000004 -> "0.3").
    const grid = precision ?? step;
    const formatNum = useCallback((n: number) => String(quantize(n, grid)), [grid]);

    const commit = useCallback(
        (next: number) => {
            const stored = next / scale;
            if (stored !== value) onCommit(stored);
        },
        [scale, value, onCommit],
    );

    // --- Slider handlers ---
    // Blueprint `Slider`'s `onChange` fires continuously while dragging;
    // `onRelease` fires when the user lets go. Drive the live preview off
    // `onChange`, commit on `onRelease`. Quantize the raw slider value so the
    // input display stays step-aligned.
    const handleSliderChange = useCallback(
        (v: number) => {
            setDraft(quantize(v, step));
            setEditText(null);
        },
        [step],
    );
    const handleSliderRelease = useCallback(
        (v: number) => {
            commit(quantize(v, step));
        },
        [commit, step],
    );

    // --- Numeric input handlers (typing path) ---
    // Mid-typing stays local as a raw string; commit on blur / Enter.
    const handleNumericChange = useCallback(
        (e: React.ChangeEvent<HTMLInputElement>) => {
            setEditText(e.target.value);
        },
        [],
    );
    const handleNumericBlur = useCallback(() => {
        if (editText !== null) {
            const parsed = Number(editText);
            if (editText.trim() !== '' && Number.isFinite(parsed)) {
                const next = clampAndQuantize(parsed, min, max, grid);
                setDraft(next);
                commit(next);
            }
            setEditText(null);
        }
    }, [editText, min, max, grid, commit]);
    const handleNumericKeyDown = useCallback(
        (e: React.KeyboardEvent<HTMLInputElement>) => {
            if (e.key === 'Enter' && !isImeKey(e.nativeEvent)) e.currentTarget.blur();
        },
        [],
    );

    // --- Stepper handlers ---
    // Custom +/- buttons (native HTML steppers are hidden via CSS). A press
    // moves the draft by one step and, held, keeps stepping after a short
    // delay; the value is committed once, on release. So a click is one step
    // and one commit, and a hold runs the number in the box without the
    // consumer reacting to every step (a commit may be expensive -- a map
    // redraw, an undo step).
    const draftRef = useRef(draft);
    draftRef.current = draft;
    const latest = useRef({ step, grid, min, max, commit });
    latest.current = { step, grid, min, max, commit };
    const pressRef = useRef<StepPress | null>(null);

    /** One step of the draft; false once a bound stops it. */
    const stepDraft = useCallback((sign: 1 | -1): boolean => {
        const c = latest.current;
        const next = clampAndQuantize(draftRef.current + sign * c.step, c.min, c.max, c.grid);
        if (next === draftRef.current) return false;
        draftRef.current = next;
        setDraft(next);
        setEditText(null);
        return true;
    }, []);

    const endPress = useCallback(() => {
        const p = pressRef.current;
        if (!p) return;
        pressRef.current = null;
        if (p.delayTimer !== null) clearTimeout(p.delayTimer);
        if (p.repeatTimer !== null) clearInterval(p.repeatTimer);
        document.removeEventListener('mouseup', endPress);
        latest.current.commit(draftRef.current);
    }, []);

    const handleStepDown = useCallback(
        (e: React.MouseEvent, sign: 1 | -1) => {
            if (e.button !== 0 || pressRef.current) return;
            const p: StepPress = { delayTimer: null, repeatTimer: null };
            pressRef.current = p;
            document.addEventListener('mouseup', endPress);
            stepDraft(sign);
            p.delayTimer = setTimeout(() => {
                p.delayTimer = null;
                if (pressRef.current !== p) return;
                p.repeatTimer = setInterval(() => {
                    if (!stepDraft(sign) && p.repeatTimer !== null) {
                        clearInterval(p.repeatTimer);
                        p.repeatTimer = null;
                    }
                }, STEP_REPEAT_INTERVAL_MS);
            }, STEP_REPEAT_DELAY_MS);
        },
        [stepDraft, endPress],
    );

    // A click that no press preceded (keyboard activation, a synthetic
    // click): one step, committed at once. After a mouse press the click is
    // the tail of a run that the release already committed.
    const pressedByMouse = useRef(false);
    const handleStepClick = useCallback(
        (sign: 1 | -1) => {
            if (pressedByMouse.current) {
                pressedByMouse.current = false;
                return;
            }
            if (stepDraft(sign)) latest.current.commit(draftRef.current);
        },
        [stepDraft],
    );

    // Unmounted mid-press: stop the timers (nothing is committed).
    useEffect(() => () => {
        const p = pressRef.current;
        if (!p) return;
        pressRef.current = null;
        if (p.delayTimer !== null) clearTimeout(p.delayTimer);
        if (p.repeatTimer !== null) clearInterval(p.repeatTimer);
        document.removeEventListener('mouseup', endPress);
    }, [endPress]);

    return (
        <div
            className={`h3-form-sliderfield-row${slider ? '' : ' no-slider'}${
                hideLabel ? ' no-label' : ''
            }${fill ? ' fill' : ''} ${className ?? ''}`}
        >
            {!hideLabel && <label className="h3-form-sliderfield-label">{label}</label>}
            {slider && (
                <Slider
                    min={min}
                    max={max}
                    stepSize={step}
                    value={draft}
                    onChange={handleSliderChange}
                    onRelease={handleSliderRelease}
                    disabled={disabled}
                    labelRenderer={false}
                    className="h3-form-sliderfield-slider"
                />
            )}
            <input
                type="number"
                className="h3-form-sliderfield-number"
                aria-label={hideLabel ? label : undefined}
                min={min}
                max={max}
                step={step}
                value={editText ?? formatNum(draft)}
                disabled={disabled}
                onChange={handleNumericChange}
                onBlur={handleNumericBlur}
                onKeyDown={handleNumericKeyDown}
            />
            <div className="h3-form-sliderfield-stepper">
                <button
                    type="button"
                    className="h3-form-sliderfield-stepper-btn"
                    disabled={disabled || draft >= max}
                    onMouseDown={(e) => { pressedByMouse.current = true; handleStepDown(e, 1); }}
                    onClick={() => handleStepClick(1)}
                    aria-label="Increment"
                    tabIndex={-1}
                >
                    <AppIcon name="ui.caretUp" size={10} aria-hidden />
                </button>
                <button
                    type="button"
                    className="h3-form-sliderfield-stepper-btn"
                    disabled={disabled || draft <= min}
                    onMouseDown={(e) => { pressedByMouse.current = true; handleStepDown(e, -1); }}
                    onClick={() => handleStepClick(-1)}
                    aria-label="Decrement"
                    tabIndex={-1}
                >
                    <AppIcon name="ui.caretDown" size={10} aria-hidden />
                </button>
            </div>
            {unit && <span className="h3-form-sliderfield-unit">{unit}</span>}
        </div>
    );
};
