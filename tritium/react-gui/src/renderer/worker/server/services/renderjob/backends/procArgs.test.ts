/**
 * @file worker/server/services/renderjob/backends/procArgs.test.ts
 * @description Pins the literal form `quoteProcArg` emits, which the C++
 * splitter (qlib::PosixProcImpl::parseCmdLine + replaceEsc) takes apart.
 */

import { describe, it, expect } from 'vitest'
import { quoteProcArg } from './procArgs'

describe('quoteProcArg', () => {
  /**
   * The two sides of this format are tested against the same strings: the C++
   * test `LProcMgrTest.QuotedArgumentsReachTheChildWhole`
   * (src/tests/qlib/test_lprocmgr.cpp) feeds exactly these quoted tokens to
   * the real splitter and checks that each reaches the child process as one
   * argument. Change the expected literals here only together with that test.
   */
  it('wraps the value in double quotes and writes an inner quote as \\"', () => {
    expect(quoteProcArg('/tmp/my renders/out.png')).toBe('"/tmp/my renders/out.png"')
    expect(quoteProcArg('/tmp/we"ird/out.png')).toBe('"/tmp/we\\"ird/out.png"')
    // Every value is quoted, one without a space or a quote too.
    expect(quoteProcArg('/tmp/plain/out.png')).toBe('"/tmp/plain/out.png"')
  })
})
