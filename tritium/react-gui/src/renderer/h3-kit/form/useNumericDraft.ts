/**
 * @file h3-kit/form/useNumericDraft.ts
 * @description The typed-number editing rules every numeric input of the
 * form-kit follows. The widgets differ in looks only:
 *
 *   - What the user types is held as text, so the box can go empty or hold
 *     "-" on the way to a number.
 *   - Enter or blur ends the edit, and commits it once.
 *   - The range applies when the edit ends: `clamp` brings the number to the
 *     bound, `reject` drops the edit.
 *   - Escape, and a text that is no number, put the value back to what it was
 *     when the edit began. Escape is then not passed on, so it does not also
 *     close the dialog around the field.
 *
 * `DragNumericField` keeps its own draft (its drag and arrow gestures share
 * it) and uses `readNumber` for the same reading.
 *
 * @module form/useNumericDraft
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import { isImeKey } from './imeGuard';

/** Read a typed text; null when it is empty or no finite number. */
export function readNumber(text: string): number | null {
    const n = Number(text);
    return text.trim() !== '' && Number.isFinite(n) ? n : null;
}

export interface NumericDraftOptions {
    /** What the box shows while it is not being edited. */
    text: string;
    min?: number;
    max?: number;
    /** What the end of an edit does with a number outside the range. */
    policy?: 'clamp' | 'reject';
    /** Rounding of the committed number. Default: none. */
    round?: (v: number) => number;
    /** Text of a committed number, shown until `text` follows. Default: String. */
    format?: (v: number) => string;
    /** The end of an edit that left a valid number. */
    onCommit: (v: number) => void;
    /** Given when an emptied box means something: the end of such an edit. */
    onCommitEmpty?: () => void;
    /**
     * For a parent that follows the typing: it hears every number in range as
     * it is typed, and the committed one. `value` is its current number; an
     * edit that is given up puts back the one the edit began with, through
     * `onRevert` when the parent has more to restore than a number.
     */
    live?: { value: number; onChange: (v: number) => void; onRevert?: (start: number) => void };
    /** Leave the box on Enter. */
    blurOnEnter?: boolean;
}

export interface NumericDraft {
    /** Spread on the `<input>`. */
    inputProps: {
        value: string;
        onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
        onBlur: () => void;
        onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
    };
    /** Type a text, for an input that does not report DOM change events. */
    type: (text: string) => void;
    /** The number the running edit would commit, or null when there is none. */
    typed: number | null;
    /** Drop the running edit without committing or reverting anything. */
    discard: () => void;
}

/** The edit in progress. */
interface Edit {
    text: string;
    /** `live.value` when the edit began. */
    start: number | undefined;
    /** The number the live parent has now. */
    sent: number | undefined;
}

export function useNumericDraft(options: NumericDraftOptions): NumericDraft {
    const { text } = options;
    const latest = useRef(options);
    latest.current = options;

    // The ref is the truth: Enter followed by the blur it causes must find the
    // edit already over, whether or not React has rendered in between.
    const editRef = useRef<Edit | null>(null);
    const [editText, setEditText] = useState<string | null>(null);
    // A committed number the parent has not echoed yet (a write goes through
    // the worker), so the box does not flash the old one.
    const [committed, setCommitted] = useState<string | null>(null);
    useEffect(() => setCommitted(null), [text]);

    const accept = (raw: string): number | null => {
        const { min = -Infinity, max = Infinity, policy = 'clamp', round } = latest.current;
        const n = readNumber(raw);
        if (n === null) return null;
        if (policy === 'reject' && (n < min || n > max)) return null;
        const v = Math.min(max, Math.max(min, n));
        return round ? round(v) : v;
    };
    const acceptRef = useRef(accept);
    acceptRef.current = accept;

    const discard = useCallback(() => {
        editRef.current = null;
        setEditText(null);
    }, []);

    const revert = useCallback(() => {
        const edit = editRef.current;
        discard();
        const { live } = latest.current;
        if (!live || edit?.start === undefined || edit.sent === edit.start) return;
        (live.onRevert ?? live.onChange)(edit.start);
    }, [discard]);

    const commit = useCallback(() => {
        const edit = editRef.current;
        if (!edit) return;
        const { live, format = String, onCommit, onCommitEmpty } = latest.current;
        if (edit.text.trim() === '' && onCommitEmpty) {
            discard();
            setCommitted('');
            onCommitEmpty();
            return;
        }
        const v = acceptRef.current(edit.text);
        if (v === null) {
            revert();
            return;
        }
        discard();
        if (live) {
            if (v !== edit.sent) live.onChange(v);
        } else {
            setCommitted(format(v));
        }
        onCommit(v);
    }, [discard, revert]);

    const type = useCallback((next: string) => {
        const { live, min = -Infinity, max = Infinity } = latest.current;
        const edit = editRef.current ?? { text: '', start: live?.value, sent: live?.value };
        edit.text = next;
        editRef.current = edit;
        setEditText(edit.text);
        const n = readNumber(edit.text);
        if (live && n !== null && n >= min && n <= max) {
            edit.sent = n;
            live.onChange(n);
        }
    }, []);

    const onChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => type(e.target.value), [type]);

    const onKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
        if (isImeKey(e.nativeEvent)) return;
        if (e.key === 'Enter') {
            commit();
            if (latest.current.blurOnEnter) e.currentTarget.blur();
        } else if (e.key === 'Escape' && editRef.current) {
            e.stopPropagation();
            revert();
        }
    }, [commit, revert]);

    return {
        inputProps: { value: editText ?? committed ?? text, onChange, onBlur: commit, onKeyDown },
        type,
        typed: editText === null ? null : accept(editText),
        discard,
    };
}
