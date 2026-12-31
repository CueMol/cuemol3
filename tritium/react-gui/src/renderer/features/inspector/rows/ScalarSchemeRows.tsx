/**
 * @file features/inspector/rows/ScalarSchemeRows.tsx
 * @description The blocks of a scalar scheme that are not property rows: the
 * selector of its kind, the entries of the per-selection kind, and the
 * check of an atom property name.
 *
 * The kind is the class of a nested object, which no property write can
 * change, so choosing one goes through the `setScalarScheme` service. The
 * entries are a list inside that object, read and edited through
 * `listScalarPaint` / `editScalarPaint`.
 */

import React, { useCallback, useEffect, useRef } from 'react'
import { NumberCell, PropertyField, SelectField } from '@renderer/h3-kit/form'
import { SelValueTable, type SelValueEntry } from '@renderer/features/coloring/colorPane/SelValueTable'
import { usePaintSelection } from '@renderer/features/coloring/colorPane/usePaintSelection'
import { useCueMol } from '@renderer/hooks/cuemol/useCueMol'
import { useLiveFetch } from '@renderer/hooks/cuemol/useLiveFetch'
import { fireService } from '@renderer/utils/fireService'
import type { CustomRowDef, CustomRowProps } from '@renderer/features/inspector/schema/types'
import type { PropMultiWrite } from '@renderer/features/inspector/rendererPropSections'
import type { ScalarPaintEdit } from '@renderer/worker/server/services/rend/scalarScheme'
import {
  hasPutty,
  scalarKind,
  type ScalarKind,
  type ScalarSchemeRowsOptions,
} from '@renderer/features/inspector/schema/shared/scalarKind'

const KIND_LABELS: Record<Exclude<ScalarKind, 'default'>, string> = {
  uniform: 'Uniform',
  paint: 'Selection',
  element: 'Element',
  bfac: 'B-factor',
  occ: 'Occupancy',
  dist: 'Distance from center',
  atomprop: 'Atom property',
  putty: 'Putty (old setting)',
}

/** The kinds always offered; the others only where the renderer has them. */
const OFFERED: ScalarKind[] = ['default', 'paint', 'element', 'bfac', 'occ', 'dist', 'atomprop']

/** The kind selector of a scheme property. */
export function scalarSchemeSelect(opts: ScalarSchemeRowsOptions): CustomRowDef {
  const { prop, quantity, defaultLabel, elementByDefault } = opts

  const ScalarSchemeSelect: React.FC<CustomRowProps> = ({ ctx, onSet, onSetMany, onReset, disabled }) => {
    const { cm } = useCueMol()
    const kind = scalarKind(ctx, prop)
    if (kind === null) return null
    const { sceneId, nodeId } = ctx
    const putty = hasPutty(ctx)

    const offered = OFFERED.filter((k) => !(elementByDefault && k === 'element'))
    if (putty) offered.push('putty')
    // Left out as they repeat the numeric rows, but shown on a renderer that
    // got one from the console or a scene file.
    if (!offered.includes(kind)) offered.push(kind)

    /** Back to the renderer's own numbers: the putty settings go as well. */
    const toDefault = (): void => {
      const mode = ctx.get('putty_mode')
      if (!putty || !mode) {
        onReset(prop)
        return
      }
      const writes: PropMultiWrite[] = [{ key: mode.key, valueType: mode.type, value: 'none' }]
      if (kind !== 'putty') writes.push({ key: prop, op: 'reset' })
      onSetMany?.(writes)
    }

    const choose = (next: ScalarKind): void => {
      if (next === kind) return
      if (next === 'default') toDefault()
      else if (next === 'putty') onReset(prop)
      // One class reads both, so its range and values stay.
      else if ((kind === 'bfac' && next === 'occ') || (kind === 'occ' && next === 'bfac'))
        onSet(`${prop}.source`, 'enum', next)
      else if (cm && sceneId !== undefined && nodeId !== undefined)
        fireService(cm, 'setScalarScheme', { sceneId, rendId: nodeId, scheme: next })
    }

    return (
      <PropertyField
        label={quantity === 'radius' ? 'Radius by' : 'Width by'}
        modified={kind !== 'default'}
        resettable
        defaultValueLabel={defaultLabel}
        onReset={toDefault}
      >
        <SelectField value={kind} disabled={disabled} onChange={(v) => choose(v as ScalarKind)}>
          {offered.map((k) => (
            <option key={k} value={k}>
              {k === 'default' ? defaultLabel : KIND_LABELS[k]}
            </option>
          ))}
        </SelectField>
      </PropertyField>
    )
  }
  return { kind: 'custom', key: `${prop}-kind`, Component: ScalarSchemeSelect }
}

/** A warning under the property name when no atom has a number by that name. */
export function scalarAtomPropWarning(prop: string): CustomRowDef {
  const ScalarAtomPropWarning: React.FC<CustomRowProps> = ({ ctx }) => {
    const { cm } = useCueMol()
    const { sceneId, nodeId } = ctx
    const name = String(ctx.value(`${prop}.propname`) ?? '')
    const { state: found } = useLiveFetch<boolean>({
      cm,
      initial: true,
      fallback: true,
      fetch: () =>
        cm && sceneId !== undefined && nodeId !== undefined && name !== ''
          ? cm
              .invokeService('checkScalarAtomProp', { sceneId, rendId: nodeId, name })
              .then((r) => !r.ok || r.found)
          : null,
      fetchDeps: [sceneId, nodeId, name, ctx.entries],
      listeners: [],
    })
    if (found || name === '') return null
    return <div className="insp-row-warning type-caption">No atom has a number in this property.</div>
  }
  return { kind: 'custom', key: `${prop}-propname-warning`, Component: ScalarAtomPropWarning }
}

/** The value a first entry starts with, in angstrom. */
const NEW_ENTRY_VALUE = 1

interface ScalarEntry extends SelValueEntry {
  value: number
}

const NO_ENTRIES: ScalarEntry[] = []

/**
 * A value being edited in the table. Enter and Escape end the edit, after the
 * cell has committed or reverted; leaving the cell commits.
 */
const ValueEditor: React.FC<{
  value: number
  label: string
  onCommit: (v: number) => void
  done: () => void
}> = ({ value, label, onCommit, done }) => {
  const ref = useRef<HTMLSpanElement | null>(null)
  useEffect(() => {
    const input = ref.current?.querySelector('input')
    input?.focus()
    input?.select()
  }, [])
  return (
    <span
      ref={ref}
      className="color-cell-view"
      onKeyUp={(e) => {
        if (e.key === 'Enter' || e.key === 'Escape') done()
      }}
    >
      <NumberCell value={String(value)} aria-label={label} onCommit={(v) => onCommit(Number(v))} />
    </span>
  )
}

/** The entries of the per-selection kind; nothing on another kind. */
export function scalarPaintBlock(prop: string, quantity: 'Radius' | 'Width'): CustomRowDef {
  const ScalarPaintBlock: React.FC<CustomRowProps> = ({ ctx }) => {
    const { cm } = useCueMol()
    const { sceneId, nodeId } = ctx
    const { selectedRow, selectedRows, setSelectedRow, toggleSelectedRow, selectRowRange } = usePaintSelection()

    // The inspector refetches the property list on every change of the node,
    // undo included, so a new list is the signal to read the entries again.
    const { state: entries } = useLiveFetch<ScalarEntry[]>({
      cm,
      initial: NO_ENTRIES,
      fallback: NO_ENTRIES,
      fetch: () =>
        cm && sceneId !== undefined && nodeId !== undefined
          ? cm
              .invokeService('listScalarPaint', { sceneId, rendId: nodeId })
              .then((r) => (r.ok ? r.entries.map((e, idx) => ({ ...e, idx })) : NO_ENTRIES))
          : null,
      fetchDeps: [sceneId, nodeId, ctx.entries],
      listeners: [],
    })

    const edit = useCallback(
      (e: ScalarPaintEdit): void => {
        if (cm && sceneId !== undefined && nodeId !== undefined)
          fireService(cm, 'editScalarPaint', { sceneId, rendId: nodeId, edit: e })
      },
      [cm, sceneId, nodeId],
    )

    if (sceneId === undefined) return null

    // As in the Paint list: a new entry goes over the selected one and starts
    // as a copy of it.
    const onAdd = (): void => {
      const from = selectedRow === null ? undefined : entries[selectedRow]
      const idx = from ? from.idx : 0
      edit({ kind: 'add', idx, selStr: from?.selStr ?? '*', value: from?.value ?? NEW_ENTRY_VALUE })
      setSelectedRow(idx)
    }
    const moveTo = (idx: number, toIdx: number): void => {
      if (idx === toIdx || toIdx < 0 || toIdx >= entries.length) return
      edit({ kind: 'move', idx, toIdx })
      setSelectedRow(toIdx)
    }
    const remove = (idxs: number[]): void => {
      if (idxs.length === 0) return
      edit({ kind: 'remove', idxs })
      setSelectedRow(null)
    }

    return (
      <SelValueTable<ScalarEntry>
        entries={entries}
        selectedIdx={selectedRow}
        selectedIdxs={selectedRows}
        onSelect={setSelectedRow}
        onToggleSelect={toggleSelectedRow}
        onSelectRange={selectRowRange}
        onAdd={onAdd}
        onMoveUp={() => selectedRow !== null && moveTo(selectedRow, selectedRow - 1)}
        onMoveDown={() => selectedRow !== null && moveTo(selectedRow, selectedRow + 1)}
        onMoveTo={moveTo}
        onRemove={() => remove([...selectedRows])}
        onRemoveAll={() => remove(entries.map((e) => e.idx))}
        onSelCommit={(idx, selStr) => edit({ kind: 'update', idx, selStr, value: entries[idx].value })}
        emptyText="No entries. Click + to add one."
        colWidthsKey="cuemol.inspector.scalarPaint.colWidths"
        sceneId={sceneId}
        molId={ctx.molId}
        valueColumn={{
          header: `${quantity} (Å)`,
          view: (e) => (
            <span className="color-cell-view">
              <span className="color-cell-text type-row">{e.value.toFixed(2)}</span>
            </span>
          ),
          editor: (e, { done }) => (
            <ValueEditor
              value={e.value}
              label={quantity}
              done={done}
              onCommit={(value) => edit({ kind: 'update', idx: e.idx, selStr: e.selStr, value })}
            />
          ),
        }}
      />
    )
  }
  return {
    kind: 'custom',
    key: `${prop}-entries`,
    Component: ScalarPaintBlock,
    visibleWhen: (ctx) => scalarKind(ctx, prop) === 'paint',
  }
}
