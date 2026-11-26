// ── TIDY_1 CT1, CT4 and CT5 on the Term quote tab (John, 2026-11-26) ──────
//
// Derived from the rulings: payload.duration is the ONE term; the tab builds
// the engine input from it; Save changes writes duration and a termQuote that
// carries no term; the hard-coded 36 no longer reaches a deal; a CLEAN tab
// re-seeds when the record's duration moves under it. Fixture params only.
//
// Red first in its own commit, as `test.fails`; plain tests once built.
import { describe, test, expect, beforeEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider, QueryClient } from '@tanstack/react-query'
import { ShellProvider } from '../ShellContext'
import { shellServices } from '../shell-services'
import { TermQuoteHost } from '../term-quote/TermQuoteTab'
import type { TermOpp } from '../term-quote/TermQuoteTab'
import { tqParams } from '../../../scripts/tests/fixtures/term-quote-params.mjs'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
class NoopResizeObserver { observe() {} unobserve() {} disconnect() {} }
;(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= NoopResizeObserver

const SETTINGS_KEYS = ['TERMS', 'COMPARE_TERM', 'PRICE_LADDER_BY_PRODUCT', 'VOLUME_BANDS_BY_PRODUCT', 'HW_UPFRONT_MARGIN', 'MARGIN_FLOOR', 'CURRENCY'] as const
const P = tqParams() as Record<string, unknown> & { costs: Record<string, { hwCost: string, hostingMonthly: string }> }
const serverState = () => ({
  settings: Object.fromEntries(SETTINGS_KEYS.map((k) => [k, P[k]])),
  costs: Object.fromEntries(Object.entries(P.costs).map(([k, c]) => [k, { ...c, batchLabel: 'fixture', effectiveFrom: '2026-08-27' }])),
  isAdmin: false, updatedAt: '', asOf: '2026-11-26',
})
const api = async (method: string, path: string) => {
  if (method === 'GET' && path === '/api/term-pricing') return { ok: true, data: serverState() }
  if (method === 'GET' && /\/deal-sheet-versions$/.test(path)) return { ok: true, data: [] }
  return { ok: false, status: 404, data: { error: `unexpected ${method} ${path}` } }
}
// A stored quote that still carries a term of its own (120), as live records
// written before CT1 do. CT1 says it is ignored: the term is the duration.
const STORED = { units: { safesight: 60, air_quality: 0, hemir: 0 }, termMonths: 120, paymentStructure: 'opex' }

let host: HTMLElement
let root: Root | null = null
let patches: unknown[] = []
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)) }) }
const render = async (opp: TermOpp) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  await act(async () => {
    root!.render(<QueryClientProvider client={qc}><ShellProvider services={shellServices}>
      <TermQuoteHost opp={opp} api={api as never} patch={async (_id, b) => { patches.push(b); return { ok: true } }} reload={() => {}} navToken={1} />
    </ShellProvider></QueryClientProvider>)
  })
  await settle()
}
async function mount(opp: TermOpp) {
  patches = []
  Object.assign(window, { api, getOppLoadedRevision: () => 7, tmsRegisterDirtySource: () => () => {} })
  root?.unmount()
  document.body.innerHTML = '<div id="host"></div>'
  host = document.getElementById('host')!
  root = createRoot(host)
  await render(opp)
}
const q = (s: string) => host.querySelector(s) as HTMLElement | null
const selectedTerm = () => [...host.querySelectorAll('[data-testid^="tp-ladder-"][aria-selected="true"]')]
  .map((r) => Number(r.getAttribute('data-testid')!.replace('tp-ladder-', '')))
const opp = (payload: Record<string, unknown>): TermOpp => ({ id: 'opp-1', status: 'Proposal',
  payload: { pricingMethod: 'term_quote', ...payload }, working_version: null, approved_version: null, won_version: null })
const typeUnits = async (v: string) => {
  const el = q('[data-testid="tp-units-safesight"]') as HTMLInputElement
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, v)
  await act(async () => { el.dispatchEvent(new Event('input', { bubbles: true })) }); await settle()
}

beforeEach(() => { root?.unmount(); root = null })

describe('CT1: the tab prices at the record\'s Contract Duration', () => {
  test.fails('a stored quote opens at the duration (96), not at the term stored in it (120)', async () => {
    await mount(opp({ duration: 96, termQuote: STORED }))
    expect(selectedTerm()).toEqual([96])
  })

  test.fails('Save changes writes duration and a termQuote that carries no term', async () => {
    await mount(opp({ duration: 96, termQuote: STORED }))
    await typeUnits('80')
    await act(async () => { q('[data-testid="stmt-save"]')!.click() }); await settle()
    expect(patches).toHaveLength(1)
    const sent = (patches[0] as { payload: Record<string, unknown> }).payload
    expect(Object.keys(sent).sort()).toEqual(['duration', 'termQuote'])
    expect(sent.duration).toBe(96)
    expect('termMonths' in (sent.termQuote as object)).toBe(false)
    expect((sent.termQuote as { units: Record<string, number> }).units.safesight).toBe(80)
  })
})

describe('CT5: the hard-coded 36 no longer reaches a deal', () => {
  test.fails('a deal with no quote yet opens at its duration (48), not 36', async () => {
    await mount(opp({ duration: 48 }))
    expect(selectedTerm()).toEqual([48])
  })
})

describe('CT4: a clean tab re-seeds when the duration moves under it', () => {
  test.fails('a Reference save of 60 shows on the clean Term quote tab', async () => {
    await mount(opp({ duration: 96, termQuote: STORED }))
    expect(selectedTerm()).toEqual([96])
    await render(opp({ duration: 60, termQuote: STORED }))
    expect(selectedTerm()).toEqual([60])
  })

  test('a dirty tab keeps its edit and the strip when the duration moves', async () => {
    await mount(opp({ duration: 96, termQuote: STORED }))
    await typeUnits('80')
    await render(opp({ duration: 60, termQuote: STORED }))
    expect((q('[data-testid="tp-units-safesight"]') as HTMLInputElement).value).toBe('80')
    expect(q('[data-testid="stmt-unsaved"]')).not.toBeNull()
  })
})
