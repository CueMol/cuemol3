/**
 * @file h3-kit/form/NumericField.tsx
 * @description Canonical numeric editor: an optional slider plus a compact
 * numeric input. Sizing comes from `.h3-form-numeric-row` / `.h3-form-slider` /
 * `.h3-form-numeric` (see `styles/_form-kit.css`); no size prop is exposed.
 *
 * The numeric input is a bare `<input type="number">`, not Blueprint's
 * `NumericInput`: Blueprint's component is fully controlled by `props.value`
 * whenever it is non-null, so it always redisplays `value.toString()` and
 * ignores whatever the user just typed unless the parent's `value` changes in
 * lockstep. Since `onChange` here only fires for a parseable number, clearing
 * the field (or typing a transient state like "-" or "1.") produced no
 * `onChange`, so `value` never moved and the field snapped back to the old
 * digit(s) on every keystroke -- making it impossible to clear and retype.
 * `useNumericDraft` holds the user's literal keystrokes instead, and ends the
 * edit the way every numeric input of the kit does.
 *
 * @module form/NumericField
 */

import React, { useCallback } from 'react';
import { Slider } from '@blueprintjs/core';
import { useNumericDraft } from './useNumericDraft';

interface NumericFieldBase {
    value: number;
    /**
     * Every number in range as it is typed, every slider frame, and the number
     * an edit ends with: a typed one brought into the range, or the one the
     * edit began with when it is given up (Escape, not a number).
     */
    onChange: (value: number) => void;
    step?: number;
    /** Optional unit suffix shown after the numeric input (e.g. "Å", "%"). */
    unit?: string;
    /**
     * Fixed display precision while not editing (e.g. 2 -> "7.99"). Omitted,
     * the value shows as is, which for a computed value can be a long tail
     * of digits.
     */
    decimals?: number;
    disabled?: boolean;
    /**
     * Fired when an interaction commits a value: slider release, numeric-input
     * blur, or Enter. Use this (rather than `onChange`) to push a single undo
     * step instead of one per drag frame. `onChange` still fires continuously
     * so a parent draft can track the value live. Not fired by an edit that was
     * given up.
     */
    onRelease?: (value: number) => void;
}

/**
 * The range is unlimited unless given. A slider needs one, so it is required
 * with the slider shown (the default).
 */
export type NumericFieldProps = NumericFieldBase & (
    | { slider?: true; min: number; max: number }
    | { slider: false; min?: number; max?: number }
);

export const NumericField: React.FC<NumericFieldProps> = ({
    value,
    onChange,
    min = -Infinity,
    max = Infinity,
    step = 1,
    slider = true,
    unit,
    decimals,
    disabled,
    onRelease,
}) => {
    const handleSlider = useCallback((v: number) => onChange(v), [onChange]);

    const { inputProps } = useNumericDraft({
        text: decimals !== undefined && Number.isFinite(value) ? value.toFixed(decimals) : String(value),
        min,
        max,
        live: { value, onChange },
        onCommit: (v) => onRelease?.(v),
    });

    return (
        <div className="h3-form-numeric-row">
            {slider && (
                <Slider
                    min={min}
                    max={max}
                    stepSize={step}
                    value={value}
                    onChange={handleSlider}
                    onRelease={onRelease}
                    labelRenderer={false}
                    disabled={disabled}
                    className="h3-form-slider"
                />
            )}
            <input
                type="number"
                className="h3-form-numeric"
                min={Number.isFinite(min) ? min : undefined}
                max={Number.isFinite(max) ? max : undefined}
                step={step}
                disabled={disabled}
                {...inputProps}
            />
            {unit != null && <span className="h3-form-unit">{unit}</span>}
        </div>
    );
};
