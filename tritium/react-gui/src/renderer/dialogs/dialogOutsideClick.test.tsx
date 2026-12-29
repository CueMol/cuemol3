/**
 * Pins the project-wide visual / dismissal contract for every Blueprint
 * Dialog:
 *
 *   - canOutsideClickClose={false}  -- backdrop click is a no-op; only
 *     ESC, explicit Cancel buttons, or onConfirm dismiss the dialog
 *     (matches UXP and native file-open dialog UX).
 *   - isCloseButtonShown={false}    -- no window-chrome (X) button in
 *     the header, since the dialog is not draggable and the title is
 *     rendered as an inline section heading rather than a title bar.
 *
 * The test mocks Blueprint's Dialog as a prop-recording stub so the
 * dialog's outer JSX is exercised (its hooks/state run) but the body
 * children never mount. We assert the captured props on the recorded
 * call.
 *
 * Every dialog in the app renders its frame through DialogShell (the only
 * module that imports Blueprint's Dialog), so one dialog stands for all.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React from 'react'

const dialogPropsList: Array<Record<string, unknown>> = []

vi.mock('@blueprintjs/core', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@blueprintjs/core')
  const SpyDialog = (props: Record<string, unknown>) => {
    dialogPropsList.push(props)
    return null
  }
  return { ...actual, Dialog: SpyDialog }
})
vi.mock('@renderer/contexts/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light' }),
}))
vi.mock('@cuemol/core/src/wrappers/wrapper-loader', () => ({ wrapper_map: {} }))
vi.mock('@cuemol/core/src/BaseWrapper', () => ({ BaseWrapper: class {} }))
vi.mock('@renderer/hooks/cuemol/useCueMol', () => ({
  useCueMol: () => ({ cueMolReady: false, cm: null }),
}))

import { ConfirmReloadSceneDialog } from '@renderer/dialogs/ConfirmReloadSceneDialog'
import { DialogShell } from '@renderer/dialogs/DialogShell'
import { ErrorAlertDialog } from '@renderer/dialogs/ErrorAlertDialog'
import { StreamProgressDialog } from '@renderer/dialogs/StreamProgressDialog'
import { mountTree, setupElectronAPI, teardownElectronAPI } from '@renderer/__test__/helpers/testHarness'

void React

function lastDialogProps(): Record<string, unknown> {
  expect(dialogPropsList.length).toBeGreaterThan(0)
  return dialogPropsList[dialogPropsList.length - 1]
}

/**
 * Pins the DialogShell-owned frame contract: the two boolean
 * props, the light-theme `portalClassName === ''` value (NOT `undefined`), the
 * title, and a `style.width` that is a token rung rather than a number.
 */
describe('DialogShell frame contract', () => {
  beforeEach(() => {
    dialogPropsList.length = 0
    setupElectronAPI()
  })
  afterEach(() => {
    teardownElectronAPI()
    vi.restoreAllMocks()
  })

  it('Escape closes a dialog, but not while its commit is running', () => {
    const shell = (submitting: boolean) => {
      const handle = mountTree(
        React.createElement(DialogShell, { visible: true, title: 'T', onCancel: () => {}, submitting, children: null }),
      )
      const { canEscapeKeyClose } = lastDialogProps()
      handle.unmount()
      return canEscapeKeyClose
    }
    expect(shell(false)).toBe(true)
    expect(shell(true)).toBe(false)
  })

  it('ErrorAlertDialog forwards the DialogShell frame props', () => {
    const handle = mountTree(
      React.createElement(ErrorAlertDialog, {
        visible: true, title: 'Open failed', message: 'no reader', onClose: () => {},
      }),
    )
    const props = lastDialogProps()
    expect(props.canOutsideClickClose).toBe(false)
    expect(props.isCloseButtonShown).toBe(false)
    // Light theme: portalClassName is the empty string, NOT undefined.
    expect(props.portalClassName).toBe('')
    expect(props.title).toBe('Open failed')
    // Width is a token rung (CSS custom property), never a raw px number.
    const width = (props.style as { width?: unknown } | undefined)?.width
    expect(typeof width).toBe('string')
    expect(String(width)).toMatch(/^var\(--dialog-w-/)
    handle.unmount()
  })
})

/*
 * The two escape hatches the conversion needed. Both are load-bearing: without
 * the first, Escape abandons a download while it keeps running; without the
 * second, the About splash gets the shared form gutter and stops being
 * full-bleed.
 */
describe('DialogShell escape hatches', () => {
  beforeEach(() => {
    dialogPropsList.length = 0
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('lets Escape close a dialog by default', () => {
    const handle = mountTree(
      React.createElement(ConfirmReloadSceneDialog, {
        visible: true, sceneName: 's', onResult: () => {},
      }),
    )
    expect(lastDialogProps().canEscapeKeyClose).toBe(true)
    handle.unmount()
  })

  it('refuses Escape while a download is in flight', () => {
    const handle = mountTree(
      React.createElement(StreamProgressDialog, {
        visible: true, title: 'Downloading', bytesReceived: 0,
        status: 'downloading' as const, onCancel: () => {},
      }),
    )
    expect(lastDialogProps().canEscapeKeyClose).toBe(false)
    handle.unmount()
  })
})
