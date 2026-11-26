// ── TIDY_1 CR1a on the screen: the Country combobox ignores accents and case
// (John, 2026-11-26). Typing the unaccented name finds the accented country,
// Enter picks the LISTED spelling, and that country's Region follows (CR2).
//
// Derived from the ruling, not from the component. Red first in its own
// commit as `test.fails`; plain tests once built.
import { describe, test, expect } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { shellServices } from './fixtures'
import { ShellProvider } from '../ShellContext'
import { ReferencePanel } from '../reference/ReferencePanel'
import type { ReferenceSource } from '../reference/descriptors'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const COUNTRIES = [
  { country: "Côte d'Ivoire", region: 'Africa' }, { country: 'Curaçao', region: 'Americas' },
  { country: 'Réunion', region: 'Africa' }, { country: 'Cuba', region: 'Americas' },
  { country: 'Iceland', region: 'Europe & UK' }, { country: 'Singapore', region: 'APAC' },
]
const TERMS = [12, 24, 36, 48, 60, 72, 84, 96, 108, 120]
const source = (): ReferenceSource => ({
  payload: { name: 'Deal', country: 'Iceland', region: 'Europe & UK', commCountry: '', commRegion: '', duration: '60' },
  details: {}, account: { id: 'a1', name: 'Account' }, staff: [],
  reference: 'TT-SGP-TEST-0001', status: 'Qualification', createdAt: '2026-11-26',
})

let host: HTMLElement
let root: Root
const mount = async () => {
  document.body.innerHTML = '<div id="host"></div><div id="opp-band-root"></div>'
  host = document.getElementById('host')!
  root = createRoot(host)
  await act(async () => {
    root.render(
      <ShellProvider services={shellServices({ canEditFields: () => true })}>
        <ReferencePanel source={source()} links={[]} closeMoves={0} oppId="opp1" onSave={() => {}} onChanged={() => {}}
          pricing={{ method: 'commercials', terms: TERMS, countries: COUNTRIES, busy: false, error: null, disabled: false, onChoose: () => {} }} />
      </ShellProvider>)
  })
}
const must = (sel: string) => { const e = host.querySelector(sel) as HTMLElement | null; if (!e) throw new Error(`no ${sel}`); return e }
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
const options = (n: string) => [...host.querySelectorAll(`[data-field="${n}"] [role="option"]`)]

describe('CR1a: the Country combobox ignores accents and case', () => {
  test.fails('"cote" lists Côte d\'Ivoire, marked as a starts-with match', async () => {
    await mount()
    await open('country')
    await typeIn(must('[data-testid="input-country"]') as HTMLInputElement, 'cote')
    const o = options('country')
    expect(o.map((x) => x.textContent)).toEqual(["Côte d'Ivoire"])
    expect(o[0].className).toContain('combo-starts')
  })
  test.fails('"curacao" and "REUNION" each list their accented country', async () => {
    await mount()
    await open('country')
    const input = must('[data-testid="input-country"]') as HTMLInputElement
    await typeIn(input, 'curacao')
    expect(options('country').map((x) => x.textContent)).toEqual(['Curaçao'])
    await typeIn(input, 'REUNION')
    expect(options('country').map((x) => x.textContent)).toEqual(['Réunion'])
  })
  test.fails('Enter on "reunion" picks the LISTED spelling and sets its Region', async () => {
    await mount()
    await open('country')
    const input = must('[data-testid="input-country"]') as HTMLInputElement
    await typeIn(input, 'reunion')
    await key(input, 'Enter')
    expect(display('country').textContent).toBe('Réunion')
    expect(display('region').textContent).toBe('Africa')
  })
  test.fails('the customer address Country folds the same way', async () => {
    await mount()
    await open('commCountry')
    const input = must('[data-testid="input-commCountry"]') as HTMLInputElement
    await typeIn(input, 'curacao')
    await key(input, 'Enter')
    expect(display('commCountry').textContent).toBe('Curaçao')
    expect(display('commRegion').textContent).toBe('Americas')
  })
})
