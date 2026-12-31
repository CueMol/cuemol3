import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { act } from 'react'
import { mountTree, flushPromises } from '@renderer/__test__/helpers/testHarness'

void React

function setInputValue(input: HTMLInputElement, value: string): void {
    const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
    )!.set!
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
}

/**
 * Degrade-detection tests for the ColorPicker widget wire contract.
 *
 * Pins:
 *   - on mount the canonical value is resolved through the `compileColor`
 *     service and the text box shows it
 *   - a valid text-box edit commits via `onChange(value, /*completed=*\/ true)`
 *   - an invalid edit (StyleManager rejects -> ok:false) does NOT commit and
 *     reverts the draft
 *   - the popover opens on the panel matching the value's representation,
 *     offers only the given `modes`, and the Mol segment applies at once
 *
 * Theme is mocked (the widget reads it only for the Blueprint dark portal
 * class); the worker `cm` is a stub whose `invokeService` returns canned
 * compileColor / getNamedColors results.
 */

vi.mock('@renderer/contexts/ThemeContext', () => ({
    useTheme: () => ({ theme: 'dark' }),
}))

import { ColorPicker } from '@renderer/h3-kit/colorpicker'

interface CmStub {
    invokeService: ReturnType<typeof vi.fn>
}

function makeCm(compileOk = true): CmStub {
    return {
        invokeService: vi.fn((name: string) => {
            if (name === 'compileColor') {
                return Promise.resolve(
                    compileOk
                        ? { ok: true, r: 0, g: 0, b: 255, hex: '#0000ff', className: 'Color', inGamut: true }
                        : { ok: false },
                )
            }
            return Promise.resolve({ scene: [], global: [] })
        }),
    }
}

describe('ColorPicker', () => {
    it('resolves the value via compileColor on mount', async () => {
        const cm = makeCm()
        const { container, unmount } = mountTree(
            <ColorPicker value="#0000FF" sceneId={3} cm={cm as never} onChange={vi.fn()} />,
        )
        await act(async () => {
            await flushPromises()
        })
        expect(cm.invokeService).toHaveBeenCalledWith('compileColor', {
            colorStr: '#0000FF',
            sceneId: 3,
        })
        const input = container.querySelector('input.bp5-input') as HTMLInputElement
        expect(input.value).toBe('#0000FF')
        unmount()
    })

    // Opened on mount, the panel is there before the colour is resolved; left
    // on its black seed, the first slider moved would commit a wrong colour.
    it('shows the resolved colour in the sliders when it opens on mount', async () => {
        const { unmount } = mountTree(
            <ColorPicker value="#0000FF" sceneId={0} cm={makeCm() as never} onChange={vi.fn()} autoOpen />,
        )
        await act(async () => {
            await flushPromises()
        })
        const boxes = [...document.querySelectorAll<HTMLInputElement>('.h3-color-slider-spinner input')]
        expect(boxes.map((b) => b.value)).toEqual(['0', '0', '255'])
        unmount()
    })

    it('commits a valid text edit with completed=true', async () => {
        const cm = makeCm(true)
        const onChange = vi.fn()
        const { container, unmount } = mountTree(
            <ColorPicker value="#0000FF" sceneId={0} cm={cm as never} onChange={onChange} />,
        )
        await act(async () => {
            await flushPromises()
        })
        const input = container.querySelector('input.bp5-input') as HTMLInputElement
        await act(async () => {
            setInputValue(input, 'red')
        })
        await act(async () => {
            input.dispatchEvent(new Event('focusout', { bubbles: true }))
            await flushPromises()
        })
        expect(onChange).toHaveBeenCalledWith('red', true)
        unmount()
    })

    it('does not commit an invalid text edit and reverts the draft', async () => {
        const cm = makeCm(false)
        const onChange = vi.fn()
        const { container, unmount } = mountTree(
            <ColorPicker value="#0000FF" sceneId={0} cm={cm as never} onChange={onChange} />,
        )
        await act(async () => {
            await flushPromises()
        })
        const input = container.querySelector('input.bp5-input') as HTMLInputElement
        await act(async () => {
            setInputValue(input, 'garbage')
        })
        await act(async () => {
            input.dispatchEvent(new Event('focusout', { bubbles: true }))
            await flushPromises()
        })
        expect(onChange).not.toHaveBeenCalled()
        expect(input.value).toBe('#0000FF')
        unmount()
    })

    it('opens on the panel matching the value representation (hsb -> HSB)', async () => {
        const cm = makeCm()
        const { container, unmount } = mountTree(
            <ColorPicker value="hsb(240,1,0.5)" sceneId={0} cm={cm as never} onChange={vi.fn()} />,
        )
        await act(async () => {
            await flushPromises()
        })
        const caret = container.querySelector('button.h3-color-caret-btn') as HTMLButtonElement
        await act(async () => {
            caret.click()
            await flushPromises()
        })
        const active = document.querySelector('.h3-color-modebar button.bp5-active')
        expect(active?.textContent).toBe('HSB')
        unmount()
    })

    it('opens on the Named panel with the current named colour preselected (case-insensitive)', async () => {
        const cm = {
            invokeService: vi.fn((name: string) => {
                if (name === 'compileColor') {
                    return Promise.resolve({
                        ok: true, r: 224, g: 108, b: 117, hex: '#e06c75',
                        className: 'NamedColor', inGamut: true,
                    })
                }
                return Promise.resolve({
                    scene: [],
                    global: [
                        { name: 'red', hex: '#e06c75' },
                        { name: 'blue', hex: '#3b82f6' },
                    ],
                })
            }),
        }
        // jsdom does not implement scrollIntoView; stub it to assert the
        // selected entry is scrolled into view.
        const scrollSpy = vi.fn()
        ;(HTMLElement.prototype as unknown as { scrollIntoView: unknown }).scrollIntoView =
            scrollSpy
        // Value casing ("RED") differs from the definition's ("red").
        const { container, unmount } = mountTree(
            <ColorPicker value="RED" sceneId={0} cm={cm as never} onChange={vi.fn()} />,
        )
        await act(async () => {
            await flushPromises()
        })
        const caret = container.querySelector('button.h3-color-caret-btn') as HTMLButtonElement
        await act(async () => {
            caret.click()
            await flushPromises()
        })
        // Named panel is shown...
        expect(document.querySelector('.h3-color-named-list')).toBeTruthy()
        // ...with the current entry preselected (so re-picking is a no-op),
        // matched case-insensitively.
        const selected = document.querySelectorAll('.h3-color-named-row--selected')
        expect(selected.length).toBe(1)
        expect(selected[0].textContent).toContain('red')
        // ...and scrolled into view (it can sit below the fold in the full list).
        expect(scrollSpy).toHaveBeenCalled()
        unmount()
    })

    it('restricts the segmented switch to the given `modes`', async () => {
        const cm = makeCm()
        const { container, unmount } = mountTree(
            <ColorPicker
                value="#0000FF"
                sceneId={0}
                cm={cm as never}
                onChange={vi.fn()}
                modes={['rgb', 'hsb', 'palette']}
            />,
        )
        await act(async () => {
            await flushPromises()
        })
        const caret = container.querySelector('button.h3-color-caret-btn') as HTMLButtonElement
        await act(async () => {
            caret.click()
            await flushPromises()
        })
        const labels = Array.from(
            document.querySelectorAll('.h3-color-modebar button'),
        ).map((el) => el.textContent)
        expect(labels).toEqual(['RGB', 'HSB', 'Palette'])
        expect(labels).not.toContain('Named')
        expect(labels).not.toContain('Mol')
        unmount()
    })

    it('applies $molcol immediately when the Mol segment is chosen', async () => {
        const cm = makeCm()
        const onChange = vi.fn()
        const { container, unmount } = mountTree(
            <ColorPicker value="#0000FF" sceneId={0} cm={cm as never} onChange={onChange} />,
        )
        await act(async () => {
            await flushPromises()
        })
        const caret = container.querySelector('button.h3-color-caret-btn') as HTMLButtonElement
        await act(async () => {
            caret.click()
            await flushPromises()
        })
        const molSeg = Array.from(document.querySelectorAll('.h3-color-modebar button')).find(
            (el) => el.textContent === 'Mol',
        ) as HTMLElement
        await act(async () => {
            molSeg.click()
            await flushPromises()
        })
        expect(onChange).toHaveBeenCalledWith('$molcol', true)
        unmount()
    })

    /** Open the picker and return the number box of one channel. */
    async function openChannel(container: HTMLElement, index: number): Promise<HTMLInputElement> {
        await act(async () => {
            (container.querySelector('button.h3-color-caret-btn') as HTMLButtonElement).click()
            await flushPromises()
        })
        await act(async () => {
            const seg = [...document.querySelectorAll('.h3-color-modebar button')].find((b) => b.textContent === 'RGB')
            ;(seg as HTMLButtonElement).click()
        })
        const box = document.querySelectorAll<HTMLInputElement>('.h3-color-slider-spinner input')[index]
        act(() => box.focus())
        return box
    }

    it('commits a typed number once, though closing the popover ends the edit', async () => {
        const onChange = vi.fn()
        const { container, unmount } = mountTree(
            <ColorPicker value="#0000FF" sceneId={0} cm={makeCm() as never} onChange={onChange} />,
        )
        await act(async () => { await flushPromises() })
        const box = await openChannel(container, 0)
        for (const text of ['1', '12', '999']) act(() => setInputValue(box, text))
        expect(onChange.mock.calls.map((c) => c[1])).toEqual([false, false])
        await act(async () => {
            (container.querySelector('button.h3-color-caret-btn') as HTMLButtonElement).click()
            await flushPromises()
        })
        expect(onChange.mock.calls.filter((c) => c[1])).toEqual([['#ff00ff', true]])
        unmount()
    })

    it('Escape in a number box keeps a colour reference: nothing is committed on close', async () => {
        const onChange = vi.fn()
        const { container, unmount } = mountTree(
            <ColorPicker value="red" sceneId={0} cm={makeCm() as never} onChange={onChange} />,
        )
        await act(async () => { await flushPromises() })
        const box = await openChannel(container, 0)
        act(() => setInputValue(box, '12'))
        act(() => { box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
        expect(onChange).toHaveBeenLastCalledWith('red', false)
        await act(async () => {
            (container.querySelector('button.h3-color-caret-btn') as HTMLButtonElement).click()
            await flushPromises()
        })
        expect(onChange.mock.calls.filter((c) => c[1])).toEqual([])
        unmount()
    })
})
