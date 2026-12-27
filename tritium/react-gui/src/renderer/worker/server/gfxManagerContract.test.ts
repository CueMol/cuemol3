/**
 * @file worker/server/gfxManagerContract.test.ts
 * @description The graphics peer's methods, as the C++ addon names them and
 * as TypeScript declares them, are the same set.
 *
 * The addon calls the peer by string name, so nothing at compile time ties
 * the two sides together. The C++ side lists its names in
 * `tritium/core/cxx_src/PeerApi.hpp` (the only place a name is spelled there);
 * the TypeScript side declares them in the `GfxPeer` interface, which
 * `GfxManager` implements. This compares the two lists as text. A name the
 * addon calls and the interface lacks would do nothing at run time (the addon
 * reports it and stands in a no-op); a member the addon does not call is dead.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Vitest runs with cwd at the react-gui package root.
const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('the graphics peer contract', () => {
    it('declares in GfxPeer exactly the methods the addon calls', () => {
        const cxx = [...read('../core/cxx_src/PeerApi.hpp').matchAll(/^\s*X\((\w+)\)/gm)].map((m) => m[1]);
        const body = /export interface GfxPeer \{([\s\S]*?)\n\}/.exec(read('src/renderer/worker/server/gfx/GfxPeer.ts'))?.[1] ?? '';
        const ts = [...body.matchAll(/^ {4}(\w+)\(/gm)].map((m) => m[1]);

        expect(cxx.length).toBeGreaterThan(30);
        expect([...ts].sort()).toEqual([...cxx].sort());
    });
});
