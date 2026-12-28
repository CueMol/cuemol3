/**
 * @file h3-kit/form/NumberCell.tsx
 * @description Bare compact numeric input cell -- a narrow box wide enough for a
 * couple of digits, with no slider, spinner buttons or unit. Use it when several
 * tiny numbers sit side by side (e.g. the atomintr dash/gap stipple pattern)
 * where a full `NumericField` row would be far too wide.
 *
 * The value is a string so callers can represent an "empty" / sentinel state
 * (e.g. a disabled dash segment shown blank); a caller to whom an emptied cell
 * means something says so with `allowEmpty`. Typing follows `useNumericDraft`,
 * the rules every numeric input of the kit shares. Width / height / border
 * are owned by `.h3-form-number-cell` (see `styles/_form-kit.css`); no size prop
 * is exposed.
 *
 * @module form/NumberCell
 */

import React from 'react';
import { useNumericDraft } from './useNumericDraft';

void React; // classic JSX runtime (vitest)

export interface NumberCellProps {
    /** Display string; may be empty to show a blank cell. */
    value: string;
    /** Fired on blur / Enter with the changed number ('' for an emptied cell). */
    onCommit: (value: string) => void;
    /** Commit an emptied cell as ''. Without it, emptying puts the value back. */
    allowEmpty?: boolean;
    disabled?: boolean;
    placeholder?: string;
    'aria-label'?: string;
}

export const NumberCell: React.FC<NumberCellProps> = ({
    value,
    onCommit,
    allowEmpty,
    disabled,
    placeholder,
    'aria-label': ariaLabel,
}) => {
    const commit = (next: string) => {
        if (next !== value) onCommit(next);
    };
    const { inputProps } = useNumericDraft({
        text: value,
        onCommit: (v) => commit(String(v)),
        onCommitEmpty: allowEmpty ? () => commit('') : undefined,
    });

    return (
        <input
            className="h3-form-number-cell"
            type="text"
            inputMode="decimal"
            disabled={disabled}
            placeholder={placeholder}
            aria-label={ariaLabel}
            {...inputProps}
        />
    );
};
