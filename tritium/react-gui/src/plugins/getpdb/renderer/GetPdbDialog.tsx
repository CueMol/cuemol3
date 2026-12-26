/**
 * @file plugins/getpdb/renderer/GetPdbDialog.tsx
 * @description The Get PDB form: a PDB or EMDB accession code (or keywords to
 * search for one), then which of the entry's files to fetch, and from which
 * server. The Database switch also takes an AlphaFold DB model (by UniProt
 * accession) or a PubChem compound (by CID).
 *
 * The code is looked up as it is typed (`useEntryLookup`), and the map
 * section follows what the entry is: a crystallographic entry offers its
 * 2Fo-Fc / Fo-Fc maps, a cryo-EM entry its EMDB maps, and an EMDB code typed
 * directly offers that map alone. When the lookup fails the dialog offers
 * what it always did (coordinates and crystallographic maps), so a download
 * never depends on the lookup.
 *
 * The one field takes keywords too. Text that is not an accession code is
 * searched for on Enter, and the hits are listed under the field; picking a
 * row makes that entry the one the rest of the form is about, exactly as if
 * its ID had been typed. Typing an ID again closes the list.
 *
 * AlphaFold DB and PubChem are not PDB entries: their own record is looked up
 * (the protein or compound name), nothing is searched, no map is offered, and
 * the download needs only an id of the right form (`dbSources.ts` checks it)
 * that the database does not say it lacks. PDBe, PDBj and PDB-REDO serve the
 * same PDB entry as the RCSB, so they are coordinate servers of a PDB entry,
 * which the RCSB lookup still describes.
 */

import React, { useState, useEffect, useCallback } from 'react'
import { DialogShell } from '@renderer/plugin-host/api'
import { isImeKey, ButtonRow, CheckboxField, ComboBoxField, Field, FieldSection, FormButton, RadioField, SegmentField } from '@renderer/h3-kit/form'
import { getHistory, pushHistory } from './pdbIdHistory'
import { parseAccession } from '@renderer/worker/shared/pdbUrls'
import { structureFetch } from '@renderer/worker/shared/dbSources'
import type { InfoSource, StructureFormat, StructureSource } from '@renderer/worker/shared/dbSources'
import type { SearchMethodFilter, SearchSort } from '@renderer/worker/shared/pdbEntryInfo'
import { useDbEntryLookup, useEntryLookup, type EntryLookup } from './useEntryLookup'
import { usePdbSearch } from './usePdbSearch'
import { DbEntryInfoLines, EntryInfoLines, SearchResults, emdbMapSummary } from './GetPdbInfo'

// The server choices are shared with the worker (see worker/shared/pdbUrls.ts),
// which builds the URLs for a headless fetch too.
import type {
  EmdbServerType,
  MapServerType,
} from '@renderer/worker/shared/pdbUrls'

export type { EmdbServerType, MapServerType }

/** What the id field names: a PDB / EMDB entry, an AlphaFold DB model, a PubChem compound, or a CCD ligand. */
export type EntryDatabase = 'pdb' | InfoSource

/** The servers a PDB entry's coordinates are fetched from. */
export type CoordServer = Extract<StructureSource, 'pdb' | 'pdbe' | 'pdbj' | 'redo'>

/** Where the coordinates come from (`dbSources.ts`), and in which format (null: the source's only one). */
export interface CoordRequest {
  source: StructureSource
  format: StructureFormat | null
}

const DATABASE_OPTIONS: { value: EntryDatabase; label: string }[] = [
  { value: 'pdb', label: 'PDB / EMDB' },
  { value: 'alphafold', label: 'AlphaFold DB' },
  { value: 'pubchem', label: 'PubChem' },
  { value: 'ccd', label: 'CCD (ligand)' },
]

/** The id field's label and placeholder per database. */
const ID_FIELD: Record<EntryDatabase, { label: string; placeholder: string }> = {
  pdb: { label: 'PDB or EMDB ID, or keywords', placeholder: '1mbn, EMD-11638, or keywords' },
  alphafold: { label: 'UniProt accession or AlphaFold ID', placeholder: 'P29474, Q8N9C0-2, or AF-P29474-F1-v6' },
  pubchem: { label: 'PubChem compound ID (CID)', placeholder: '2244' },
  ccd: { label: 'CCD code (Chemical Component Dictionary)', placeholder: 'ATP, HEM, or NAG' },
}

/** One EMDB map to fetch. */
export interface EmMapRequest {
  /** `EMD-<num>`. */
  emdbId: string
  serverType: EmdbServerType
  /** The author's recommended level, when the EMDB record was read. */
  contourLevel: number | null
}

export interface GetPdbDialogResult {
  /** The PDB / EMDB accession (lowercased PDB id, `EMD-<num>`), or the AlphaFold / PubChem id as typed. */
  entryId: string
  coord:    CoordRequest | null
  map2fofc: { serverType: MapServerType }   | null
  mapFofc:  { serverType: MapServerType }   | null
  emMaps:   EmMapRequest[]
}

interface Props {
  visible: boolean
  onConfirm: (result: GetPdbDialogResult) => void
  onCancel: () => void
}

/** Which map section the dialog shows for a lookup state. */
type MapSection = 'xtal' | 'em' | 'none'

/**
 * The map section for `lookup`: by the entry's kind once it is known, the
 * crystallographic one when the lookup failed (the dialog's old behaviour),
 * and none while it is still pending or found nothing.
 */
function mapSectionFor(lookup: EntryLookup): MapSection {
  switch (lookup.status) {
    case 'pdb':
      return lookup.entry.kind === 'xtal' ? 'xtal' : lookup.entry.kind === 'em' ? 'em' : 'none'
    case 'emdb':
      return 'em'
    case 'error':
      return lookup.accession.kind === 'pdb' ? 'xtal' : 'em'
    default:
      return 'none'
  }
}

/** The EMDB maps the dialog offers for `lookup`, primary first. */
function emdbIdsFor(lookup: EntryLookup): string[] {
  if (lookup.status === 'pdb') return lookup.entry.emdbIds
  if ((lookup.status === 'emdb' || lookup.status === 'error') && lookup.accession.kind === 'emdb') {
    return [lookup.accession.id]
  }
  return []
}

export function GetPdbDialog({ visible, onConfirm, onCancel }: Props): React.JSX.Element {
  const [text, setText] = useState('')
  const [database, setDatabase] = useState<EntryDatabase>('pdb')

  const [coordEnabled, setCoordEnabled] = useState(true)
  const [coordServer, setCoordServer] = useState<CoordServer>('pdb')
  const [coordFormat, setCoordFormat] = useState<StructureFormat>('mmcif')

  const [map2fofcEnabled, setMap2fofcEnabled] = useState(false)
  const [mapFofcEnabled, setMapFofcEnabled] = useState(false)
  const [mapServer, setMapServer] = useState<MapServerType>('RCSB_CIF')

  // EMDB maps the user switched off; every offered map is on unless listed.
  // Kept as an exclusion set so a freshly looked-up entry needs no reset.
  const [emOff, setEmOff] = useState<ReadonlySet<string>>(() => new Set())
  const [emServer, setEmServer] = useState<EmdbServerType>('WWPDB')

  const [historyItems, setHistoryItems] = useState<string[]>(() => getHistory())

  const search = usePdbSearch()
  const [searchMethod, setSearchMethod] = useState<SearchMethodFilter>('all')
  const [searchSort, setSearchSort] = useState<SearchSort>('score')
  const [selectedId, setSelectedId] = useState<string | null>(null)

  useEffect(() => {
    if (visible) {
      setText('')
      setDatabase('pdb')
      setCoordEnabled(true)
      setCoordServer('pdb')
      setCoordFormat('mmcif')
      setMap2fofcEnabled(false)
      setMapFofcEnabled(false)
      setMapServer('RCSB_CIF')
      setEmOff(new Set())
      setEmServer('WWPDB')
      setHistoryItems(getHistory())
      search.reset()
      setSearchMethod('all')
      setSearchSort('score')
      setSelectedId(null)
    }
    // `search.reset` is stable; listing `search` would rerun on every result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible])

  const refreshHistory = useCallback((): void => {
    setHistoryItems(getHistory())
  }, [])

  // The search list owns the form while it is open: the entry is the picked
  // row, not the text. It stays open while the text is still not an ID, or
  // is the very text that was searched ("Search as keywords" on an ID).
  const isPdb = database === 'pdb'
  const typed = isPdb ? parseAccession(text) : null
  const searchOpen = isPdb && search.state !== null && (typed === null || search.state.query === text.trim())
  const entryText = searchOpen ? (selectedId ?? '') : text

  // Only a PDB / EMDB entry is looked up. Switching database away turns the
  // lookup off, which drops its result and any reply still on the way.
  const { lookup, emdbInfo } = useEntryLookup(entryText, visible && isPdb)
  const accession = isPdb ? parseAccession(entryText) : null
  const section = isPdb ? mapSectionFor(lookup) : 'none'
  const emdbIds = isPdb ? emdbIdsFor(lookup) : []

  // Another database: the id only has to have the right form.
  const otherId = text.trim()
  const otherCheck = isPdb || otherId === '' ? null : structureFetch(database, otherId, null)
  const otherError = otherCheck && !otherCheck.ok ? otherCheck.error : null
  const otherSource = !isPdb && visible ? database : null
  const dbLookup = useDbEntryLookup(otherSource, text)

  // A PDB entry has coordinates; an EMDB code typed directly does not.
  const showCoord = isPdb
    ? accession?.kind === 'pdb' && lookup.status !== 'not-found'
    : otherCheck?.ok === true && dbLookup.status !== 'not-found'
  const pdbFormatAvailable = !isPdb || lookup.status !== 'pdb' || lookup.entry.pdbFormatAvailable
  const effFormat: StructureFormat = pdbFormatAvailable ? coordFormat : 'mmcif'

  const coordOn = showCoord && (isPdb ? coordEnabled : true)
  const xtalOn = section === 'xtal' && (map2fofcEnabled || mapFofcEnabled)
  const emSelected = section === 'em' ? emdbIds.filter((id) => !emOff.has(id)) : []
  // Wait for the EMDB record of a selected map, which carries its recommended
  // level: pressed earlier, the map would be drawn at the top-1% level. A
  // record that could not be read ('error') does not hold the download.
  // (An EMDB ID typed directly shows no map row until its record is read.)
  const emdbReading = emSelected.some((id) => emdbInfo[id] === 'loading')
  const canSubmit = isPdb
    ? accession !== null && (coordOn || xtalOn || emSelected.length > 0) && !emdbReading
    : coordOn

  const toggleEm = (id: string, on: boolean): void => {
    setEmOff((prev) => {
      const next = new Set(prev)
      if (on) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const coordRequest = (): CoordRequest => {
    if (database === 'pubchem' || database === 'ccd') return { source: database, format: null }
    if (database === 'alphafold') return { source: 'alphafold', format: coordFormat }
    return { source: coordServer, format: effFormat }
  }

  const handleOk = () => {
    if (!canSubmit) return
    if (!isPdb) {
      onConfirm({ entryId: otherId, coord: coordRequest(), map2fofc: null, mapFofc: null, emMaps: [] })
      return
    }
    if (!accession) return
    const level = (id: string): number | null => {
      const info = emdbInfo[id]
      return typeof info === 'object' ? info.recommendedLevel : null
    }
    onConfirm({
      entryId: accession.id,
      coord:    coordOn ? coordRequest() : null,
      map2fofc: section === 'xtal' && map2fofcEnabled ? { serverType: mapServer } : null,
      mapFofc:  section === 'xtal' && mapFofcEnabled  ? { serverType: mapServer } : null,
      emMaps:   emSelected.map((id) => ({ emdbId: id, serverType: emServer, contourLevel: level(id) })),
    })
  }

  // A search is remembered in the history as soon as it runs (an ID is
  // remembered when it is downloaded, by the command).
  const runSearch = (query: string, method = searchMethod, sort = searchSort): void => {
    setSelectedId(null)
    pushHistory(query)
    setHistoryItems(getHistory())
    search.run(query, method, sort)
  }

  // Picking remembered keywords searches for them at once; a picked ID only
  // fills the field, and the lookup follows as if it had been typed.
  const pickHistory = (v: string): void => {
    setText(v)
    if (isPdb && parseAccession(v) === null) runSearch(v)
  }

  const changeMethod = (m: SearchMethodFilter): void => {
    setSearchMethod(m)
    if (search.state) runSearch(search.state.query, m, searchSort)
  }

  const changeSort = (s: SearchSort): void => {
    setSearchSort(s)
    if (search.state) runSearch(search.state.query, searchMethod, s)
  }

  // Enter downloads what the form is about, unless the text is keywords that
  // have not been searched yet, which it searches first.
  // Up / Down walk the hit list without leaving the field.
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (isImeKey(e.nativeEvent)) return
    const q = text.trim()
    if (e.key === 'Enter') {
      e.preventDefault()
      const searched = search.state !== null && search.state.query === q
      if (isPdb && typed === null && q.length > 0 && !searched) runSearch(q)
      else if (canSubmit) handleOk()
      return
    }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && searchOpen && search.state && search.state.entries.length > 0) {
      e.preventDefault()
      const ids = search.state.entries.map((x) => x.id)
      const cur = selectedId === null ? -1 : ids.indexOf(selectedId)
      const next = e.key === 'ArrowDown' ? Math.min(cur + 1, ids.length - 1) : Math.max(cur - 1, 0)
      setSelectedId(ids[next])
    }
  }

  const keywordsPending = isPdb && typed === null && text.trim().length > 0 && !searchOpen

  return (
    <DialogShell
      visible={visible}
      title="Get PDB"
      width="lg"
      onCancel={onCancel}
      onOk={handleOk}
      okLabel="Download"
      okDisabled={!canSubmit}
    >
      <FieldSection title="Entry">
        <Field label="Database">
          <SegmentField value={database} onValueChange={setDatabase} options={DATABASE_OPTIONS} />
        </Field>
        <Field label={ID_FIELD[database].label}>
          {/* Editable combobox: text + themed, click-to-open history
              dropdown. The chevron and dark-mode popover are handled
              by ComboBoxField (h3-kit), so this dialog adds none of
              that styling. */}
          <ComboBoxField
            id="get-pdb-id"
            value={text}
            onChange={setText}
            onPick={pickHistory}
            options={historyItems}
            onOpen={refreshHistory}
            placeholder={ID_FIELD[database].placeholder}
            autoFocus
            onKeyDown={handleKeyDown}
            emptyText="No history"
            triggerLabel="Show history"
            triggerTitle="Recent IDs and searches"
            aria-label={ID_FIELD[database].label}
          />
        </Field>
        {otherError && <div className="h3-dialog-error">{otherError}</div>}
        {otherSource && <DbEntryInfoLines lookup={dbLookup} source={otherSource} />}
        {keywordsPending && (
          <>
            <div className="h3-dialog-hint">Press Enter to search the PDB for these keywords.</div>
            <ButtonRow>
              <FormButton text="Search" onClick={() => runSearch(text)} />
            </ButtonRow>
          </>
        )}
        {isPdb && !searchOpen && (
          <EntryInfoLines
            lookup={lookup}
            emdbInfo={emdbInfo}
            onSearchInstead={() => runSearch(text)}
          />
        )}
      </FieldSection>

      {searchOpen && search.state && (
        <SearchResults
          search={search.state}
          method={searchMethod}
          onMethodChange={changeMethod}
          sort={searchSort}
          onSortChange={changeSort}
          selectedId={selectedId}
          onSelect={setSelectedId}
          onMore={search.more}
        >
          <EntryInfoLines lookup={lookup} emdbInfo={emdbInfo} onSearchInstead={() => {}} />
        </SearchResults>
      )}

      {showCoord && isPdb && (
        <FieldSection title="Coordinates">
          <Field label="Fetch coordinates" inline controlFirst>
            <CheckboxField checked={coordEnabled} onChange={setCoordEnabled} />
          </Field>
          <Field label="Server">
            <RadioField
              value={coordServer}
              onValueChange={setCoordServer}
              disabled={!coordEnabled}
              options={[
                { value: 'pdb', label: 'RCSB' },
                { value: 'pdbe', label: 'PDBe' },
                { value: 'pdbj', label: 'PDBj' },
                { value: 'redo', label: 'PDB-REDO' },
              ]}
            />
          </Field>
          <Field label="Format">
            <RadioField
              value={effFormat}
              onValueChange={setCoordFormat}
              disabled={!coordEnabled}
              options={pdbFormatAvailable
                ? [
                    { value: 'mmcif', label: 'mmCIF' },
                    { value: 'pdb', label: 'PDB' },
                  ]
                : [{ value: 'mmcif', label: 'mmCIF' }]}
            />
          </Field>
          {!pdbFormatAvailable && (
            <div className="h3-dialog-hint">This entry is too large for the PDB format.</div>
          )}
          {coordServer === 'redo' && (
            <div className="h3-dialog-hint">PDB-REDO has only the entries it has re-refined (X-ray).</div>
          )}
        </FieldSection>
      )}

      {showCoord && database === 'alphafold' && (
        <FieldSection title="Model">
          <Field label="Format">
            <RadioField
              value={coordFormat}
              onValueChange={setCoordFormat}
              options={[
                { value: 'mmcif', label: 'mmCIF' },
                { value: 'pdb', label: 'PDB' },
              ]}
            />
          </Field>
          <div className="h3-dialog-hint">The predicted model from AlphaFold DB. Its B-factors hold the pLDDT confidence.</div>
        </FieldSection>
      )}

      {showCoord && database === 'pubchem' && (
        <FieldSection title="Compound">
          <div className="h3-dialog-hint">The compound's 3D conformer, as SDF.</div>
        </FieldSection>
      )}

      {showCoord && database === 'ccd' && (
        <FieldSection title="Ligand">
          <div className="h3-dialog-hint">The component's ideal coordinates (with hydrogens), as SDF from RCSB.</div>
        </FieldSection>
      )}

      {section === 'xtal' && (
        <FieldSection title="Density maps">
          <Field label="2Fo-Fc map" inline controlFirst>
            <CheckboxField checked={map2fofcEnabled} onChange={setMap2fofcEnabled} />
          </Field>
          <Field label="Fo-Fc map" inline controlFirst>
            <CheckboxField checked={mapFofcEnabled} onChange={setMapFofcEnabled} />
          </Field>
          <Field label="Source">
            <RadioField
              value={mapServer}
              onValueChange={setMapServer}
              disabled={!map2fofcEnabled && !mapFofcEnabled}
              options={[
                { value: 'RCSB_CIF', label: 'RCSB (cif.gz)' },
                { value: 'EBI_MTZ', label: 'EBI (MTZ)' },
              ]}
            />
          </Field>
        </FieldSection>
      )}

      {section === 'em' && (
        <FieldSection title="Cryo-EM maps">
          {emdbIds.length === 0 && (
            <div className="h3-dialog-hint">This entry has no associated EMDB map.</div>
          )}
          {emdbIds.map((id) => (
            <React.Fragment key={id}>
              <Field label={`${id} map`} inline controlFirst>
                <CheckboxField checked={!emOff.has(id)} onChange={(on) => toggleEm(id, on)} />
              </Field>
              <div className="h3-dialog-hint">{emdbMapSummary(emdbInfo[id])}</div>
            </React.Fragment>
          ))}
          {emdbIds.length > 0 && (
            <Field label="Source">
              <RadioField
                value={emServer}
                onValueChange={setEmServer}
                disabled={emSelected.length === 0}
                options={[
                  { value: 'WWPDB', label: 'wwPDB' },
                  { value: 'EBI', label: 'EBI' },
                  { value: 'PDBJ', label: 'PDBj' },
                ]}
              />
            </Field>
          )}
        </FieldSection>
      )}
    </DialogShell>
  )
}
