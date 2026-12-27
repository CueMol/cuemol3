/**
 * ProcessManager through the binding. Queueing, slots, killing, output and
 * the log file are tested in C++ (src/tests/qlib/test_lprocmgr.cpp).
 */
import { cm } from '../setup';
import type { ProcessManager } from '@/wrappers/ProcessManager';
import path from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Node executable path (cross-platform)
const NODE_EXE = process.execPath;

const SLEEP_HELPER = path.join(__dirname, '..', 'helpers', 'sleep.js');

// Task status constants
const TaskStatus = {
    RUNNING: 1,
    ENDED: 2,
} as const;

describe('ProcessManager', () => {
    // No C++ test asserts that a killed task reads exactly ENDED, nor that
    // the task queued behind it then gets the slot.
    it('ends a killed task and runs the task queued behind it', () => {
        const svc = cm.getService('ProcessManager') as ProcessManager;
        svc.setSlotSize(1);
        const task1 = svc.queueTask(NODE_EXE, `${SLEEP_HELPER} 1000`, '');
        const task2 = svc.queueTask(NODE_EXE, `${SLEEP_HELPER} 1`, '');

        expect(svc.getTaskStatus(task1)).toBe(TaskStatus.RUNNING);

        svc.kill(task1);
        expect(svc.getTaskStatus(task1)).toBe(TaskStatus.ENDED);

        svc.waitForExit(task2);
        expect(svc.getTaskStatus(task2)).toBe(TaskStatus.ENDED);
    });
});
