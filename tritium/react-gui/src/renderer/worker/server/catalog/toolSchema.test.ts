/**
 * @file worker/server/catalog/toolSchema.test.ts
 * @description How a JSON caller's arguments are read: the string "null" a
 * model sometimes writes for the null of a nullable argument, and the
 * argument rules a JSON caller (MCP, the agent) shares with the console.
 */

import { describe, it, expect } from 'vitest'
import { defineOp } from './op'
import { boolean, enumOf, integer, optional, string } from './params'
import { readToolArgs } from './toolSchema'

const op = defineOp({
  name: 'fetch_pdb',
  description: 'Fetch.',
  params: {
    pdbId: string('Entry.'),
    preset: optional(string('Preset. Null leaves it.')),
    policy: optional(enumOf(['auto', 'setMapCenter'], 'Policy. Null is auto.')),
  },
  mutates: true,
  group: 'files',
  expose: { tool: 'core', console: false },
  run: () => ({ ok: true }),
})

const countOp = defineOp({
  name: 'set_count',
  group: 'nodes',
  description: 'Test op.',
  params: { n: integer('A count.'), on: optional(boolean('A switch.')) },
  mutates: false,
  expose: { tool: false, console: true },
  run: () => ({ ok: true }),
})

describe('readToolArgs', () => {
  it('reads "null" in an optional argument as null for a model-facing caller, and as written otherwise', () => {
    // A model's "null": left out, for a free-text and an enum argument alike.
    expect(readToolArgs(op, { pdbId: 'null', preset: 'null', policy: 'null' }, { nullString: true })).toEqual({
      pdbId: 'null',
      preset: null,
      policy: null,
    })
    // A replayed record: "null" is a name the op really took.
    expect(readToolArgs(op, { pdbId: '1ema', preset: 'null' })).toEqual({ pdbId: '1ema', preset: 'null', policy: null })
  })

  // The JSON reader once took 1.5 for an integer and turned any value but
  // `true` into false; the console refused both. Both now check with `checkArg`.
  it('refuses what the console refuses, and reads a number or a switch sent as text', () => {
    expect(readToolArgs(countOp, { n: 1.5, on: null })).toBe('n must be a whole number.')
    expect(readToolArgs(countOp, { n: 2, on: 'maybe' })).toBe('on must be true or false.')
    expect(readToolArgs(countOp, { n: '2', on: 'off' })).toEqual({ n: 2, on: false })
  })
})
