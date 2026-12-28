/**
 * @file main/windows/mainWindowRef.ts
 * @description The reference to the main window, apart from the code that
 * creates it: `mainWindow.ts` imports most of main (menus, IPC handlers, the
 * updater), and those need the window too. This module imports nothing of main,
 * so any of them can use it without closing an import cycle.
 */

import type { BrowserWindow } from 'electron'

let mainWindow: BrowserWindow | null = null

/** Called by `createWindow()`. */
export function setMainWindow(win: BrowserWindow): void {
  mainWindow = win
}

/** Forget a window that closed, unless another one took its place. */
export function clearMainWindow(win: BrowserWindow): void {
  if (mainWindow === win) mainWindow = null
}

/**
 * The main application window, or null before it exists / after it closed.
 *
 * Symmetric with getRenderWindow(). Use this rather than
 * BrowserWindow.getAllWindows()[0], which can return the Rendering window.
 */
export function getMainWindow(): BrowserWindow | null {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
}

/** Bring the main window to the front, restoring it if minimized. */
export function focusMainWindow(): void {
  const win = getMainWindow()
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}
