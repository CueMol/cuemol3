/**
 * @file plugins/getpdb/renderer/GetPdbInfo.tsx
 * @description What the Get PDB form shows about the entry it was given: the
 * lines under the id field (what the code names, or why not) and the list of
 * keyword search hits. Display only; the form (`GetPdbDialog.tsx`) owns the
 * state and the lookups.
 */

import React from 'react'
import { ButtonRow, FieldGrid, FieldGridRow, FieldSection, FormButton, SelectField } from '@renderer/h3-kit/form'
import { Listbox, ListRow, TruncatedText } from '@renderer/h3-kit/list'
import type { InfoSource } from '@renderer/worker/shared/dbSources'
import type { EmdbMapInfo, EntryInfo, SearchMethodFilter, SearchSort } from '@renderer/worker/shared/pdbEntryInfo'
import type { DbEntryLookup, EmdbInfoMap, EntryLookup } from './useEntryLookup'
import type { PdbSearchState } from './usePdbSearch'

/** `ELECTRON MICROSCOPY` -> `Electron microscopy`. */
function formatMethod(m: string): string {
  const lower = m.toLowerCase()
  return lower.charAt(0).toUpperCase() + lower.slice(1)
}

function formatBytes(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`
  return `${(n / 1e6).toFixed(1)} MB`
}

/** The method as a short tag for a result row (`EM`, `X-ray`, ...). */
function shortMethod(entry: EntryInfo): string {
  const m = entry.methods.map((x) => x.toUpperCase())
  if (m.some((x) => x.includes('ELECTRON MICROSCOPY'))) return 'EM'
  if (m.some((x) => x.includes('X-RAY'))) return 'X-ray'
  if (m.some((x) => x.includes('NMR'))) return 'NMR'
  if (m.some((x) => x.includes('NEUTRON'))) return 'Neutron'
  if (m.some((x) => x.includes('ELECTRON CRYSTALLOGRAPHY'))) return 'ED'
  return entry.methods.length > 0 ? formatMethod(entry.methods[0]) : '?'
}

/** One line of what the entry is: method, resolution, EMDB maps. */
function entrySummary(entry: EntryInfo): string {
  const parts = [entry.methods.map(formatMethod).join(', ') || 'Unknown method']
  if (entry.resolution !== null) parts.push(`${entry.resolution.toFixed(2)} Å`)
  if (entry.emdbIds.length > 0) parts.push(entry.emdbIds.join(', '))
  return parts.join(' | ')
}

/** What the dialog knows about one EMDB map, for the hint under its row. */
export function emdbMapSummary(info: EmdbMapInfo | 'loading' | 'error' | undefined): string {
  if (info === undefined || info === 'loading') return 'Reading map information...'
  if (info === 'error') return 'Map information unavailable; the default contour level is used.'
  const parts: string[] = []
  if (info.sizeBytes !== null) parts.push(formatBytes(info.sizeBytes))
  if (info.dims !== null) parts.push(info.dims.join(' x '))
  parts.push(info.recommendedLevel !== null
    ? `recommended level ${info.recommendedLevel}`
    : 'no recommended level (top 1% is used)')
  return parts.join(' | ')
}

/**
 * The lines under the accession field: what the code names, or why not.
 *
 * @param onSearchInstead - offered when an ID-shaped input names no entry, so
 *   a four-letter word that happens to look like an ID can still be searched
 */
export function EntryInfoLines({ lookup, emdbInfo, onSearchInstead }: {
  lookup: EntryLookup
  emdbInfo: EmdbInfoMap
  onSearchInstead: () => void
}): React.JSX.Element | null {
  switch (lookup.status) {
    case 'idle':
      return null
    case 'loading':
      return <div className="h3-dialog-hint">Looking up {lookup.accession.id.toUpperCase()}...</div>
    case 'pdb':
      return (
        <>
          <div className="type-body">{lookup.entry.title || lookup.entry.id.toUpperCase()}</div>
          <div className="h3-dialog-hint">{entrySummary(lookup.entry)}</div>
        </>
      )
    case 'emdb': {
      const info = emdbInfo[lookup.accession.id]
      const title = typeof info === 'object' ? info.title : ''
      return (
        <>
          <div className="type-body">{title || lookup.accession.id}</div>
          <div className="h3-dialog-hint">Cryo-EM map, no coordinates</div>
        </>
      )
    }
    case 'not-found':
      return (
        <>
          <div className="h3-dialog-error">No entry {lookup.accession.id.toUpperCase()} was found.</div>
          <ButtonRow>
            <FormButton text="Search as keywords" onClick={onSearchInstead} />
          </ButtonRow>
        </>
      )
    case 'error':
      return (
        <div className="h3-dialog-hint">
          Could not read the entry information ({lookup.message}). The files can still be downloaded.
        </div>
      )
  }
}

const DATABASE_NAMES: Record<InfoSource, string> = { alphafold: 'AlphaFold DB', pubchem: 'PubChem', ccd: 'the CCD' }

/** What the AlphaFold DB / PubChem / CCD lookup says, under the id field. */
export function DbEntryInfoLines({ lookup, source }: { lookup: DbEntryLookup; source: InfoSource }): React.JSX.Element | null {
  switch (lookup.status) {
    case 'idle':
      return null
    case 'loading':
      return <div className="h3-dialog-hint">Looking up {lookup.id}...</div>
    case 'found':
      return (
        <>
          <div className="type-body">{lookup.info.title}</div>
          {lookup.info.details.length > 0 && <div className="h3-dialog-hint">{lookup.info.details.join(' | ')}</div>}
        </>
      )
    case 'not-found':
      return <div className="h3-dialog-error">No entry {lookup.id} was found in {DATABASE_NAMES[source]}.</div>
    case 'error':
      return (
        <div className="h3-dialog-hint">
          Could not read the entry information ({lookup.message}). The file can still be downloaded.
        </div>
      )
  }
}

const METHOD_FILTER_LABELS: Record<SearchMethodFilter, string> = {
  all: 'All methods',
  xray: 'X-ray',
  em: 'Electron microscopy',
}

const SORT_LABELS: Record<SearchSort, string> = {
  score: 'Relevance',
  resolution: 'Best resolution',
  date: 'Newest',
}

/**
 * The keyword search hits: a method filter and an order, the rows, and paging.
 *
 * @param children - what the picked row is (its information lines), drawn
 *   under the list so picking a row never moves the rows themselves
 */
export function SearchResults({ search, method, onMethodChange, sort, onSortChange, selectedId, onSelect, onMore, children }: {
  search: PdbSearchState
  method: SearchMethodFilter
  onMethodChange: (m: SearchMethodFilter) => void
  sort: SearchSort
  onSortChange: (s: SearchSort) => void
  selectedId: string | null
  onSelect: (id: string) => void
  onMore: () => void
  children?: React.ReactNode
}): React.JSX.Element {
  const count = search.loading && search.entries.length === 0
    ? 'Searching...'
    : search.entries.length < search.total
      ? `${search.entries.length} / ${search.total} entries`
      : `${search.total} ${search.total === 1 ? 'entry' : 'entries'}`
  return (
    <FieldSection title="Search results" titleActions={<span className="type-caption">{count}</span>}>
      <FieldGrid>
        <FieldGridRow label="Method">
          <SelectField value={method} onChange={(v) => onMethodChange(v as SearchMethodFilter)}>
            {(Object.keys(METHOD_FILTER_LABELS) as SearchMethodFilter[]).map((m) => (
              <option key={m} value={m}>{METHOD_FILTER_LABELS[m]}</option>
            ))}
          </SelectField>
        </FieldGridRow>
        <FieldGridRow label="Sort">
          <SelectField value={sort} onChange={(v) => onSortChange(v as SearchSort)}>
            {(Object.keys(SORT_LABELS) as SearchSort[]).map((s) => (
              <option key={s} value={s}>{SORT_LABELS[s]}</option>
            ))}
          </SelectField>
        </FieldGridRow>
      </FieldGrid>
      <Listbox framed>
        {search.entries.length === 0 ? (
          <div className="h3-list-empty">
            {search.loading ? 'Searching...' : search.error ? `Search failed: ${search.error}` : 'No entries found.'}
          </div>
        ) : (
          search.entries.map((e) => (
            <ListRow key={e.id} selected={e.id === selectedId} onClick={() => onSelect(e.id)}>
              <span className="type-row getpdb-result-id">{e.id.toUpperCase()}</span>
              <TruncatedText className="type-row getpdb-result-title" text={e.title || e.id.toUpperCase()} />
              <span className="type-caption getpdb-result-meta">
                {e.resolution !== null ? `${shortMethod(e)} ${e.resolution.toFixed(1)} \u00c5` : shortMethod(e)}
              </span>
            </ListRow>
          ))
        )}
      </Listbox>
      {search.entries.length > 0 && search.entries.length < search.total && (
        <ButtonRow>
          <FormButton text={search.loading ? 'Loading...' : 'More'} disabled={search.loading} onClick={onMore} />
        </ButtonRow>
      )}
      {children}
    </FieldSection>
  )
}
