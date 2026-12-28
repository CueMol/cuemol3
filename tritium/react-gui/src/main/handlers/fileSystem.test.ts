/**
 * @file main/handlers/fileSystem.test.ts
 * @description Pins the backup made before a save: the file on disk becomes
 * `<name>.bak`, replacing the backup of the save before.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const handlers = new Map<string, (...args: unknown[]) => unknown>();

vi.mock('electron', () => ({ shell: {} }));
vi.mock('../ipc/handleInvoke', () => ({
    handleInvoke: (channel: string, fn: (...args: unknown[]) => unknown) => {
        handlers.set(channel, fn);
    },
}));

import { IPC } from '@shared/ipcChannels';
import { registerFileSystemHandlers } from './fileSystem';

let dir: string;
beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cuemol-backup-'));
});
afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
});

describe('FILE_BACKUP_RENAME', () => {
    it('moves the current file over the previous .bak', () => {
        const target = path.join(dir, 'scene.qsc');
        fs.writeFileSync(target, 'current');
        fs.writeFileSync(`${target}.bak`, 'previous');
        registerFileSystemHandlers();

        const res = handlers.get(IPC.FILE_BACKUP_RENAME)!({}, { path: target });

        expect(res).toEqual({ ok: true, backed: true });
        expect(fs.readdirSync(dir)).toEqual(['scene.qsc.bak']);
        expect(fs.readFileSync(`${target}.bak`, 'utf8')).toBe('current');
    });
});
