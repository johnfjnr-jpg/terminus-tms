// ── ROUND 5 PHASE 1 ITEM 2: THE REFERENCE TAB'S DESCRIPTORS ─────────────
//
// FROM THE CENSUS, not from the vanilla's constants. `scripts/round5/
// field-census.mjs` read these off an initialised, exercised record and a
// second instrument agreed exactly: 21 keys in source, 21 rows rendered, none
// in either direction alone.
//
// The vanilla's own constants are `const` at module scope in a classic script,
// so a bundle cannot read them at all (Phase 0 item 1's declaration table).
// That makes this a redesign rather than an accessor, which is what Round 2
// did for `terminusStaffCache`.
import type { FieldDescriptor } from '../field-row/types'
import { formatDate as fmtDate } from '../../../src/lib/format-dates.js'
import { REGIONS, isListedCountry, regionOfCountry, customCountryText } from '../../../src/lib/country-regions.js'
import { durationOptions, isOfferedTerm } from '../../../src/lib/contract-duration.js'

// ONE list of regions: the shared module's, which the table's check holds too.
export const REGION_OPTIONS = [...REGIONS]

/**
 * TIDY_1 (John 2026-11-26): what the Reference rows need beyond the record.
 * `method` decides Contract Duration's editor (CT); `terms` is the TERMS
 * setting and `countries` the country_regions table, each null until loaded.
 */
export interface ReferenceContext {
  method: 'term_quote' | 'commercials'
  terms: number[] | null
  countries: { country: string, region: string }[] | null
}
const NO_CONTEXT: ReferenceContext = { method: 'commercials', terms: null, countries: null }
export const OPP_TYPE_OPTIONS = ['Terminus Led', 'Tender']

/** A7: the flag is a DIRECT INPUT on the surface, not one of the 21 rows. */
export const SAME_AS_ACCOUNT = 'commAddressSameAsAccount'

/**
 * The account's shipping keys, in the order the six proposal-address rows
 * display them. Item 5's B5: when the flag is on, the read-only rows render
 * the ACCOUNT's values live. Nothing is copied into the opportunity payload,
 * so an account address change is reflected without a re-save.
 */
export const ACCOUNT_SHIPPING_KEYS = [
  'shippingAddress', 'shippingAddress2', 'shippingCity',
  'shippingPostcode', 'shippingCountry', 'shippingRegion',
] as const

export interface ReferenceSource {
  payload: Record<string, unknown>
  /** `opportunity_details`. `estClose` reads from here, not from the payload. */
  details: Record<string, unknown>
  account: (Record<string, unknown> & { id?: string, name?: string }) | null
  /** Staff names for the four staff pickers, from the shell's own cache. */
  staff: string[]
  reference: string | null
  status: string | null
  createdAt: string | null
}

const str = (v: unknown): string => (v == null ? '' : String(v))

/**
 * A stored timestamp is not a date a person reads. The vanilla runs
 * `formatDate(opp.created_at)` here; rendering the raw column gave
 * "2026-09-06T14:12:05.80658+00:00" on the Date Created row, which the
 * capture showed and no assertion could.
 */
export const asDate = (v: unknown): string => {
  const s = str(v)
  if (!s) return ''
  // R7: the one formatter. The superseded comment read "The shell's own
  // format, so the two surfaces read the same while both exist" - which was
  // TRUE of this copy and false of AccountView's, and nothing could tell you
  // which. Verification 20: "kept identical to" marks an unproven claim.
  // The unparseable-input passthrough this file chose deliberately is now the
  // module's behaviour for every caller.
  return fmtDate(s)
}

/** Today, as the native `min` for a field that declares no past. A4. */
export const todayIso = (now: Date): string => now.toISOString().slice(0, 10)

/**
 * The 21 click-to-edit rows, in render order, per section.
 *
 * `sameAsAccount` decides the shape: with it ON the six proposal-address rows
 * become read-only and render the account's values (census: 15 editable and 11
 * read-only, against 21 and 5 with it off).
 */
export function referenceFields(
  src: ReferenceSource, sameAsAccount: boolean, now: Date, ctx: ReferenceContext = NO_CONTEXT,
): FieldDescriptor[] {
  const p = src.payload
  const staffField = (name: string, label: string): FieldDescriptor =>
    ({ name, label, value: str(p[name]), options: src.staff })

  // ── CR1: A COUNTRY IS A COMBOBOX OVER country_regions ─────────────────
  // Only a listed country can be chosen; a stored value the list does not hold
  // reads "custom: <text>" with a warning, and nothing rewrites it. Until the
  // list has loaded the row is still the combobox (the door and the census
  // are unchanged) with nothing to pick, and shows the stored name as itself
  // (displayValueFor: a value `unlisted` declares readable).
  const countryField = (name: string, label: string): FieldDescriptor => {
    const value = str(p[name])
    const list = ctx.countries
    return {
      name, label, value, editor: 'combobox',
      options: (list ?? []).map((r) => r.country),
      unlisted: customCountryText,
      hint: (v) => {
        if (!list) return null
        if (v && !isListedCountry(list, v)) return { text: 'Not in the country list. Choose one to replace it.', warn: true }
        const region = v !== value ? regionOfCountry(list, v) : null
        return region ? { text: `Region updated to ${region}.` } : null
      },
    }
  }
  // CR2: Region is filled from Country and stays editable.
  const regionField = (name: string, label: string, countryKey: string): FieldDescriptor => ({
    name, label, value: str(p[name]), options: REGION_OPTIONS,
    hint: (_v, valueOf) => {
      const c = valueOf(countryKey)
      if (!c || !ctx.countries) return null
      return isListedCountry(ctx.countries, c)
        ? { text: 'Filled from Country. You can change it.' }
        : { text: 'Kept as stored.' }
    },
  })

  // ── CT: CONTRACT DURATION BY METHOD ─────────────────────────────────────
  // Term pricing: a dropdown of TERMS, "<n> years (<m> months)", and a stored
  // duration not in TERMS reads "custom: <m> months" until chosen. Custom: any
  // number of months. Until TERMS has loaded a term-priced row reads, it does
  // not offer a free box it would then take away.
  const durationField = (): FieldDescriptor => {
    const value = str(p.duration)
    if (ctx.method === 'term_quote') {
      const terms = ctx.terms
      if (!terms) return { name: 'duration', label: 'Contract Duration', value, readOnly: true, suffix: value ? 'months' : undefined }
      return {
        name: 'duration', label: 'Contract Duration', value, options: durationOptions(terms, value),
        hint: (v) => (v === '' || isOfferedTerm(terms, v)
          ? { text: 'Same term as the Term quote tab.' }
          : { text: 'Term quotes price only the offered terms. Choose one.', warn: true }),
      }
    }
    return {
      name: 'duration', label: 'Contract Duration', value, inputMode: 'numeric', suffix: 'months',
      hint: () => ({ text: 'Any number of months on a Custom-priced deal.' }),
    }
  }

  const addressRow = (name: string, label: string, i: number): FieldDescriptor =>
    sameAsAccount
      // B5: the ACCOUNT's value, live, and read-only. Not copied.
      ? { name, label, value: str(src.account?.[ACCOUNT_SHIPPING_KEYS[i]]), readOnly: true }
      : name === 'commCountry' ? countryField(name, label)
      : name === 'commRegion' ? regionField(name, label, 'commCountry')
      : { name, label, value: str(p[name]) }

  return [
    // The header. Rendered by its own markup in the vanilla; a row here.
    { name: 'name', label: 'Opportunity Name', value: str(p.name) },

    // ref-terminus-rows
    staffField('lead', 'Opportunity owner'),
    staffField('commercial', 'Comm. Auth'),
    staffField('technical', 'Tech. Auth'),
    staffField('legal', 'Legal Auth'),
    // CR: Country before Region (the order is the panel's; these are data).
    countryField('country', 'Country'),
    regionField('region', 'Region', 'country'),

    // ref-customer-rows
    { name: 'customerLead', label: 'Client Lead', value: str(p.customerLead) },
    addressRow('commAddress', 'Address Line 1', 0),
    addressRow('commAddress2', 'Address Line 2', 1),
    addressRow('commCity', 'City', 2),
    addressRow('commPostcode', 'Postcode / Zip', 3),
    addressRow('commCountry', 'Country', 4),
    addressRow('commRegion', 'Region', 5),

    // ref-dates-rows. A4: `min` is declared here, so every field that wants
    // the constraint gets it - Phase 0 finding 1 fixed by construction.
    { name: 'estClose', label: 'Est. Close Date', editor: 'date',
      // NOT a payload key (A5): opportunity_details.forecast_close_date.
      value: str(src.details.forecast_close_date), min: todayIso(now) },
    { name: 'actualClose', label: 'Actual Close Date', editor: 'date', value: str(p.actualClose) },
    { name: 'estGoLive', label: 'Est. Go Live', editor: 'date',
      value: str(p.estGoLive), min: todayIso(now) },
    { name: 'actualGoLive', label: 'Actual Go Live', editor: 'date', value: str(p.actualGoLive) },
    // CT: by method. The label loses "(months)": on Term pricing the choice
    // reads in years and months, and on Custom the suffix says months.
    durationField(),

    // ref-opptype-row and the summary
    { name: 'oppType', label: 'Opportunity Type', value: str(p.oppType), options: OPP_TYPE_OPTIONS },
    { name: 'summary', label: 'Executive Summary', editor: 'textarea',
      value: str(p.summary), rows: 3, placeholder: 'No summary captured yet.' },
  ]
}

/**
 * The five read-only rows, which are NOT `FieldRow`s with `readOnly` set on a
 * field the surface owns - they are values from elsewhere on the record.
 *
 * Behaviour 7, and the 2026-09-06 addendum's ruling on it: no opener and NO
 * TAB STOP. The vanilla's five carry `tabindex="0"` because `app.js`'s
 * ownership sweep lists `.ref-field-display` with no `:not(.readonly)`; that
 * is a side effect of a selector written about editable rows, and the contract
 * is what this follows.
 */
export function referenceReadOnly(src: ReferenceSource, closeMoves: unknown): FieldDescriptor[] {
  return [
    { name: 'ro-reference', label: 'Terminus Reference', value: str(src.reference), readOnly: true },
    { name: 'ro-stage', label: 'Stage', value: str(src.status), readOnly: true },
    { name: 'ro-account', label: 'Account', value: src.account?.name || 'Not linked', readOnly: true },
    { name: 'ro-created', label: 'Date Created', value: asDate(src.createdAt), readOnly: true },
    { name: 'ro-moves', label: 'Est. Close Date Moves', value: str(closeMoves ?? 0), readOnly: true },
  ]
}

/** Does the linked account have a shipping address to stand in for? B6. */
export function accountHasShipping(account: ReferenceSource['account']): boolean {
  return ACCOUNT_SHIPPING_KEYS.some((k) => String(account?.[k] ?? '').trim() !== '')
}
