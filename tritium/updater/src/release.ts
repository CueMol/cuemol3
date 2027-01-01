/**
 * @file release.ts
 * @description The latest GitHub release, and the asset this machine would install.
 *
 * The repository is public, so the API needs no token. `releases/latest`
 * never returns a draft or a prerelease. One release carries every OS's
 * installer (and the CueMol2 archives); the asset is picked by its file name,
 * which makes the artifact names (release-artifact-identity.md) a contract
 * with this file. The macOS and Linux workflows attach their files
 * separately, so a release can briefly lack this OS's asset: that reads as
 * "no update yet", not as an error.
 */

import { compareVersions, formatVersion, parseVersion, type Version } from './version'

/** Where the app looks unless CUEMOL_UPDATE_FEED points elsewhere. */
export const DEFAULT_FEED_URL = 'https://api.github.com/repos/CueMol/cuemol3/releases/latest'

/** The installers an update can use, by OS and architecture. */
export type UpdatePlatform = 'darwin-arm64' | 'win32-x64' | 'linux-x64'

/** File name of each platform's installer asset. */
export const ASSET_PATTERNS: Record<UpdatePlatform, RegExp> = {
  'darwin-arm64': /^CueMol3-.*-macOS-arm64-Installer\.dmg$/,
  'win32-x64': /^CueMol3-.*-Windows-x64-Setup\.exe$/,
  'linux-x64': /^CueMol3-.*-Linux-x64\.AppImage$/,
}

/**
 * File name of the installer that also carries the embedded Python (the pybr
 * native plugin), where a platform ships one. The `-py` marker sits inside
 * the fixed part of the name, so ASSET_PATTERNS above never matches these
 * files: an app released before this variant existed keeps updating to the
 * standard installer.
 */
export const PYTHON_ASSET_PATTERNS: Partial<Record<UpdatePlatform, RegExp>> = {
  'darwin-arm64': /^CueMol3-.*-macOS-arm64-py-Installer\.dmg$/,
  'win32-x64': /^CueMol3-.*-Windows-x64-py-Setup\.exe$/,
  'linux-x64': /^CueMol3-.*-Linux-x64-py\.AppImage$/,
}

/**
 * The installer asset for an app that has the native plugins `plugins`
 * installed (the directory names under its plugin directory).
 *
 * An update replaces the whole app, plugins included, so the installer has to
 * carry what the installed app carries: with the pybr plugin present that is
 * the Python installer. Other plugin names do not select an installer.
 */
export function assetPatternFor(platform: UpdatePlatform, plugins: readonly string[]): RegExp {
  const py = PYTHON_ASSET_PATTERNS[platform]
  return py && plugins.includes('pybr') ? py : ASSET_PATTERNS[platform]
}

/** The fields of the GitHub release JSON this module reads. */
export interface RawRelease {
  tag_name: string
  name?: string | null
  body?: string | null
  html_url: string
  assets: Array<{
    name: string
    browser_download_url: string
    size: number
    digest?: string | null
  }>
}

/** A release that is newer than the running app and has this OS's installer. */
export interface ReleaseInfo {
  /** `2.3.21.544` */
  version: string
  /** The release page, for a manual download. */
  htmlUrl: string
  /** Release notes (Markdown). */
  notes: string
  asset: {
    name: string
    url: string
    size: number
    /** `sha256:<hex>` as GitHub reports it. */
    digest: string
  }
}

/** Fetch the release JSON from `feedUrl`. */
export async function fetchLatestRelease(
  feedUrl: string,
  fetchFn: typeof fetch,
  signal?: AbortSignal,
): Promise<RawRelease> {
  const res = await fetchFn(feedUrl, {
    headers: { Accept: 'application/vnd.github+json' },
    signal,
  })
  if (!res.ok) throw new Error(`release check failed: HTTP ${res.status}`)
  return (await res.json()) as RawRelease
}

/**
 * The update `raw` offers over `current`, or null when there is none: the
 * tag is not newer, or the release has no installer for `platform` (yet),
 * or that installer has no digest to verify it against.
 *
 * `plugins` are the native plugins of the running app (see assetPatternFor).
 * When they select the Python installer and the release does not have it,
 * there is no update: falling back to the standard installer would remove
 * Python from the app.
 */
export function findUpdate(
  raw: RawRelease,
  current: Version,
  platform: UpdatePlatform,
  plugins: readonly string[] = [],
): ReleaseInfo | null {
  const latest = parseVersion(raw.tag_name)
  if (!latest || compareVersions(latest, current) <= 0) return null
  const pattern = assetPatternFor(platform, plugins)
  const asset = raw.assets.find((a) => pattern.test(a.name))
  if (!asset || !asset.digest) return null
  return {
    version: formatVersion(latest),
    htmlUrl: raw.html_url,
    notes: raw.body ?? '',
    asset: {
      name: asset.name,
      url: asset.browser_download_url,
      size: asset.size,
      digest: asset.digest,
    },
  }
}
