// ── TIDY_1 K12 FIX: THE CLOSED WON LOCK READS THE WON BANNER'S SOURCE ──────
// (John's rulings on the K12 merged-gate red, 2026-11-30, item 3)
//
// Derived from the ruling, not from shownStatus.ts:
//   1. ONE READER: the won banner (Term quote tab) and the pricing method
//      switch's lock (Reference panel) read one held status for a record;
//   2. HELD: a load that predates the one held may not move it back;
//   3. a later load moves it, including a stage change WITHOUT a new revision
//      (a transition writes `records.status` only), ordered by `freshness_at`;
//   4. per RECORD: one record's status never answers for another's.
// The browser half is K12 in scripts/probe-term-quote-tab-click.mjs.
import { describe, test, expect, beforeEach, vi } from 'vitest'
import { reconcileStatusLoad, resetShownStatus, shownStatus, subscribeShownStatus } from '../record/shownStatus'

const ID = 'opp-1'
const T0 = '2026-11-30T01:00:00.000Z'
const T1 = '2026-11-30T01:00:05.000Z'

beforeEach(() => { resetShownStatus(); vi.restoreAllMocks() })

describe('clause 1: one held status, read by both displays', () => {
  test('a load is shown, and both readers get it', () => {
    const seen = vi.fn()
    const off = subscribeShownStatus(seen)
    expect(reconcileStatusLoad(ID, 'Closed Won', T1, 3)).toBe('Closed Won')
    off()
    expect(seen).toHaveBeenCalled()
    // Whatever each reader's own copy says, the held value answers.
    expect(shownStatus(ID, 'Proposal')).toBe('Closed Won')
    expect(shownStatus(ID, undefined)).toBe('Closed Won')
  })
  test('with nothing held, the reader falls back to its own copy', () => {
    expect(shownStatus(ID, 'Proposal')).toBe('Proposal')
  })
})

describe('clause 2: an earlier load does not move it back', () => {
  test('a load from before the win, arriving after it, is not shown and is logged', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    reconcileStatusLoad(ID, 'Closed Won', T1, 3)
    expect(reconcileStatusLoad(ID, 'Proposal', T0, 3)).toBe('Closed Won')
    expect(shownStatus(ID, 'Proposal')).toBe('Closed Won')
    expect(info).toHaveBeenCalled()
  })
  test('an earlier revision is not shown either', () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    reconcileStatusLoad(ID, 'Closed Won', T1, 4)
    expect(reconcileStatusLoad(ID, 'Proposal', T1, 3)).toBe('Closed Won')
  })
})

describe('clause 3: a later load moves it, with or without a new revision', () => {
  test('the win at the SAME revision, a later freshness: shown', () => {
    reconcileStatusLoad(ID, 'Proposal', T0, 3)
    expect(reconcileStatusLoad(ID, 'Closed Won', T1, 3)).toBe('Closed Won')
    expect(shownStatus(ID, 'Proposal')).toBe('Closed Won')
  })
  test('a later revision: shown', () => {
    reconcileStatusLoad(ID, 'Proposal', T0, 3)
    expect(reconcileStatusLoad(ID, 'Negotiation', T0, 4)).toBe('Negotiation')
  })
  test('the same stamp and the same revision but a different status is reported, the later answer shown', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    reconcileStatusLoad(ID, 'Proposal', T0, 3)
    expect(reconcileStatusLoad(ID, 'Closed Won', T0, 3)).toBe('Closed Won')
    expect(warn).toHaveBeenCalled()
  })
})

describe('clause 4: per record', () => {
  test('another record\'s held status never answers for this one', () => {
    reconcileStatusLoad('opp-2', 'Closed Won', T1, 9)
    expect(shownStatus(ID, 'Proposal')).toBe('Proposal')
    reconcileStatusLoad(ID, 'Proposal', T0, 1)
    expect(shownStatus(ID, 'x')).toBe('Proposal')
    expect(shownStatus('opp-2', 'x')).toBe('Closed Won')
  })
})
