/**
 * @file shell/notifications/notificationStore.test.ts
 * @description The notification list's hide / close rules.
 */
import { describe, expect, it } from 'vitest'
import { INITIAL_NOTIFICATION_STATE, notificationReducer } from './notificationStore'

describe('notification list', () => {
  it('keeps a hidden or pending notification in the center; closes only the rest', () => {
    let s = notificationReducer(INITIAL_NOTIFICATION_STATE, { type: 'add', input: { severity: 'info', message: 'done' } })
    s = notificationReducer(s, { type: 'add', input: { severity: 'info', message: 'pending', persistent: true } })
    s = notificationReducer(s, { type: 'add', input: { severity: 'info', message: 'busy', progress: { fraction: 0.5 } } })
    const [done, pending, busy] = s.items.map((n) => n.id)

    // Hidden: off screen, still listed and unread (the bell's dot).
    s = notificationReducer(s, { type: 'hide', id: done })
    expect(s.items.find((n) => n.id === done)).toMatchObject({ toast: false, unread: true })

    // Close and Clear All leave what stands for pending work.
    s = notificationReducer(s, { type: 'close', id: pending })
    s = notificationReducer(s, { type: 'close', id: busy })
    expect(s.items.map((n) => n.id)).toEqual([done, pending, busy])
    s = notificationReducer(s, { type: 'clearAll' })
    expect(s.items.map((n) => n.id)).toEqual([pending, busy])

    // Opening the center shows everything there: nothing left unread.
    s = notificationReducer(s, { type: 'setCenter', open: true })
    expect(s.items.some((n) => n.unread || n.toast)).toBe(false)
  })
})
