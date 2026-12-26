/**
 * @file shell/useCommandRegistrations.ts
 * @description Composes the per-domain command-registration hooks
 * (scene / dialog / tab / new-tab / edit / view / ...) plus the Electron IPC
 * bridge into a single call.
 *
 * Everything the handlers need comes from the app-state providers, so this
 * takes no arguments; App only has to mount it.
 */

import { useCueMol } from '@renderer/hooks/cuemol/useCueMol';
import { useWorkspaceDispatch } from '@renderer/state/workspace';
import { useActiveViewDispatch } from '@renderer/state/activeView';
import { useInspectorActions } from '@renderer/state/inspector';
import { useLayoutDispatch } from '@renderer/state/layout';
import { useNewSceneAction, useOpenSceneFileAction } from '@renderer/state/workspace/useNewSceneAction';
import { useSceneCommands } from '@renderer/commands/useSceneCommands';
import { useUiDialogCommands } from '@renderer/commands/useUiDialogCommands';
import { useTabCommands } from '@renderer/commands/useTabCommands';
import { useFocusEditCommands } from '@renderer/commands/useFocusEditCommands';
import { useNewTabCommand } from '@renderer/commands/useNewTabCommand';
import { useEditCommands } from '@renderer/commands/useEditCommands';
import { useCameraCommands } from '@renderer/features/camera/useCameraCommands';
import { useStyleCommands } from '@renderer/features/styles/useStyleCommands';
import { useActionCommands } from '@renderer/features/actions/useActionCommands';
import { useLibraryCommands } from '@renderer/features/actions/useLibraryCommands';
import { useToolCommands } from '@renderer/commands/useToolCommands';
import { useFileCommands } from '@renderer/commands/useFileCommands';
import { useViewCommands } from '@renderer/commands/useViewCommands';
import { useRenderCommands } from '@renderer/commands/useRenderCommands';
import { useWindowCommands } from '@renderer/commands/useWindowCommands';
import { useElectronIpc } from '@renderer/shell/useElectronIpc';

export function useCommandRegistrations(): void {
  const { cm } = useCueMol();
  const {
    getActiveSceneInfo, getActiveTabId, closeTab, openSettingsTab, getActiveViewId,
    resolveMolView, activateMolView,
  } = useWorkspaceDispatch();
  const { onProjectionChanged, onCenterMarkChanged, onBgColorChanged, onColorProofingChanged } =
    useActiveViewDispatch();
  const {
    showView: showViewProperty, showScene: showSceneProperty, showCamera, renameCameraTarget,
  } = useInspectorActions();
  // The dispatch slice only: toggling the palette must not re-render this.
  const { setToolPaletteCollapsed, getLayoutSnapshot } = useLayoutDispatch();
  // Shared "create scene + view + register tab" action (UXP onNewScene
  // equivalent); a scene FILE goes through its own action so a failed open
  // never leaves an empty molview tab behind.
  const newScene = useNewSceneAction({ cm });
  const openSceneFile = useOpenSceneFileAction({ cm });

  useSceneCommands({
    cm, getActiveSceneInfo, onBgColorChanged, onColorProofingChanged,
    showSceneProperty, newScene, openSceneFile, resolveMolView, activateMolView,
  });
  useUiDialogCommands({ cm });
  useTabCommands({ closeTab, openSettingsTab, getActiveTabId });
  useNewTabCommand({ cm, getActiveSceneInfo, newScene });
  useEditCommands({ cm, getActiveSceneInfo });
  useCameraCommands({ cm, getActiveSceneInfo, inspector: { showCamera, renameCameraTarget } });
  useStyleCommands({ cm, getActiveSceneInfo });
  useActionCommands({ cm, getActiveSceneInfo });
  useLibraryCommands({ cm, getActiveSceneInfo });
  useFocusEditCommands();
  useToolCommands({ cm, getActiveSceneInfo });
  useFileCommands({ cm, getActiveSceneInfo });
  useViewCommands({
    cm,
    getActiveViewId,
    onProjectionChanged,
    onCenterMarkChanged,
    showViewProperty,
    toggleToolPalette: () => setToolPaletteCollapsed(!getLayoutSnapshot().toolPaletteCollapsed),
  });
  useRenderCommands();
  useWindowCommands();
  useElectronIpc();
}
