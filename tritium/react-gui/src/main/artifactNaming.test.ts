/**
 * @file src/main/artifactNaming.test.ts
 * @description Pins how release artifacts are named and iconned.
 *
 * These are user-facing strings that nothing else checks: no code reads an
 * installer filename (every CI consumer is an extension glob), so a
 * regression here is invisible until someone downloads a release and cannot
 * tell which file is for their machine. That is exactly what happened before
 * this convention existed -- one release shipped `arm64`, `x64`, `amd64` and
 * `x86_64` for two machines, with no OS name anywhere.
 *
 * Extraction is regex-based rather than a YAML parse, matching
 * `fileAssociationSync.test.ts`: no runtime dependency, and the shapes
 * involved are flat `key: value` lines inside a known block.
 */

import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ASSET_PATTERNS, PYTHON_ASSET_PATTERNS } from '@cuemol/updater'

const root = join(__dirname, '..', '..')
/** A checked-in text file, with LF line ends whatever the checkout wrote. */
const readText = (file: string) => readFileSync(file, 'utf-8').replace(/\r\n/g, '\n')
const builderYml = readText(join(root, 'electron-builder.yml'))
const packageSh = readText(join(root, '..', 'packaging', 'package.sh'))

/** Slice the yml between a top-level `key:` line and the next top-level key. */
function topLevelSection(src: string, key: string): string {
  const m = src.match(new RegExp(`^${key}:\\n([\\s\\S]*?)(?=^\\S|(?![\\s\\S]))`, 'm'))
  if (!m) throw new Error(`top-level section "${key}:" not found`)
  return m[1]
}

/** The `artifactName:` declared in a section. */
function artifactNameIn(section: string): string {
  const m = section.match(/^\s*artifactName:\s*(\S+)\s*$/m)
  if (!m) throw new Error('no artifactName in section')
  return m[1]
}

/** Every `arch:` listed under a section's `target:` list. */
function archesIn(section: string): string[] {
  return [...section.matchAll(/^\s*arch:\s*(\S+)\s*$/gm)].map((m) => m[1])
}

const mac = topLevelSection(builderYml, 'mac')
const win = topLevelSection(builderYml, 'win')
const linux = topLevelSection(builderYml, 'linux')
const dmg = topLevelSection(builderYml, 'dmg')
const nsis = topLevelSection(builderYml, 'nsis')

/** The four shipped targets, keyed by the section that names them. */
const TARGETS = [
  { label: 'mac (dmg)', section: mac, os: 'macOS', arch: 'arm64', role: 'Installer' },
  { label: 'win (nsis)', section: win, os: 'Windows', arch: 'x64', role: 'Setup' },
  { label: 'linux (AppImage + deb)', section: linux, os: 'Linux', arch: 'x64', role: null },
] as const

describe('release artifact names identify OS, arch and role', () => {
  it.each(TARGETS)('$label names its OS, its one arch and the 4-part version literally', (t) => {
    const name = artifactNameIn(t.section)
    expect(name).toContain(`-${t.os}-`)
    expect(name).toContain(`-${t.arch}`)
    // ${arch} expands to each target's own spelling, which is how one release
    // came to carry four words for two machines.
    expect(name).not.toContain('${arch}')

    // The literal arch above is only correct while a target builds one arch.
    // Adding a second would silently make two builds collide on one filename.
    const arches = archesIn(t.section)
    expect(arches.length).toBeGreaterThan(0)
    expect(new Set(arches)).toEqual(new Set([t.arch]))

    // ${version} is the 3-part semver electron-builder requires, so it drops
    // the build number -- two builds of one revision would be indistinguishable.
    expect(name).toContain('${env.CM_FULL_VERSION}')
    expect(name).not.toContain('${version}')
  })

  it('marks dmg and exe as installers, and leaves AppImage / deb unmarked', () => {
    // Only the two that hand the user something to run BEFORE they have the
    // app get a role word; an AppImage is the application.
    expect(artifactNameIn(mac)).toContain('-Installer.')
    expect(artifactNameIn(win)).toContain('-Setup.')
    expect(artifactNameIn(linux)).not.toMatch(/-(Installer|Setup)\./)
  })

  it('keeps a top-level fallback name for any target added later', () => {
    // Without one, a new target derives its filename from the scoped package
    // name (@cuemol/react-gui) and fpm fails on the '/'.
    expect(builderYml).toMatch(/^artifactName:\s*\S+/m)
  })

  it('exports CM_FULL_VERSION from the packaging script', () => {
    // The names above resolve to an empty version without it.
    expect(packageSh).toMatch(/^export CM_FULL_VERSION=/m)
  })
})

describe('the Python variant gets installer names of its own', () => {
  // packaging/package.sh overrides the names when the pybr plugin is packaged.
  // The self-updater picks an installer by name (updater/src/release.ts), and
  // the pattern for the standard app is in every app already released: it must
  // not match the Python installer, or a standard app would update into it.
  it('names files the Python pattern matches and the standard pattern does not', () => {
    const variantName = (target: string, ext: string) => {
      const m = packageSh.match(new RegExp(`--config\\.${target}\\.artifactName=(\\S+?)'`))
      if (!m) throw new Error(`no ${target} artifactName override in package.sh`)
      return m[1]
        .replace('${productName}', 'CueMol3')
        .replace('${env.CM_FULL_VERSION}', '3.0.12.593')
        .replace('${ext}', ext)
    }
    const dmgName = variantName('mac', 'dmg')
    const appImageName = variantName('linux', 'AppImage')
    const setupName = variantName('win', 'exe')

    expect(dmgName).toMatch(PYTHON_ASSET_PATTERNS['darwin-arm64']!)
    expect(dmgName).not.toMatch(ASSET_PATTERNS['darwin-arm64'])
    expect(appImageName).toMatch(PYTHON_ASSET_PATTERNS['linux-x64']!)
    expect(appImageName).not.toMatch(ASSET_PATTERNS['linux-x64'])
    expect(setupName).toMatch(PYTHON_ASSET_PATTERNS['win32-x64']!)
    expect(setupName).not.toMatch(ASSET_PATTERNS['win32-x64'])
  })
})

describe('the installer does not look like the app', () => {
  it('points the DMG volume and the NSIS wizard at the installer artwork', () => {
    // Left unset, electron-builder falls back to the APP icon rather than to
    // NSIS's own default (NsisTarget.js: `... || packager.getIconPath()`), so
    // these have to be explicit or the whole distinction disappears.
    expect(dmg).toMatch(/^\s*icon:\s*build\/installer-icon\.icns\s*$/m)
    expect(nsis).toMatch(/^\s*installerIcon:\s*build\/installer-icon\.ico\s*$/m)
    expect(nsis).toMatch(/^\s*uninstallerIcon:\s*build\/installer-icon\.ico\s*$/m)
  })

  it('ships every icon the config and buildResources name', () => {
    // The app icons are found by NAME from buildResources (there is no icon:
    // key), so nothing else would notice if one went missing.
    for (const f of [
      'installer-icon.icns', 'installer-icon.ico',
      'icon.icns', 'icon.ico', 'icon.png',
    ]) {
      expect(existsSync(join(root, 'build', f)), f).toBe(true)
    }
  })

  it('does not try to put the 4-part version in the DMG volume title', () => {
    // dmg.title does not expand ${env.*}: a build with it set mounted a volume
    // literally named 'CueMol3 ${env.CM_FULL_VERSION}'. Unset is the only
    // correct option, so pin that it stays unset.
    expect(dmg).not.toMatch(/^\s*title:/m)
  })
})

// "No code reads an installer filename" has one exception: the one-line
// installer downloads the dmg by its name.
describe('build_scripts/install.sh', () => {
  it('asks for the dmg under the name the mac target gives it', () => {
    const installSh = readText(join(root, '..', '..', 'build_scripts', 'install.sh'))
    const asked = artifactNameIn(mac)
      .replace('${productName}', 'CueMol3')
      .replace('${env.CM_FULL_VERSION}', '$VERSION')
      .replace('${ext}', 'dmg')
    expect(installSh).toContain(`"${asked}"`)
  })
})
