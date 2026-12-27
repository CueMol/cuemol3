/**
 * MsgLog through the binding. Accumulation and the redirect path are tested
 * in C++ (src/tests/qlib/test_msglog.cpp).
 */
import { cm } from '../setup';
import type { MsgLog } from '@/wrappers/MsgLog';
import fs from 'fs';
import os from 'os';
import path from 'path';

describe('MsgLog', () => {
    let svc: MsgLog;
    let tempFiles: string[] = [];

    beforeEach(() => {
        svc = cm.getService('MsgLog') as MsgLog;
    });

    afterEach(() => {
        // Reset file redirection
        svc.setFileRedirPath('');

        // Cleanup temporary files
        tempFiles.forEach(file => {
            if (fs.existsSync(file)) {
                fs.unlinkSync(file);
            }
        });
        tempFiles = [];
    });

    const createTempFile = (): string => {
        const file = path.join(
            os.tmpdir(),
            `cuemol_test_${Date.now()}_${Math.random()}.txt`
        );
        tempFiles.push(file);
        return file;
    };

    // Not asserted by any C++ test: what is written after the redirection
    // moves away from a file stays out of that file.
    it('writes each line only to the file the log is redirected to at that time', () => {
        const logFile1 = createTempFile();
        const logFile2 = createTempFile();

        svc.setFileRedirPath(logFile1);
        svc.writeln('to file1');
        svc.setFileRedirPath(logFile2);
        svc.writeln('to file2');
        svc.setFileRedirPath('');
        svc.writeln('to no file');

        const contents1 = fs.readFileSync(logFile1, 'utf8');
        const contents2 = fs.readFileSync(logFile2, 'utf8');
        expect(contents1).toContain('to file1');
        expect(contents1).not.toContain('to file2');
        expect(contents2).toContain('to file2');
        expect(contents2).not.toContain('to file1');
        expect(contents1 + contents2).not.toContain('to no file');
    });
});
