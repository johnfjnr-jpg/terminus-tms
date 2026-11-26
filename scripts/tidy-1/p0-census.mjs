#!/usr/bin/env node
// TIDY_1 Phase 0, P1 and P2 (John, 2026-11-26): a READ-ONLY census of live
// opportunities. Nothing here writes.
//
//   node --env-file=.env scripts/tidy-1/p0-census.mjs
//
// P1 (CT): each live deal's stored Contract Duration (payload.duration)
// against its term quote's term (payload.termQuote.termMonths), and which
// durations are not in the TERMS setting, split by pricing method through the
// one reader (pricingMethodOf).
//
// P2 (CR): the Terminus Details Region and Country (payload.region,
// payload.country) and the customer address pair (commCountry, commRegion):
// which values occur. A DRAFT country-to-region mapping, built only from
// the countries that occur, then counts the deals whose stored Region would
// differ from the mapped one. The draft is a proposal for John, not data.
//
// Coverage is asserted (Verification 17): the opportunities walked equal the
// exact count, and every live opportunity has a latest revision. Output with
// record ids goes to .verify; the report carries counts (rule 4).
import { admin } from '../fixtures.mjs'
import { pricingMethodOf } from '../../src/lib/pricing-method.js'
import { writeFileSync, mkdirSync } from 'node:fs'

const db = admin()
const must = ({ data, error, count }, what) => { if (error) throw new Error(`${what}: ${error.message}`); return count ?? data }
const OUT = '.verify/tidy-1'
mkdirSync(OUT, { recursive: true })

const settings = must(await db.from('term_pricing_settings').select('key, value').in('key', ['TERMS']), 'TERMS')
const TERMS = settings.find((s) => s.key === 'TERMS')?.value
if (!Array.isArray(TERMS) || !TERMS.length) throw new Error('no TERMS setting read')
const defaults = must(await db.from('system_defaults').select('*'), 'system_defaults')

const opps = []
for (let from = 0; ; from += 1000) {
  const page = must(await db.from('records').select('id, status, owner_id, created_at')
    .eq('record_type', 'opportunity').is('deleted_at', null).order('id').range(from, from + 999), 'opportunities')
  opps.push(...page); if (page.length < 1000) break
}
const total = must(await db.from('records').select('id', { count: 'exact', head: true })
  .eq('record_type', 'opportunity').is('deleted_at', null), 'opp count')
if (opps.length !== total) throw new Error(`walked ${opps.length} live opportunities of ${total}`)

// The latest revision of each, by revision number. Paged per chunk with its
// own exact count, so a truncated page cannot read as fewer revisions.
const latest = new Map()
const ids = opps.map((o) => o.id)
for (let i = 0; i < ids.length; i += 100) {
  const chunk = ids.slice(i, i + 100)
  const n = must(await db.from('record_revisions').select('id', { count: 'exact', head: true }).in('record_id', chunk), 'rev count')
  let got = 0
  for (let from = 0; ; from += 1000) {
    const page = must(await db.from('record_revisions').select('record_id, revision_number, payload')
      .in('record_id', chunk).order('id').range(from, from + 999), 'revisions')
    got += page.length
    for (const r of page) { const cur = latest.get(r.record_id); if (!cur || r.revision_number > cur.revision_number) latest.set(r.record_id, r) }
    if (page.length < 1000) break
  }
  if (got !== n) throw new Error(`walked ${got} revisions of ${n} in a chunk`)
}
const missing = opps.filter((o) => !latest.has(o.id))
if (missing.length) throw new Error(`${missing.length} live opportunities have no revision`)

// CALIBRATION, IN MEMORY ONLY (Verification 13): CAL=1 moves one deal's
// duration out of TERMS and one mapped deal's Region off its mapped value, so
// each zero above is shown able to read 1. Nothing is written.
if (process.env.CAL === '1') {
  const first = latest.get(opps[0].id); first.payload = { ...first.payload, duration: 37 }
  const sg = opps.map((o) => latest.get(o.id)).find((r) => String(r.payload?.country ?? '').trim().toLowerCase() === 'singapore')
  if (!sg) throw new Error('CAL: no Singapore deal to move')
  sg.payload = { ...sg.payload, region: 'Africa' }
  console.log('CALIBRATION RUN: in-memory injections, nothing written')
}

const tally = (m, k) => m.set(k, (m.get(k) ?? 0) + 1)
const asObj = (m) => Object.fromEntries([...m.entries()].sort((a, b) => b[1] - a[1]))
const blank = (v) => v === undefined || v === null || v === ''

// ── P1 ────────────────────────────────────────────────────────────────────
const p1 = { byMethod: {}, detail: [] }
for (const o of opps) {
  const p = latest.get(o.id).payload ?? {}
  const method = pricingMethodOf(p)
  const dur = blank(p.duration) ? null : Number(p.duration)
  const tq = p.termQuote && typeof p.termQuote === 'object' ? p.termQuote : null
  const tqTerm = tq && !blank(tq.termMonths) ? Number(tq.termMonths) : null
  const b = (p1.byMethod[method] ??= { deals: 0, durationBlank: 0, durationInTerms: 0, durationNotInTerms: 0, notInTermsValues: new Map(),
    withTermQuote: 0, termQuoteTermEqualsDuration: 0, termQuoteTermDiffers: 0, termQuoteTermDiffersButDurationBlank: 0, won: 0 })
  b.deals++
  if (o.status === 'Closed Won') b.won++
  if (dur === null) b.durationBlank++
  else if (TERMS.includes(dur)) b.durationInTerms++
  else { b.durationNotInTerms++; tally(b.notInTermsValues, dur) }
  if (tq) {
    b.withTermQuote++
    if (dur === null) b.termQuoteTermDiffersButDurationBlank++
    else if (tqTerm === dur) b.termQuoteTermEqualsDuration++
    else b.termQuoteTermDiffers++
  }
  p1.detail.push({ id: o.id, method, status: o.status, duration: dur, termQuoteTerm: tqTerm })
}
for (const b of Object.values(p1.byMethod)) b.notInTermsValues = asObj(b.notInTermsValues)

// ── P2 ────────────────────────────────────────────────────────────────────
const regionV = new Map(), countryV = new Map(), commCountryV = new Map(), commRegionV = new Map(), pairs = new Map()
for (const o of opps) {
  const p = latest.get(o.id).payload ?? {}
  tally(regionV, blank(p.region) ? '(blank)' : p.region)
  tally(countryV, blank(p.country) ? '(blank)' : p.country)
  tally(commCountryV, blank(p.commCountry) ? '(blank)' : p.commCountry)
  tally(commRegionV, blank(p.commRegion) ? '(blank)' : p.commRegion)
  tally(pairs, `${blank(p.country) ? '(blank)' : p.country} -> ${blank(p.region) ? '(blank)' : p.region}`)
}

// THE DRAFT MAPPING, a proposal only: every country that occurs, mapped to one
// of the five REGION_OPTIONS by plain geography. Keyed case-insensitively on
// the trimmed name, because Country is free text.
const DRAFT = {
  'united kingdom': 'Europe & UK', 'uk': 'Europe & UK', 'ireland': 'Europe & UK', 'germany': 'Europe & UK', 'france': 'Europe & UK',
  'netherlands': 'Europe & UK', 'spain': 'Europe & UK', 'italy': 'Europe & UK', 'sweden': 'Europe & UK', 'norway': 'Europe & UK', 'iceland': 'Europe & UK',
  'united states': 'Americas', 'usa': 'Americas', 'canada': 'Americas', 'brazil': 'Americas', 'mexico': 'Americas',
  'uae': 'Middle East', 'united arab emirates': 'Middle East', 'saudi arabia': 'Middle East', 'qatar': 'Middle East', 'kuwait': 'Middle East', 'oman': 'Middle East', 'bahrain': 'Middle East',
  'singapore': 'APAC', 'australia': 'APAC', 'japan': 'APAC', 'south korea': 'APAC', 'india': 'APAC', 'malaysia': 'APAC', 'new zealand': 'APAC', 'hong kong': 'APAC', 'indonesia': 'APAC', 'philippines': 'APAC', 'vietnam': 'APAC', 'thailand': 'APAC',
  'south africa': 'Africa', 'nigeria': 'Africa', 'kenya': 'Africa', 'egypt': 'Africa',
}
const mapped = (c) => DRAFT[String(c ?? '').trim().toLowerCase()]
const p2 = { countryBlank: 0, countryUnmapped: new Map(), regionBlankMappedWouldFill: 0, regionEqualsMapped: 0, regionDiffersFromMapped: 0, differPairs: new Map(), detail: [] }
for (const o of opps) {
  const p = latest.get(o.id).payload ?? {}
  if (blank(p.country)) { p2.countryBlank++; continue }
  const m = mapped(p.country)
  if (!m) { tally(p2.countryUnmapped, p.country); continue }
  if (blank(p.region)) p2.regionBlankMappedWouldFill++
  else if (p.region === m) p2.regionEqualsMapped++
  else { p2.regionDiffersFromMapped++; tally(p2.differPairs, `${p.country} stored ${p.region}, mapped ${m}`); p2.detail.push({ id: o.id, country: p.country, region: p.region, mapped: m }) }
}

const result = {
  population: { liveOpportunities: opps.length, withLatestRevision: latest.size, TERMS, durationDefault: defaults.filter((d) => JSON.stringify(d).includes('duration')) },
  p1: { byMethod: p1.byMethod },
  p2: {
    region: asObj(regionV), country: asObj(countryV), commCountry: asObj(commCountryV), commRegion: asObj(commRegionV),
    countryRegionPairs: asObj(pairs),
    againstDraft: { countryBlank: p2.countryBlank, countryUnmapped: asObj(p2.countryUnmapped), regionBlankMappedWouldFill: p2.regionBlankMappedWouldFill,
      regionEqualsMapped: p2.regionEqualsMapped, regionDiffersFromMapped: p2.regionDiffersFromMapped, differPairs: asObj(p2.differPairs) },
  },
}
if (process.env.CAL !== '1') writeFileSync(`${OUT}/p0-census.json`, JSON.stringify({ ...result, p1detail: p1.detail, p2detail: p2.detail }, null, 2))
console.log(JSON.stringify(result, null, 2))
