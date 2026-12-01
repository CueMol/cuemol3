/**
 * @file plugins/agent/shared/modelCatalog.ts
 * @description Which of the suggested models an account can actually use.
 *
 * The provider's own model list says what a key may call, but not what can
 * run a turn: OpenAI's carries no capability data at all, and every list
 * mixes in embedding, image and audio models. The suggestions say what can
 * run a turn, but not what this account may call, and they go stale as new
 * models come out. So the panel offers the suggestions on the list, labelled,
 * and under them the other chat models on it made in the last year, newest
 * first (`otherChoices`): a new model can be picked the day it is listed,
 * with no change here.
 *
 * Pure, so the matching can be tested without a network or a key.
 */

import { AGENT_MODEL_SUGGESTIONS } from './agentTypes'
import type { ListedModel } from './agentTypes'
import { PROVIDERS, parseModelSpec } from './modelSpec'
import type { Provider } from './modelSpec'

/** One suggestion, split into its provider and bare id. */
export interface ModelChoice {
  /** The stored setting value, `provider:model`. */
  value: string
  provider: Provider
  modelId: string
  label: string
  /** One of `AGENT_MODEL_SUGGESTIONS`; false for another model on the provider's list. */
  suggested: boolean
}

/** The suggestions, grouped by provider in declaration order. */
export const MODEL_CHOICES: Record<Provider, ModelChoice[]> = Object.fromEntries(
  PROVIDERS.map((provider) => [
    provider,
    AGENT_MODEL_SUGGESTIONS.flatMap((s) => {
      const spec = parseModelSpec(s.value)
      if ('error' in spec || spec.provider !== provider) return []
      return [{ value: s.value, provider, modelId: spec.modelId, label: s.label, suggested: true }]
    }),
  ]),
) as Record<Provider, ModelChoice[]>

/**
 * A dated snapshot of an alias: `<alias>-YYYYMMDD` (Anthropic) or
 * `<alias>-YYYY-MM-DD` (OpenAI).
 */
const SNAPSHOT_SUFFIX = /^-(\d{8}|\d{4}-\d{2}-\d{2})$/

/** Whether `id` is `base` or a dated snapshot of it. */
function isSnapshotOf(id: string, base: string): boolean {
  return id === base || (id.startsWith(base) && SNAPSHOT_SUFFIX.test(id.slice(base.length)))
}

/**
 * The suggestions the provider listed for this key.
 *
 * A suggestion counts when the list has its exact id, or a dated snapshot of
 * it -- Anthropic has listed only `claude-x-20250101` for a model callable as
 * `claude-x`. Nothing looser than that: a prefix match would take
 * `claude-opus-5-5` as evidence for `claude-opus-5`.
 *
 * @param listedIds - bare ids, as the provider's model list returns them.
 */
export function availableChoices(
  choices: readonly ModelChoice[],
  listedIds: readonly string[],
): ModelChoice[] {
  return choices.filter((c) => listedIds.some((id) => isSnapshotOf(id, c.modelId)))
}

/**
 * The chat model families, by id. A list mixes in other kinds -- OpenAI's
 * says nothing about them, and Gemini's calls image, music and world models
 * (`nano-banana`, `lyria`, `genie`) able to generate content -- so only these
 * families are offered, and a new kind does not slip in under a new name.
 */
const CHAT_FAMILY_RE: Record<Provider, RegExp> = {
  openai: /^(gpt-|o\d)/,
  anthropic: /^claude-/,
  google: /^gemini-/,
}

/** Kinds inside those families that do not chat. */
const NOT_CHAT_RE =
  /(embed|tts|whisper|transcribe|image|audio|realtime|moderation|search|computer-use|live|robotics|nano-banana|omni|customtools)/

/** The major version in a dateless id (`gemini-3.5-flash` -> 3). */
function majorVersion(id: string): number | null {
  const m = /^[a-z]+-(\d+)/.exec(id)
  return m ? Number(m[1]) : null
}

/** How old a model may be and still be offered. */
export const OTHER_MODEL_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000

/**
 * The chat models on a provider's list that are not suggestions, newest first.
 *
 * Kept: a chat family (`CHAT_FAMILY_RE`) the list does not call unable to
 * chat. Left out: another kind in the family (`NOT_CHAT_RE`), a suggestion
 * (or a dated snapshot of one, already offered by its alias), a dated
 * snapshot of another listed id, and one made more than a year before `now`.
 * Gemini lists no dates, so there a year is stood in for by the version: only
 * the newest major version listed and the one before it are kept. Dateless
 * models sort after dated ones, by id descending so newer versions come first.
 */
export function otherChoices(
  provider: Provider,
  suggestions: readonly ModelChoice[],
  listed: readonly ListedModel[],
  now: number,
): ModelChoice[] {
  const ids = listed.map((m) => m.id)
  const chat = listed.filter((m) => m.chat !== false && CHAT_FAMILY_RE[provider].test(m.id) && !NOT_CHAT_RE.test(m.id))
  const majors = chat.flatMap((m) => (m.created === null ? [majorVersion(m.id) ?? -1] : []))
  const newestMajor = Math.max(-1, ...majors)
  return chat
    .filter((m) =>
      (m.created !== null
        ? now - m.created <= OTHER_MODEL_MAX_AGE_MS
        : (majorVersion(m.id) ?? newestMajor) >= newestMajor - 1) &&
      !suggestions.some((c) => isSnapshotOf(m.id, c.modelId)) &&
      !ids.some((base) => base !== m.id && isSnapshotOf(m.id, base)),
    )
    .sort((a, b) =>
      a.created !== null && b.created !== null
        ? b.created - a.created
        : a.created !== null ? -1 : b.created !== null ? 1 : b.id.localeCompare(a.id),
    )
    .map((m) => ({ value: `${provider}:${m.id}`, provider, modelId: m.id, label: '', suggested: false }))
}
