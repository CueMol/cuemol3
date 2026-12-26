/**
 * @file commands/useSceneCommands.ts
 * @description Registers scene/object load command handlers.
 *
 * Scope is limited to scene creation and object/scene-from-path loading.
 * UI dialog triggers, tab management, and edit operations are split into
 * useUiDialogCommands / useTabCommands / useEditCommands.
 */

import { useCallback, useMemo } from 'react'
import type { SceneBgColor } from '@shared/types/menuState'
import type { AsyncCueMol } from '@renderer/worker/client/AsyncCueMol'
import type { ActiveSceneCommandDeps } from './commandTypes'
import { useRegisterCommand } from './CommandRegistry'
import { CmdId } from './ids'
import { addRecent } from './addRecent'
import { useShowFileOpenOptionDialog } from '@renderer/dialogs/fopen-opt-dlgs/FileOpenOptionDialogProvider'
import { useShowErrorAlert } from '@renderer/dialogs/ErrorAlertDialogProvider'
import { fetchPresetTypes } from '@renderer/features/file-io/fetchPresetTypes'
import { makeIsSceneJustCreated, makeResolveOpenTarget } from '@renderer/state/workspace/useEnsureActiveScene'
import type { OpenTargetDeps } from '@renderer/state/workspace/useEnsureActiveScene'
import type { NewSceneAction, OpenSceneFileAction } from '@renderer/state/workspace/useNewSceneAction'
import type { FileOpenedData } from '@shared/types/fileEvents'
import type { OpenResult } from './CommandMap'
import { usePlugins } from '@renderer/plugin-host'
import { useNotify } from '@renderer/shell/notifications'

/**
 * Plugin that owns the MD trajectory open flow, named here so the
 * "cannot open this on its own" message can tell the user whether the flow
 * is even reachable -- the plugin is `defaultEnabled: false`, so by default
 * there is no File > Open MD Trajectory... row to point at.
 *
 * Core naming a plugin id is a deliberate, contained exception to "do not
 * special-case a plugin id anywhere in core" (tritium/CLAUDE.md): it buys a
 * message that is actionable instead of one that sends the user looking for a
 * menu item that is not there. It is confined to the message below. The
 * general fix is a `contributes.fileOpeners` contribution point letting the
 * plugin claim these extensions and pre-fill its dialog, at which point this
 * constant goes away.
 */
const MDTOOLS_PLUGIN_ID = 'mdtools'

/** C++ class name of a trajectory coordinate block (`mdtools::TrajBlock`). */
const TRAJ_BLOCK_CLASS = 'TrajBlock'

/**
 * What to tell the user when no renderer type came back for a file.
 *
 * @param path - the file the user tried to open.
 * @param readerName - reader nickname C++ resolved, `''` when none did.
 * @param objType - C++ class the reader would have built, `''` when unknown.
 * @param mdtoolsEnabled - whether the MD Tools plugin is switched on.
 * @returns the alert body.
 * @remarks An empty `readerName` is the only case that means "unsupported".
 *   With a reader in hand the format IS supported, and saying otherwise is
 *   what made a perfectly good `.xtc` look corrupt.
 */
function cannotOpenMessage(
    path: string,
    readerName: string,
    objType: string,
    mdtoolsEnabled: boolean,
): string {
    if (!readerName) {
        return `Could not determine a compatible reader for:\n${path}\n\n` +
            'The file may be corrupt, an unsupported format, or its extension does not match its content.'
    }
    if (objType === TRAJ_BLOCK_CLASS) {
        const ways = 'drop it onto the window to attach it to an open molecule, or open it with ' +
            'File > Open MD Trajectory..., together with a topology file (.gro, .prmtop, .psf).'
        const how = mdtoolsEnabled
            ? ways.charAt(0).toUpperCase() + ways.slice(1)
            : `Enable the MD Tools plugin in Settings > Plugins, then ${ways}`
        return `This file holds MD trajectory frames and cannot be opened on its own:\n${path}\n\n${how}`
    }
    return `Nothing can display what this file contains:\n${path}\n\n` +
        `It was read as "${readerName}", but no renderer accepts the resulting object.`
}

/**
 * What to tell the user after opening a molecule without coordinates (a
 * topology-only file): it is there, but nothing shows until coordinates come.
 */
function noCoordsDetail(mdtoolsEnabled: boolean): string {
    const ways = 'drop a coordinate or trajectory file (.rst7, .coor, .dcd, .xtc, .nc, ...) onto the window ' +
        'to attach it'
    return mdtoolsEnabled
        ? ways.charAt(0).toUpperCase() + ways.slice(1) + '.'
        : `Enable the MD Tools plugin in Settings > Plugins, then ${ways}.`
}

interface UseSceneCommandsOptions {
    cm: AsyncCueMol | null
    getActiveSceneInfo: ActiveSceneCommandDeps
    onBgColorChanged?: (bgColor: SceneBgColor) => void
    onColorProofingChanged?: (active: boolean) => void
    /** Open the active scene in the generic property inspector (Scene > Properties...). */
    showSceneProperty?: (sceneId: number) => void
    newScene: NewSceneAction
    /** Open a scene file in its own tab (created only once it has loaded). */
    openSceneFile: OpenSceneFileAction
    /** Where an open goes while a non-molview tab is in front (see makeResolveOpenTarget). */
    resolveMolView: OpenTargetDeps['resolveMolView']
    activateMolView: OpenTargetDeps['activateMolView']
}

export function useSceneCommands({
    cm,
    getActiveSceneInfo,
    onBgColorChanged,
    onColorProofingChanged,
    showSceneProperty,
    newScene,
    openSceneFile,
    resolveMolView,
    activateMolView,
}: UseSceneCommandsOptions): void {
    // Only to tell the user whether the MD trajectory flow is reachable;
    // see MDTOOLS_PLUGIN_ID.
    const { isEnabled } = usePlugins()

    const showFileOpenOptionDialog = useShowFileOpenOptionDialog()
    const showErrorAlert = useShowErrorAlert()
    const { notify } = useNotify()

    const openNewScene = useCallback(async (filePath?: string, quiet = false): Promise<OpenResult> => {
        // A quiet open (the console's `load x.qsc`) hands the reason back
        // instead of an alert, which would hold a command line client until
        // someone at the window closes it.
        const openFailed = async (error: string): Promise<OpenResult> => {
            if (quiet) return { loaded: false, error }
            await showErrorAlert({
                title: 'Open Scene failed',
                message: `Failed to open:\n${filePath}\n\n${error}`,
            })
            return { loaded: false }
        }
        // What the read left out: handed back on a quiet open (the console
        // prints it), shown as a notice otherwise.
        const opened = (sceneId: number, warnings?: string[]): OpenResult => {
            if (warnings && warnings.length > 0) {
                if (quiet) return { loaded: true, sceneId, warnings }
                notify({
                    severity: 'warning',
                    message: `${filePath?.split(/[\\/]/).pop()}: some of the file could not be read.`,
                    detail: warnings.join('\n'),
                })
            }
            return { loaded: true, sceneId }
        }
        if (!cm) return { loaded: false }
        // UXP openSceneImpl parity: opening a scene file into a "just created"
        // (empty & unmodified) current scene loads into it in place, without
        // spawning a new tab. New Scene (no filePath) always makes a fresh tab.
        if (filePath) {
            const active = getActiveSceneInfo()
            if (active) {
                const { justCreated } = await cm.invokeService(
                    'isSceneJustCreated', { sceneId: active.scene_uid },
                )
                if (justCreated) {
                    const loaded = await cm.loadScene(filePath, active.scene_uid)
                    if (!loaded.ok) return openFailed(loaded.error)
                    addRecent(filePath, 'scene')
                    return opened(active.scene_uid, loaded.warnings)
                }
            }
        }
        if (filePath) {
            // Scene, read and view are created together in the worker, so a
            // file that cannot be read leaves no empty tab behind.
            const res = await openSceneFile(filePath)
            if (!res.ok) return openFailed(res.error)
            addRecent(filePath, 'scene')
            return opened(res.scene_uid, res.warnings)
        }
        // File > New Scene: same path as app launch (UXP onNewScene).
        await newScene()
        return { loaded: false }
    }, [cm, newScene, openSceneFile, getActiveSceneInfo, showErrorAlert, notify])

    useRegisterCommand(CmdId.SceneNew, () => { void openNewScene() })

    // Resolve where an opened object goes: the active scene, or a scene of its
    // own when the caller asked for one. Creates the scene only on commit, so
    // a cancelled option dialog leaves no tab behind -- see
    // state/workspace/useEnsureActiveScene.ts.
    const resolveOpenTarget = useMemo(
        () => makeResolveOpenTarget({
            getActiveSceneInfo, resolveMolView, activateMolView, newScene,
            isSceneJustCreated: makeIsSceneJustCreated(cm),
        }),
        [cm, getActiveSceneInfo, resolveMolView, activateMolView, newScene],
    )

    const setSceneBgColor = useCallback(async (colorName: 'white' | 'black'): Promise<void> => {
        if (!cm) return
        const info = getActiveSceneInfo()
        if (!info) return
        const result = await cm.invokeService('setSceneBgColor', { sceneId: info.scene_uid, colorName })
        if (result?.ok) onBgColorChanged?.(colorName)
    }, [cm, getActiveSceneInfo, onBgColorChanged])

    useRegisterCommand(CmdId.SceneBgWhite, () => setSceneBgColor('white'))
    useRegisterCommand(CmdId.SceneBgBlack, () => setSceneBgColor('black'))

    // Scene > Use color proofing (UXP `onColorProof`): toggle the active
    // scene's color-proofing flag. The worker sets a default ICC profile when
    // none is configured, so a plain toggle takes effect. Same worker service
    // as the scene-tree context menu's Use color proofing item.
    useRegisterCommand(CmdId.SceneColorProof, async () => {
        if (!cm) return
        const info = getActiveSceneInfo()
        if (!info) return
        const res = await cm.invokeService('toggleSceneColorProofing', {
            sceneId: info.scene_uid,
        })
        // The worker reports the resulting state (it is off unless a profile
        // is configured), so the menu's check follows what actually happened
        // rather than what was asked for.
        if (res?.ok) onColorProofingChanged?.(res.enabled)
    })

    // Scene > Properties... : open the active scene node in the inspector.
    // The scene's tree-node id equals its scene uid, so the generic inspector
    // opener resolves it (SceneRenderingSection). Parity with the scene-tree
    // context menu's Properties... on a scene row.
    useRegisterCommand(CmdId.SceneProperties, () => {
        const info = getActiveSceneInfo()
        if (info) showSceneProperty?.(info.scene_uid)
    })

    useRegisterCommand(
        CmdId.OpenObjByPath,
        (data: FileOpenedData | undefined): Promise<OpenResult> => {
            if (!data || !cm) return Promise.resolve({ loaded: false })
            // Return the promise so callers that await the dispatch (OS file
            // drop opens files sequentially) observe completion; existing
            // fire-and-forget callers are unaffected.
            return (async () => {
                try {
                    // Pass `data.contentFirst` here too -- the renderer-list
                    // lookup and the actual load must resolve to the same
                    // reader, otherwise (e.g.) the dialog offers density-map
                    // renderers for a coordinate CIF and the subsequent load
                    // crashes when the chosen renderer is applied to a MolCoord.
                    // When reopening from the MRU, data.readerName pins the
                    // reader the file was first opened with (skips sniff). For
                    // a fresh open it is undefined and the reader is sniffed.
                    const { types, objType, readerName, formatDescr } = await cm.getCompatibleRendererNames(
                        data.path, data.readerName, data.contentFirst,
                    )
                    // Empty types means nothing can draw this file, which
                    // happens either because no reader claimed it or because
                    // the one that did builds something undrawable (a
                    // trajectory block). Say which -- and never open the
                    // option dialog half-populated.
                    if (types.length === 0) {
                        await showErrorAlert({
                            title: 'Cannot open file',
                            message: cannotOpenMessage(
                                data.path, readerName, objType, isEnabled(MDTOOLS_PLUGIN_ID),
                            ),
                        })
                        return { loaded: false }
                    }
                    // Where this file goes. A batch pins every file after the
                    // first to the scene the first one used; otherwise the
                    // entry point's preference decides, and an absent target
                    // (File > Open, Open Recent) means the active scene.
                    const pinned = data.targetSceneId
                    const plan = pinned === undefined
                        ? await resolveOpenTarget(data.openTarget ?? 'active')
                        : undefined
                    const previewSceneId = pinned ?? plan?.previewSceneId ?? 0
                    // The scene is created by plan.commit() below, after the
                    // dialog is confirmed, so neither an unsupported file nor
                    // a cancel leaves a stray new tab behind.
                    const presetTypes = await fetchPresetTypes(cm, previewSceneId, objType)
                    const options = await showFileOpenOptionDialog({
                        filePath: data.path,
                        sceneId: previewSceneId,
                        rendererTypes: types,
                        presetTypes,
                        objType,
                        readerName,
                        formatDescr,
                    })
                    if (options === null) return { loaded: false }
                    const sceneId = pinned ?? (await plan?.commit())?.scene_uid
                    if (sceneId === undefined) return { loaded: false }
                    // Pass the resolved readerName so the actual load uses the
                    // exact reader the dialog previewed (no re-sniff drift), and
                    // record it in the MRU so a future reopen reuses it.
                    const loaded = await cm.loadObject(data.path, sceneId, options, data.contentFirst, undefined, readerName)
                    if (!loaded.ok) {
                        await showErrorAlert({
                            title: 'Open File failed',
                            message: `Failed to open:\n${data.path}\n\n${loaded.error}`,
                        })
                        return { loaded: false }
                    }
                    addRecent(data.path, 'obj', readerName)
                    if (loaded.noCoords) {
                        const name = options.renderer.objectName || data.path.split(/[\\/]/).pop()
                        notify({
                            severity: 'info',
                            message: `${name}: read ${loaded.noCoords.natoms} atoms without coordinates.`,
                            detail: noCoordsDetail(isEnabled(MDTOOLS_PLUGIN_ID)),
                        })
                    }
                    return { loaded: true, sceneId }
                } catch (e) {
                    const msg = e instanceof Error ? e.message : String(e)
                    console.error('OpenObjByPath failed:', e)
                    await showErrorAlert({
                        title: 'Open File failed',
                        message: `Failed to open:\n${data.path}\n\n${msg}`,
                    })
                    return { loaded: false }
                }
            })()
        },
    )

    useRegisterCommand(
        CmdId.OpenSceneByPath,
        (args: string | { path: string; quiet: true } | undefined): Promise<OpenResult> => {
            const path = typeof args === 'string' ? args : args?.path
            const quiet = typeof args === 'object'
            if (!path) return Promise.resolve({ loaded: false })
            return openNewScene(path, quiet).catch((e: unknown) => {
                console.error('openNewScene failed:', e)
                return { loaded: false, error: e instanceof Error ? e.message : String(e) }
            })
        },
    )
}
