/**
 * @file plugins/console/renderer/ConsolePanel.tsx
 * @description The console tab: a toolbar, a transcript, and a prompt under it
 * (`ConsolePrompt`, where the keys are described).
 *
 * The console speaks one dialect at a time: native (CueMol's own commands,
 * generated from the op catalogue) or one a plugin adds (PyMOL, ChimeraX).
 * The switch in the toolbar, or typing just the dialect's name, changes it;
 * the choice is a plugin preference, and each dialect keeps its own history.
 */

import React, { useCallback, useMemo, useRef } from 'react'
import { AppIcon } from '@renderer/h3-kit/primitives'
import { FormButton, SegmentField } from '@renderer/h3-kit/form'
import { usePluginPrefs } from '@renderer/plugin-host/api'
import type { BottomTabComponent } from '@renderer/plugin-host/api'
import { CONSOLE_PLUGIN_ID, DIALECT_PREF } from '../shared/consoleTypes'
import type { DialectId } from '../shared/consoleTypes'
import { knownDialect, metaOf } from '../shared/dialectMeta'
import { useDialectMetas } from './useDialectMetas'
import { ConsolePrompt } from './ConsolePrompt'
import { ConsoleTranscript } from './ConsoleTranscript'
import { consoleSession, useConsoleSession } from './consoleSessionStore'

void React

export const ConsolePanel: BottomTabComponent = ({
  cm,
  activeSceneId,
  activeMolViewId,
}) => {
  const { lines, running, runner, stopper } = useConsoleSession()
  const { prefs, setPref } = usePluginPrefs(CONSOLE_PLUGIN_ID)
  const metas = useDialectMetas()
  // The switch's segments, in the order shown.
  const dialectOptions = useMemo(() => metas.map((m) => ({ label: m.label, value: m.id })), [metas])
  const dialect: DialectId = knownDialect(metas, prefs[DIALECT_PREF])
  const meta = metaOf(metas, dialect)

  const switchDialect = useCallback(
    (next: DialectId) => {
      if (next === dialect) return
      setPref(DIALECT_PREF, next)
      consoleSession.notice(`Now speaking ${metaOf(metas, next).label} commands.`)
    },
    [dialect, metas, setPref],
  )
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const focusPrompt = useCallback(() => inputRef.current?.focus(), [])

  /**
   * Send typing that starts in the transcript to the prompt, the way a
   * terminal does.
   *
   * A click in the transcript leaves focus there (it is focusable), so that
   * Cmd+A / Ctrl+A selects the log rather than the prompt's line. Moving
   * focus during keydown makes the browser deliver the key to the prompt,
   * so the character is not lost. Shortcuts (with Cmd / Ctrl / Alt) and
   * keys that type nothing stay with the transcript.
   */
  const handleBodyKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.key.length !== 1) return
      focusPrompt()
    },
    [focusPrompt],
  )

  return (
    <div className="console-panel">
      <div className="console-toolbar">
        <SegmentField
          compact
          fill={false}
          value={dialect}
          onValueChange={switchDialect}
          options={dialectOptions}
          disabled={running}
        />
        <FormButton
          minimal
          icon={<AppIcon name="ui.eraser" aria-hidden />}
          text="Clear"
          onClick={() => {
            consoleSession.clear()
            focusPrompt()
          }}
          disabled={running}
          aria-label="Clear console"
        />
        <FormButton
          minimal
          text="Help"
          onClick={() => {
            runner?.('help', dialect)
            focusPrompt()
          }}
          disabled={running || !runner}
          aria-label="List commands"
        />
        {running && (
          <>
            <span className="console-running type-caption" role="status">
              Running...
            </span>
            {/* Stops before the next command, and cancels a download in
                progress; what already ran is kept. */}
            <FormButton
              icon={<AppIcon name="ui.stop" className="console-stop-icon" aria-hidden />}
              text="Stop"
              onClick={() => { stopper?.() }}
              disabled={!stopper}
              aria-label="Stop the running commands"
            />
          </>
        )}
      </div>

      <div className="console-body" onKeyDown={handleBodyKeyDown}>
        <ConsoleTranscript lines={lines} />
      </div>

      <ConsolePrompt
        cm={cm}
        activeSceneId={activeSceneId}
        activeMolViewId={activeMolViewId}
        meta={meta}
        metas={metas}
        inputRef={inputRef}
        onSwitchDialect={switchDialect}
      />
    </div>
  )
}
ConsolePanel.displayName = 'ConsolePanel'
