// ── TIDY_1 view rulings on the Reference tab and the pricing tabs ─────────
// (John, 2026-11-26; the approved mockup is prototypes/tidy-1-reference.html)
//
// PM1 the one Pricing method switch, in Key Dates directly above Contract
// Duration; PM2 only the active pricing tab shown, Commercials renamed
// "Custom pricing"; PM3 a switch over unsaved edits on the tab being hidden
// asks the one dialogue first and then really discards; CT the duration's two
// editors; CR1 the Country combobox; CR2 Country sets Region.
//
// Derived from the rulings and the mockup, never from the code being changed.
// Red first in its own commit, as `test.fails`; plain tests once built.
import { describe, test, expect, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { shellServices } from './fixtures'
import { ShellProvider } from '../ShellContext'
import { ReferencePanel } from '../reference/ReferencePanel'
import type { ReferenceSource } from '../reference/descriptors'
import type { ShellServices } from '../shell-services'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const COUNTRIES = [
  { country: 'Singapore', region: 'APAC' }, { country: 'Iceland', region: 'Europe & UK' },
  { country: 'Sierra Leone', region: 'Africa' }, { country: 'Sint Maarten', region: 'Americas' },
  { country: 'Russia', region: 'Europe & UK' }, { country: 'Tunisia', region: 'Africa' },
]
const TERMS = [12, 24, 36, 48, 60, 72, 84, 96, 108, 120]
// A module the build has not written yet fails ITS test, not the whole file:
// a runtime path Vite does not resolve ahead of time.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const later = (p: string): Promise<any> => import(/* @vite-ignore */ p)

type Method = 'term_quote' | 'commercials'
const source = (payload: Record<string, unknown> = {}): ReferenceSource => ({
  payload: { name: 'Deal', country: 'Iceland', region: 'Europe & UK', commCountry: '', commRegion: '', duration: '60', ...payload },
  details: {}, account: { id: 'a1', name: 'Account' }, staff: [],
  reference: 'TT-SGP-TEST-0001', status: 'Qualification', createdAt: '2026-11-26',
})

let host: HTMLElement
let root: Root
const mount = async (opts: {
  payload?: Record<string, unknown>, method?: Method, terms?: number[] | null, canEdit?: boolean,
  disabled?: boolean, onChoose?: (m: Method) => void,
} = {}) => {
  document.body.innerHTML = '<div id="host"></div><div id="opp-band-root"></div>'
  host = document.getElementById('host')!
  root = createRoot(host)
  const props = {
    source: source(opts.payload), links: [], closeMoves: 0, oppId: 'opp1',
    onSave: () => {}, onChanged: () => {},
    pricing: {
      method: opts.method ?? 'term_quote', terms: opts.terms === undefined ? TERMS : opts.terms,
      countries: COUNTRIES, busy: false, error: null, disabled: opts.disabled ?? false,
      onChoose: opts.onChoose ?? (() => {}),
    },
  }
  await act(async () => {
    root.render(
      <ShellProvider services={shellServices({ canEditFields: () => opts.canEdit ?? true })}>
        <ReferencePanel {...props} />
      </ShellProvider>)
  })
}
const q = (sel: string) => host.querySelector(sel) as HTMLElement | null
const must = (sel: string) => { const e = q(sel); if (!e) throw new Error(`no ${sel}`); return e }
const display = (n: string) => must(`[data-testid="display-${n}"]`)
const open = async (n: string) => { await act(async () => { display(n).click() }) }
const typeIn = async (el: HTMLInputElement, v: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const key = async (el: HTMLElement, k: string) => {
  await act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })) })
}
const pickSelect = async (el: HTMLSelectElement, v: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')!.set!.call(el, v)
    el.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
const rowOrder = (card: string) => [...must(`[data-testid="${card}"]`).querySelectorAll('[data-field]')].map((e) => (e as HTMLElement).dataset.field)
const dirty = (n: string) => must(`[data-field="${n}"]`).getAttribute('data-dirty') === 'true'

describe('CR: Country before Region, on both cards', () => {
  test('Terminus Details reads Country then Region, after the four staff rows and before Stage', async () => {
    await mount()
    const order = rowOrder('ref-terminus')
    expect(order.indexOf('country')).toBeGreaterThan(order.indexOf('legal'))
    expect(order.indexOf('region')).toBe(order.indexOf('country') + 1)
    expect(order.indexOf('ro-stage')).toBe(order.indexOf('region') + 1)
  })
  // ALREADY TRUE before the build, measured red-first: a guard that it STAYS
  // true (Verification 7, assert what must remain), not a red test.
  test('Customer Details reads Country then Region at the end of the address', async () => {
    await mount()
    const order = rowOrder('ref-customer')
    expect(order.at(-2)).toBe('commCountry')
    expect(order.at(-1)).toBe('commRegion')
  })
})

describe('PM1: the one switch, in Key Dates directly above Contract Duration', () => {
  test('the switch row is the row directly above duration, with its two choices and hint', async () => {
    await mount()
    const order = rowOrder('ref-dates')
    expect(order.indexOf('pricingMethod')).toBeGreaterThanOrEqual(0)
    expect(order.indexOf('duration')).toBe(order.indexOf('pricingMethod') + 1)
    const group = must('[data-field="pricingMethod"] [role="group"]')
    expect([...group.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Term pricing', 'Custom'])
    expect(must('[data-testid="pm-term_quote"]').getAttribute('aria-pressed')).toBe('true')
    expect(must('[data-field="pricingMethod"]').textContent).toContain('Decides the pricing tab and how the term is set.')
  })
  test('clicking the other method asks for it; clicking the current one asks nothing', async () => {
    const onChoose = vi.fn()
    await mount({ onChoose })
    await act(async () => { must('[data-testid="pm-term_quote"]').click() })
    expect(onChoose).not.toHaveBeenCalled()
    await act(async () => { must('[data-testid="pm-commercials"]').click() })
    expect(onChoose).toHaveBeenCalledWith('commercials')
  })
  test('the switch is disabled when the panel says so, and when the door is closed', async () => {
    await mount({ disabled: true })
    expect((must('[data-testid="pm-commercials"]') as HTMLButtonElement).disabled).toBe(true)
    await mount({ canEdit: false })
    expect((must('[data-testid="pm-commercials"]') as HTMLButtonElement).disabled).toBe(true)
    await mount()
    expect((must('[data-testid="pm-commercials"]') as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('CT: Contract Duration by method', () => {
  test('on Term pricing it is a TERMS dropdown, "5 years (60 months)", with the hint', async () => {
    await mount({ payload: { duration: '60' } })
    expect(display('duration').textContent).toBe('5 years (60 months)')
    const sel = must('[data-testid="input-duration"]') as HTMLSelectElement
    expect(sel.tagName).toBe('SELECT')
    expect([...sel.options].filter((o) => o.value).map((o) => o.textContent)).toHaveLength(TERMS.length)
    expect(must('[data-field="duration"]').textContent).toContain('Same term as the Term quote tab.')
  })
  test('a term-priced duration not in TERMS reads "custom: 30 months" until chosen, and choosing clears it', async () => {
    await mount({ payload: { duration: '30' } })
    expect(display('duration').textContent).toBe('custom: 30 months')
    expect(must('[data-field="duration"]').textContent).toContain('Term quotes price only the offered terms. Choose one.')
    await open('duration')
    await pickSelect(must('[data-testid="input-duration"]') as HTMLSelectElement, '36')
    expect(dirty('duration')).toBe(true)
    expect(display('duration').textContent).toBe('3 years (36 months)')
  })
  test('on Custom it is a free months box, with its own hint', async () => {
    await mount({ method: 'commercials', payload: { duration: '30' } })
    expect(display('duration').textContent).toContain('30')
    expect(display('duration').textContent).toContain('months')
    expect(must('[data-testid="input-duration"]').tagName).toBe('INPUT')
    expect(must('[data-field="duration"]').textContent).toContain('Any number of months on a Custom-priced deal.')
  })
})

describe('CR1: the Country combobox', () => {
  const input = () => must('[data-testid="input-country"]') as HTMLInputElement
  const options = () => [...host.querySelectorAll('[data-field="country"] [role="option"]')].map((o) => o.textContent)
  test('typing filters: names starting with the letters first, then names containing them', async () => {
    await mount()
    await open('country')
    expect(input().getAttribute('role')).toBe('combobox')
    await typeIn(input(), 'Si')
    expect(options()).toEqual(['Sierra Leone', 'Singapore', 'Sint Maarten', 'Russia', 'Tunisia'])
    expect(input().getAttribute('aria-expanded')).toBe('true')
  })
  test('arrow keys move, Enter picks the highlighted country', async () => {
    await mount()
    await open('country')
    await typeIn(input(), 'Si')
    await key(input(), 'ArrowDown')
    await key(input(), 'Enter')
    expect(display('country').textContent).toBe('Singapore')
    expect(dirty('country')).toBe(true)
  })
  test('Escape puts back what was there', async () => {
    await mount()
    await open('country')
    await typeIn(input(), 'Si')
    await key(input(), 'ArrowDown')
    expect(host.querySelector('[data-field="country"] [role="option"][aria-selected="true"]')?.textContent).toBe('Singapore')
    await key(input(), 'Escape')
    expect(display('country').textContent).toBe('Iceland')
    expect(dirty('country')).toBe(false)
  })
  test('only a listed country can be saved: Enter on text nothing matches records nothing', async () => {
    await mount()
    await open('country')
    await typeIn(input(), 'Narnia')
    expect(options()).toEqual([])
    await key(input(), 'Enter')
    expect(dirty('country')).toBe(false)
  })
  test('a stored value not in the list reads "custom: <text>", with the hint, and is not rewritten', async () => {
    await mount({ payload: { country: 'Singaore', region: 'APAC' } })
    expect(display('country').textContent).toBe('custom: Singaore')
    expect(must('[data-field="country"]').textContent).toContain('Not in the country list. Choose one to replace it.')
    expect(dirty('country')).toBe(false)
    expect(dirty('region')).toBe(false)
  })
})

describe('CR2: choosing a Country sets its Region; Region stays editable', () => {
  test('picking Singapore sets Region to APAC', async () => {
    await mount()
    await open('country')
    await typeIn(must('[data-testid="input-country"]') as HTMLInputElement, 'Sing')
    await key(must('[data-testid="input-country"]'), 'Enter')
    expect(display('region').textContent).toBe('APAC')
    expect(dirty('region')).toBe(true)
    // The mockup's two lines: under Region, and under the Country that moved it.
    expect(must('[data-testid="hint-region"]').textContent).toBe('Filled from Country. You can change it.')
    expect(must('[data-testid="hint-country"]').textContent).toBe('Region updated to APAC.')
  })
  test('Region changed by hand keeps its value until the Country changes again', async () => {
    await mount()
    await open('country')
    await typeIn(must('[data-testid="input-country"]') as HTMLInputElement, 'Sing')
    await key(must('[data-testid="input-country"]'), 'Enter')
    await open('region')
    await pickSelect(must('[data-testid="input-region"]') as HTMLSelectElement, 'Middle East')
    expect(display('region').textContent).toBe('Middle East')
    await open('country')
    await typeIn(must('[data-testid="input-country"]') as HTMLInputElement, 'Tun')
    await key(must('[data-testid="input-country"]'), 'Enter')
    expect(display('region').textContent).toBe('Africa')
  })
  test('the customer address pair does the same: commCountry sets commRegion', async () => {
    await mount()
    await open('commCountry')
    await typeIn(must('[data-testid="input-commCountry"]') as HTMLInputElement, 'Ice')
    await key(must('[data-testid="input-commCountry"]'), 'Enter')
    expect(display('commCountry').textContent).toBe('Iceland')
    expect(display('commRegion').textContent).toBe('Europe & UK')
  })
})

// ── FOUND BY THE PROBE (S1, S4), and this round's to fix: CT1 made the Term
// quote tab a SECOND WRITER of `duration`. The draft store kept a SAVED draft
// after its save, so when another writer later moved the value, the old draft
// came back as "1 change" and the next Save would have written it back.
describe('a saved draft does not come back when another writer moves the value', () => {
  test('save 36, another writer moves it to 60: the row reads 60 and nothing is dirty', async () => {
    const props = (duration: string) => ({
      source: source({ duration }), links: [], closeMoves: 0, oppId: 'opp1', onSave: () => {}, onChanged: () => {},
      pricing: { method: 'commercials' as const, terms: TERMS, countries: COUNTRIES, busy: false, error: null, disabled: false, onChoose: () => {} },
    })
    document.body.innerHTML = '<div id="host"></div><div id="opp-band-root"></div>'
    host = document.getElementById('host')!
    root = createRoot(host)
    const render = async (d: string) => { await act(async () => { root.render(<ShellProvider services={shellServices()}><ReferencePanel {...props(d)} /></ShellProvider>) }) }
    await render('60')
    await open('duration')
    await typeIn(must('[data-testid="input-duration"]') as HTMLInputElement, '36')
    expect(dirty('duration')).toBe(true)
    await render('36')
    expect(dirty('duration'), 'saved: the record now holds the draft').toBe(false)
    await render('60')
    expect(display('duration').textContent).toContain('60')
    expect(dirty('duration'), 'the saved draft came back as a change').toBe(false)
  })
  test('a REAL unsaved edit is kept when another writer moves the value (it is the person\'s)', async () => {
    const props = (duration: string) => ({
      source: source({ duration }), links: [], closeMoves: 0, oppId: 'opp1', onSave: () => {}, onChanged: () => {},
      pricing: { method: 'commercials' as const, terms: TERMS, countries: COUNTRIES, busy: false, error: null, disabled: false, onChoose: () => {} },
    })
    document.body.innerHTML = '<div id="host"></div><div id="opp-band-root"></div>'
    host = document.getElementById('host')!
    root = createRoot(host)
    const render = async (d: string) => { await act(async () => { root.render(<ShellProvider services={shellServices()}><ReferencePanel {...props(d)} /></ShellProvider>) }) }
    await render('60')
    await open('duration')
    await typeIn(must('[data-testid="input-duration"]') as HTMLInputElement, '48')
    await render('72')
    expect(dirty('duration')).toBe(true)
    expect((must('[data-testid="input-duration"]') as HTMLInputElement).value).toBe('48')
  })
})

describe('PM3: a switch over unsaved edits on the tab being hidden', () => {
  const shell = (dirtyNames: string[]) => {
    const calls: string[] = []
    let proceed: (() => void) | null = null
    const s = shellServices({
      confirmDiscard: (p: () => void) => { calls.push('confirm'); proceed = p },
      ...({ isSourceDirty: (n: string) => dirtyNames.includes(n), discardSource: (n: string) => { calls.push(`discard:${n}`) } } as Partial<ShellServices>),
    })
    return { s, calls, accept: () => proceed?.() }
  }
  test('to Custom over a dirty term quote: the dialogue first, then the discard, then the write', async () => {
    const { switchPricingMethod } = await later('../reference/pricingSwitch')
    const { s, calls, accept } = shell(['term_quote'])
    const write = vi.fn(async () => { calls.push('write') })
    switchPricingMethod(s, 'term_quote', 'commercials', write)
    expect(calls).toEqual(['confirm'])
    expect(write).not.toHaveBeenCalled()
    accept()
    await Promise.resolve()
    expect(calls).toEqual(['confirm', 'discard:term_quote', 'write'])
    expect(write).toHaveBeenCalledWith('commercials')
  })
  test('to Term pricing over a dirty Custom form names the commercials source', async () => {
    const { switchPricingMethod } = await later('../reference/pricingSwitch')
    const { s, calls, accept } = shell(['commercials'])
    switchPricingMethod(s, 'commercials', 'term_quote', vi.fn(async () => {}))
    accept()
    expect(calls).toEqual(['confirm', 'discard:commercials'])
  })
  test('a clean hidden tab asks nothing and writes at once; edits on the tab that stays do not ask', async () => {
    const { switchPricingMethod } = await later('../reference/pricingSwitch')
    const { s, calls } = shell(['commercials'])
    const write = vi.fn(async () => {})
    switchPricingMethod(s, 'term_quote', 'commercials', write)
    expect(calls).toEqual([])
    expect(write).toHaveBeenCalledWith('commercials')
  })
})

describe('PM2: only the active pricing tab is shown', () => {
  const strip = () => {
    document.body.innerHTML = `<div id="opp-detail-tabs">
      <button class="detail-tab" data-opp-tab="reference">Reference</button>
      <button class="detail-tab" data-opp-tab="term">Term quote</button>
      <button class="detail-tab" data-opp-tab="commercial">Commercials</button>
      <button class="detail-tab" data-opp-tab="assessment">Assessment</button></div>`
  }
  const tab = (k: string) => document.querySelector(`[data-opp-tab="${k}"]`) as HTMLButtonElement
  test('Term pricing shows Term quote and hides the other', async () => {
    const { applyPricingTabs } = await later('../term-quote/pricingTabs')
    strip()
    applyPricingTabs(document, 'term_quote')
    expect(tab('term').hidden).toBe(false)
    expect(tab('commercial').hidden).toBe(true)
    expect(tab('reference').hidden).toBe(false)
  })
  test('Custom shows the Commercials tab, labelled "Custom pricing", and hides Term quote', async () => {
    const { applyPricingTabs } = await later('../term-quote/pricingTabs')
    strip()
    applyPricingTabs(document, 'commercials')
    expect(tab('commercial').hidden).toBe(false)
    expect(tab('commercial').textContent).toBe('Custom pricing')
    expect(tab('term').hidden).toBe(true)
  })
  test('a hidden tab that was open hands the selection to Reference', async () => {
    const { applyPricingTabs } = await later('../term-quote/pricingTabs')
    strip()
    tab('term').classList.add('active')
    const sw = vi.fn()
    ;(window as unknown as { switchOppTab?: unknown }).switchOppTab = sw
    applyPricingTabs(document, 'commercials')
    expect(sw).toHaveBeenCalledWith('reference')
  })
})

describe('PM3: the shell forwards a source\'s discard and asks one source', () => {
  test('registerDirtySource passes the discard through; isSourceDirty and discardSource reach the registry', async () => {
    const { shellServices: real } = await import('../shell-services')
    const seen: unknown[] = []
    const w = window as unknown as Record<string, unknown>
    w.tmsRegisterDirtySource = (n: string, d: () => boolean, x: () => void) => { seen.push([n, typeof d, typeof x]); return () => {} }
    w.tmsSourceDirty = (n: string) => n === 'term_quote'
    w.tmsDiscardSource = (n: string) => { seen.push(`discard:${n}`) }
    const r = real as unknown as { registerDirtySource: (n: string, d: () => boolean, x?: () => void) => void, isSourceDirty: (n: string) => boolean, discardSource: (n: string) => void }
    r.registerDirtySource('term_quote', () => true, () => {})
    expect(seen[0]).toEqual(['term_quote', 'function', 'function'])
    expect(r.isSourceDirty('term_quote')).toBe(true)
    expect(r.isSourceDirty('commercials')).toBe(false)
    r.discardSource('commercials')
    expect(seen).toContain('discard:commercials')
  })
})
