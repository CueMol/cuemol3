/**
 * @file plugins/agent/worker/modelProvider.test.ts
 * @description What the request must NOT say about reasoning.
 *
 * The SDK picks the reasoning configuration each model actually supports --
 * adaptive thinking plus an effort where the model has one, a token budget
 * where it does not -- but only for the keys we leave unset. Filling them in
 * ourselves skips that choice, and the result is a 400 on whichever models
 * differ from the one we happened to hardcode for. Setting `thinking` to
 * adaptive is how every request to Claude Haiku 4.5 failed with "adaptive
 * thinking is not supported on this model".
 *
 * The same holds for the thinking-block binding: it is added to the request
 * body, keeping whatever `thinking` the SDK chose, and its beta joins the
 * SDK's own rather than replacing them. A thinking block bound to an earlier
 * tool list (`enable_toolsets` changes it mid-conversation) otherwise fails
 * every later request.
 *
 * None of this is visible without making a real request, which is why it is
 * pinned here.
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import { APICallError } from 'ai'
import { describeApiError, dropMismatchedThinking, providerOptionsFor, usesStrictTools } from './modelProvider'

describe('the per-provider request options', () => {
  it('leaves Anthropic reasoning entirely to the SDK', () => {
    const options = providerOptionsFor({ provider: 'anthropic', modelId: 'claude-haiku-4-5' })
    expect(options.anthropic?.thinking).toBeUndefined()
    expect(options.anthropic?.effort).toBeUndefined()
  })

  it('leaves Gemini thinking entirely to the SDK', () => {
    // A budget for 2.5, a level for 3.x: `thinkingConfig` here would skip that.
    expect(providerOptionsFor({ provider: 'google', modelId: 'gemini-flash-latest' })).toEqual({})
  })

  it('sets what OpenAI needs, but not the effort', () => {
    const options = providerOptionsFor({ provider: 'openai', modelId: 'gpt-5.6' })
    // Replaying the reasoning behind a tool call needs both of these.
    expect(options.openai?.store).toBe(false)
    expect(options.openai?.include).toEqual(['reasoning.encrypted_content'])
    // Writing this would make the SDK ignore the top-level reasoning level
    // rather than merge with it.
    expect(options.openai?.reasoningEffort).toBeUndefined()
  })

  it('asks for schema enforcement only where a catalogue this size fits', () => {
    // Anthropic compiles every strict schema into one grammar and rejects
    // the request once it is too big, which a catalogue this size is.
    expect(usesStrictTools({ provider: 'openai', modelId: 'gpt-5.6' })).toBe(true)
    expect(usesStrictTools({ provider: 'anthropic', modelId: 'claude-opus-5' })).toBe(false)
  })
})

describe('reporting a failed request', () => {
  it('reads Gemini 400 "API key not valid" as a bad key, naming the provider', () => {
    // Gemini does not answer a bad key with 401 like the other two.
    const error = new APICallError({
      message: 'API key not valid. Please pass a valid API key.',
      url: 'https://generativelanguage.googleapis.com/',
      requestBodyValues: {},
      statusCode: 400,
    })
    expect(describeApiError(error, { provider: 'google', modelId: 'gemini-flash-latest' }))
      .toMatch(/^Invalid Google API key \(400\)/)
  })
})

describe('the Anthropic request', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('asks to drop an unbindable thinking block, keeping the SDK thinking and betas', async () => {
    const sent = vi.fn((_url: unknown, _init: RequestInit) => Promise.resolve(new Response('{}')))
    vi.stubGlobal('fetch', sent)
    await dropMismatchedThinking('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'anthropic-beta': 'other-beta' },
      body: JSON.stringify({ model: 'm', thinking: { type: 'adaptive' } }),
    })
    const init = sent.mock.calls[0][1]
    expect(JSON.parse(init.body as string).thinking).toEqual({
      type: 'adaptive',
      block_binding: { prefix_mismatch_behavior: 'drop_block' },
    })
    expect(new Headers(init.headers).get('anthropic-beta')).toBe('other-beta,thinking-binding-controls-2026-08-01')
  })
})
