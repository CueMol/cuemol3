import React from 'react'
import { StyleEditorDialog } from './StyleEditorDialog'

// React import is required by the JSX runtime used at test time.
void React
import { createDialogHook } from '@renderer/dialogs/useDialogFactory'

export interface StyleEditorDialogArgs {
    styleSetId: number
    sceneId: number
    styleName: string
}

export const {
    Provider: StyleEditorDialogProvider,
    useShow: useShowStyleEditorDialog,
} = createDialogHook<StyleEditorDialogArgs, void>({
    name: 'StyleEditorDialog',
    render: ({ visible, args, resolve }) => (
        <StyleEditorDialog
            visible={visible}
            styleSetId={args?.styleSetId ?? -1}
            sceneId={args?.sceneId ?? 0}
            styleName={args?.styleName ?? ''}
            onClose={() => resolve()}
        />
    ),
})
