/**
 * @file features/coloring/colorPane/PaintTable.tsx
 * @description The Paint deck's editable table: one row per paint entry, with
 * a selection expression and a colour. The list itself is `SelValueTable`;
 * this adds the colour column and the paint clipboard.
 */

import React from 'react'
import { ColorSwatch, CueColorField } from '@renderer/h3-kit/colorpicker'
import type { PaintEntryDto } from '@renderer/worker/server/services/coloring/coloring.service'
import { SelValueTable, type RowClipboard, type SelValueTableProps } from './SelValueTable'
import { PAINT_COL_WIDTHS_KEY } from './coloringModes'

void React // classic JSX runtime (vitest)

type PaintTableProps = Omit<
    SelValueTableProps<PaintEntryDto>,
    'valueColumn' | 'clipboard' | 'emptyText' | 'colWidthsKey' | 'onSelCommit'
> &
    Omit<RowClipboard, 'scope'> & {
        onUpdate: (idx: number, field: 'selStr' | 'colorValue', value: string) => void
    }

export const PaintTable: React.FC<PaintTableProps> = ({
    onUpdate, onCut, onCopy, onPaste, canPaste, ...list
}) => (
    <SelValueTable
        {...list}
        onSelCommit={(idx, v) => onUpdate(idx, 'selStr', v)}
        clipboard={{ scope: 'paint-deck', onCut, onCopy, onPaste, canPaste }}
        emptyText="No paint entries. Click + to add one."
        colWidthsKey={PAINT_COL_WIDTHS_KEY}
        valueColumn={{
            header: 'Color',
            view: (entry, openPicker) => (
                <ColorSwatch value={entry.colorValue ?? ''} onOpenPicker={openPicker} />
            ),
            editor: (entry, { openPicker, done }) => (
                <CueColorField
                    value={entry.colorValue ?? ''}
                    autoOpen={openPicker}
                    autoFocus={!openPicker}
                    onCommit={(v) => onUpdate(entry.idx, 'colorValue', v)}
                    onDone={done}
                />
            ),
        }}
    />
)
