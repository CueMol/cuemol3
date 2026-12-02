import * as nodePath from 'path'
import { describe, expect, it } from 'vitest'
import type { OpContext } from './op'
import * as os from 'os'
import { desktopDir, outputPath, pathsInText } from './outputFile'

const ctx = (fileAccess?: 'any' | 'desktop' | 'requested', requestedPaths?: string[]) =>
  ({ fileAccess, requestedPaths }) as unknown as OpContext

describe('outputPath', () => {
  it('confines a model to a bare name on the desktop, and resolves a free caller\'s relative path from the desktop', () => {
    expect(outputPath(ctx('desktop'), 'pic', '.png')).toEqual({ path: nodePath.join(desktopDir(), 'pic.png') })
    expect(outputPath(ctx('desktop'), '../pic.png', '.png')).toHaveProperty('error')
    expect(outputPath(ctx('desktop'), '/tmp/pic.png', '.png')).toHaveProperty('error')
    expect(outputPath(ctx(), 'sub/pic.png', '.png')).toHaveProperty('error')
    expect(outputPath(ctx('any'), 'sub/pic', '.png')).toEqual({ path: nodePath.join(desktopDir(), 'sub/pic.png') })
    expect(outputPath(ctx('any'), '/tmp/pic.png', '.png')).toEqual({ path: nodePath.resolve('/tmp/pic.png') })
  })

  it('lets an agent write to a path the user wrote in the request, and nowhere else', () => {
    const asked = pathsInText('chain A を赤にして ~/work/fig1に保存、"~/作業/b.png" にも。https://example.org/x は無関係')
    expect(asked).toEqual(['~/work/fig1', '~/作業/b.png'])
    const oc = ctx('requested', asked)
    // The user wrote no extension; the model added it.
    expect(outputPath(oc, '~/work/fig1.png', '.png')).toEqual({ path: nodePath.join(os.homedir(), 'work/fig1.png') })
    expect(outputPath(oc, '~/作業/b', '.png')).toEqual({ path: nodePath.join(os.homedir(), '作業/b.png') })
    expect(outputPath(oc, '~/work/other.png', '.png')).toHaveProperty('error')
    expect(outputPath(oc, 'pic', '.png')).toEqual({ path: nodePath.join(desktopDir(), 'pic.png') })
  })
})
