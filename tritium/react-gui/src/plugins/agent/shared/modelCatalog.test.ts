/**
 * @file plugins/agent/shared/modelCatalog.test.ts
 * @description Which suggestions a provider's model list vouches for.
 *
 * A match that is too strict hides a suggestion the key can run, and one
 * that is too loose offers a model it cannot. The other listed models are
 * what keeps the picker current without a code change, so what they leave
 * out (other kinds of model, old ones, duplicates of what is offered) and
 * their order are pinned too.
 */

import { describe, it, expect } from 'vitest'
import { OTHER_MODEL_MAX_AGE_MS, availableChoices, otherChoices } from './modelCatalog'
import type { ModelChoice } from './modelCatalog'

const choice = (modelId: string): ModelChoice => ({
  value: `anthropic:${modelId}`,
  provider: 'anthropic',
  modelId,
  label: '',
  suggested: true,
})

describe('matching suggestions against a listed catalogue', () => {
  it('keeps exact ids and dated snapshots, nothing looser', () => {
    const choices = [choice('claude-a'), choice('claude-b'), choice('claude-opus-5'), choice('gone')]
    const listed = ['claude-a', 'claude-b-20260101', 'claude-opus-5-5', 'embedding-x']
    expect(availableChoices(choices, listed).map((c) => c.modelId)).toEqual([
      'claude-a',
      // Listed only as a dated snapshot of the alias.
      'claude-b',
      // Not claude-opus-5: `claude-opus-5-5` is a different model.
    ])
  })
})

describe('the other models on the list', () => {
  it('offers recent chat models newest first, without suggestions, snapshots or other kinds', () => {
    const now = Date.UTC(2026, 11, 1)
    const day = 24 * 60 * 60 * 1000
    const m = (id: string, ageDays: number | null, chat: boolean | null = null) => ({
      id,
      created: ageDays === null ? null : now - ageDays * day,
      chat,
    })
    const listed = [
      m('claude-a', 10),
      m('claude-a-20261121', 10), // snapshot of a suggestion
      m('claude-new', 1),
      m('claude-new-20261130', 1), // snapshot of another listed id
      m('claude-mid', 100),
      m('claude-old', OTHER_MODEL_MAX_AGE_MS / day + 1), // over a year old
      m('text-embedding-x', 5), // not a chat family
      m('claude-embed-x', 5), // another kind in the family
      m('claude-nochat', 5, false), // another kind, by the list
    ]
    expect(otherChoices('anthropic', [choice('claude-a')], listed, now).map((c) => c.modelId)).toEqual([
      'claude-new',
      'claude-mid',
    ])
  })

  it('stands in the version for a date on a dateless list', () => {
    const g = (id: string) => ({ id, created: null, chat: true })
    const listed = [g('gemini-2.5-pro'), g('gemini-3.5-flash'), g('gemini-4-argon'), g('nano-banana-pro'), g('gemini-nano-banana-2')]
    expect(otherChoices('google', [], listed, 0).map((c) => c.modelId)).toEqual(['gemini-4-argon', 'gemini-3.5-flash'])
  })
})
