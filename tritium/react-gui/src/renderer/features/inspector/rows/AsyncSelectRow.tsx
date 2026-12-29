/**
 * @file features/inspector/rows/AsyncSelectRow.tsx
 * @description A dropdown whose choices come from the worker.
 *
 * Three rows wanted the same thing and each grew its own copy: the material
 * name, the reference molecule of a surface, and the main-chain renderer a
 * disorder overlay follows. All of them fetch a list of names for the current
 * scene, commit the chosen name as a plain string, and keep the current value
 * selectable even when the fetch is empty or does not include it -- a property
 * naming something that has since been renamed must still be visible.
 *
 * What actually differed was where the names come from and whether an empty
 * choice reads as "(none)" or as a blank line, so those are the parameters.
 */

import React from 'react'
import { PropertyField, SelectField } from '@renderer/h3-kit/form'
import { resetProps } from './rowProps'
import { objectFilters } from '@renderer/h3-kit/ObjectSelect'
import { useCueMol } from '@renderer/hooks/cuemol/useCueMol'
import type { GenericPropEntry } from '@renderer/worker/shared/genericProps'
import type { RendererPropSectionProps } from '@renderer/features/inspector/rendererPropSections'
import { useLiveFetch, type LiveFetchListener } from '@renderer/hooks/cuemol/useLiveFetch'
import { SEM_ANY, SEM_OBJECT, SEM_PROPCHG, SEM_RENDERER, SEM_SCENE, SEM_STYLE } from '@renderer/event'
import { EVENT_BURST_DEBOUNCE_MS } from '@renderer/utils/timing'

type SetFn = RendererPropSectionProps['onSet']
type ResetFn = RendererPropSectionProps['onReset']

/** Where a row's choices come from. */
export type AsyncNameSource =
  /** Materials defined in the scene. */
  | { kind: 'materials' }
  /** The scene's molecule objects, by name. */
  | { kind: 'molObjects' }
  /** Sibling renderers of the inspected node, of these types. */
  | { kind: 'siblingRenderers'; typeNames: string[] }

/** The part of an event's payload that says what changed. */
interface NodeEventArgs {
  evtType?: number
  obj?: { propname?: string }
}

/**
 * Whether an event can change a list of names. Property writes other than a
 * rename are left out: a drag sends one a frame.
 */
function changesNames(raw: unknown): boolean {
  const args = raw as NodeEventArgs
  return args.evtType !== SEM_PROPCHG || args.obj?.propname === 'name'
}

const NO_NAMES: string[] = []

/**
 * The names for `source`, kept current as nodes (or, for the materials,
 * styles) are added, removed or renamed.
 */
export function useAsyncNames(
  source: AsyncNameSource,
  sceneId: number | undefined,
  nodeId: number | undefined,
): string[] {
  const { cm } = useCueMol()
  const enabled = sceneId !== undefined
  const follow = (srcMask: number): LiveFetchListener => ({
    enabled,
    srcMask,
    evtMask: SEM_ANY,
    scopeId: sceneId ?? -1,
    debounceMs: EVENT_BURST_DEBOUNCE_MS,
    filter: changesNames,
  })
  const { state } = useLiveFetch<string[]>({
    cm,
    initial: NO_NAMES,
    fallback: NO_NAMES,
    fetch: () => {
      if (!cm || sceneId === undefined) return null
      if (source.kind === 'materials') {
        return cm.invokeService('getMaterialNames', { sceneId }).then((r) => r.names)
      }
      if (source.kind === 'molObjects') {
        return cm.invokeService('listSceneObjects', { sceneId }).then((r) =>
          (r?.objects ?? [])
            .filter((o) => objectFilters.molCoord(o))
            .map((o) => o.name)
            .filter(Boolean),
        )
      }
      if (nodeId === undefined) return null
      return cm
        .invokeService('getSiblingRendererNames', { sceneId, nodeId, typeNames: source.typeNames })
        .then((r) => r.names)
    },
    // Serialised so a new object literal per render does not refetch.
    fetchDeps: [sceneId, nodeId, JSON.stringify(source)],
    listeners: [
      follow(
        source.kind === 'materials' ? SEM_STYLE : source.kind === 'molObjects' ? SEM_OBJECT : SEM_RENDERER,
      ),
      follow(SEM_SCENE),
    ],
  })
  return state
}

export interface AsyncSelectRowProps {
  entry: GenericPropEntry
  label: string
  source: AsyncNameSource
  /**
   * How an empty value reads: a named "(none)" choice the user can pick, or a
   * blank line that only appears while the value is empty.
   */
  emptyOption: 'none' | 'blank'
  sceneId: number | undefined
  nodeId: number | undefined
  disabled?: boolean
  onSet: SetFn
  onReset: ResetFn
}

export const AsyncSelectRow: React.FC<AsyncSelectRowProps> = ({
  entry,
  label,
  source,
  emptyOption,
  sceneId,
  nodeId,
  disabled = false,
  onSet,
  onReset,
}) => {
  const names = useAsyncNames(source, sceneId, nodeId)
  const current = String(entry.value ?? '')
  return (
    <PropertyField label={label} {...resetProps(entry, onReset)}>
      <SelectField
        value={current}
        disabled={disabled || entry.readonly}
        onChange={(v) => onSet(entry.key, entry.type, v)}
      >
        {emptyOption === 'none' ? (
          <option value="">(none)</option>
        ) : (
          current === '' && <option value="" />
        )}
        {/* Keep the current value selectable even if it is not in the list. */}
        {current !== '' && !names.includes(current) && (
          <option value={current}>{current}</option>
        )}
        {names.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </SelectField>
    </PropertyField>
  )
}
