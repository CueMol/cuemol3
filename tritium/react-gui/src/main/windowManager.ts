/**
 * @file main/windowManager.ts
 * @description Window creation and lifecycle. The modules live in `windows/`;
 * this is the name the rest of main asks for them by.
 */

export { createWindow } from './windows/mainWindow'
export { focusMainWindow, getMainWindow } from './windows/mainWindowRef'
export { createOrFocusRenderWindow, getRenderWindow } from './windows/renderWindow'
