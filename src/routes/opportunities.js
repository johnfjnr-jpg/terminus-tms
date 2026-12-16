import { createUserClient } from '../supabase.js'
import { readSystemDefaults, defaultsForConditionalFields, validateFactoringTermAgainstDuration } from '../lib/system-defaults.js'
import { PRICING_OWNED_KEYS, closedWonPricingRefusal } from '../lib/pricing-keys.js'
import { recordScoreEntry } from '../lib/score-entry.js'
import { sendWriteError, sendRefusal } from '../lib/write-errors.js'
import { appendRecordRevision, SINGLE_KEY_RMW, readExpectedRevision } from '../lib/record-revision.js'
import { isValidIsoDate, isValidNonNegativeInteger, isValidNonNegativePercent, isNotPastIsoDate } from '../lib/field-validation.js'
// R-C2b: the SAME list the calculator honours, so the route cannot accept a
// key the pricing will silently ignore.
import { PRICE_OVERRIDE_KEYS } from '../lib/deal-calculator.js'
// The derivation's own row list, imported rather than restated, so a fourth
// OPEX row reaches this validation without anybody remembering.
import { OPEX_FEE_KEYS } from '../lib/opex.js'
import { closeDateChangeKind, closeDateNeedsReason } from '../lib/opportunity-dates.js'
import { WRITABLE_NUMERIC_KEYS, isStorableNumeric } from '../lib/numeric-payload.js'
import { headlineTcv, weightedValue, issuedMajor, workingVersionOf, approvedVersionOf, wonHeadline, wonVersionsOf } from '../lib/opportunity-headline.js'
// TERM_QUOTES P6: today's term settings, read once per request, for a term record's headline.
import { readTermParams } from '../lib/term-params.js'
import { PRICING_METHODS, pricingLabelOf } from '../lib/pricing-method.js'
import { readCountryRegions, unlistedCountryRefusal, withListedSpelling } from '../lib/country-regions.js'
import { paymentBasisText, termQuoteShapeRefusal } from '../lib/term-quote.js'
import { WON_STAGE } from '../lib/pricing-keys.js'
// R-L4a: the link and the scope word, imported rather than restated.
import { linkApprovalsToVersions, VERSION_SCOPE } from '../lib/version-approval.js'
import { versionLabel } from '../lib/version-label.js'
import { resolveCurrentBatches, catalogToRates } from '../lib/base-costs.js'

// The catalog, resolved the way deal-sheet-versions.js and deals.js resolve it,
// through the one shared file. A second reading of base_cost_batches here would
// be a second reader of the prices the whole system quotes against.
async function currentRates(db) {
  const { data, error } = await db
    .from('base_cost_batches')
    .select('id, product, batch_label, effective_from, unit_cost, install_cost_existing, install_cost_new, hosting_cost_month')
  if (error) throw new Error(`Base Cost Data could not be read: ${error.message}`)
  const asOf = new Date().toISOString().slice(0, 10)
  return catalogToRates(resolveCurrentBatches(data ?? [], asOf))
}

// `dbFor` (plugin option) is the caller's client factory for PATCH
// /opportunities/:id. It defaults to createUserClient and exists so
// scripts/tests/opportunity-patch-read-failure.test.mjs can drive the real
// route over HTTP against a database whose before-read fails (STEADY_2 item 1).
export default async function opportunitiesRoutes(app, opts = {}) {
  const dbFor = opts.dbFor ?? createUserClient
  // GET /api/opportunities
  app.get('/opportunities', async (request, reply) => {
    const db = createUserClient(request.jwt)

    const { data: opps, error: oppsErr } = await db
      .from('records')
      .select('*, opportunity_details!opportunity_details_record_id_fkey(*)')
      .eq('record_type', 'opportunity')
      .is('deleted_at', null)
      .order('created_at', { ascending: false })

    if (oppsErr) {
      request.log.error({ err: oppsErr }, 'failed to list opportunities')
      return reply.code(500).send({ error: oppsErr.message })
    }
    if (!opps.length) return []

    const ids = opps.map(o => o.id)
    const { data: revs, error: revErr } = await db
      .from('record_revisions')
      .select('record_id, payload')
      .in('record_id', ids)
      .order('revision_number', { ascending: false })

    if (revErr) {
      request.log.error({ err: revErr }, 'failed to fetch opportunity revisions')
      return reply.code(500).send({ error: revErr.message })
    }

    const latestPayload = {}
    for (const rev of revs ?? []) {
      if (!latestPayload[rev.record_id]) latestPayload[rev.record_id] = rev.payload
    }

    // ── THE HEADLINE FIGURES, COMPUTED ONCE ──────────────────────────────
    //
    // The list table and the record banner show the same numbers, so they are
    // computed in one place and read by both. The catalog is resolved ONCE for
    // the whole list rather than per row.
    //
    // A failure to read the catalog is not a failure to list opportunities: the
    // figures come back null and the table says so, where a 500 would take the
    // whole screen away over a derived column.
    let catalog = null
    try { catalog = (await currentRates(db)).rates } catch { catalog = null }
    // TERM_QUOTES P6: the same rule for a term record's figures. Null settings
    // leave every term headline unpriced ('--'), never 0.
    const termParams = await readTermParams(db)

    // ── THE ACCOUNT NAME, FROM THE ACCOUNT. T1, 2026-09-02 ───────────────
    //
    // NOT `payload.company_name`, which is the Opportunity's own copy and can
    // differ from the account it is linked to. The detail route already
    // resolves the real one through the account's latest revision, and a list
    // column showing a different name from the record it opens would be two
    // readers of one thing (Verification 20).
    //
    // Resolved in TWO queries for the whole list rather than two per row.
    const accountIds = [...new Set(opps.map((o) => o.account_id).filter(Boolean))]
    const accountName = {}
    if (accountIds.length) {
      const { data: acctRecs, error: arErr } = await db.from('records')
        .select('id').in('id', accountIds).is('deleted_at', null)
      if (arErr) return reply.code(500).send({ error: arErr.message })
      const liveIds = (acctRecs ?? []).map((r) => r.id)
      if (liveIds.length) {
        const { data: acctRevs, error: avErr } = await db.from('record_revisions')
          .select('record_id, revision_number, payload')
          .in('record_id', liveIds)
          .order('revision_number', { ascending: false })
        if (avErr) return reply.code(500).send({ error: avErr.message })
        // Ordered newest first, so the first sighting of each id is its latest.
        for (const rev of acctRevs ?? []) {
          if (!(rev.record_id in accountName)) accountName[rev.record_id] = rev.payload?.name ?? null
        }
      }
    }

    // FROZEN_FIGURES R-FF4: a Closed Won row's value is its won version's.
    let won
    try { won = await wonVersionsOf(db, opps.filter((o) => o.status === WON_STAGE).map((o) => o.id)) }
    catch (err) { return reply.code(500).send({ error: err.message }) }

    return opps.map(opp => {
      const payload = latestPayload[opp.id] ?? {}
      const det = opp.opportunity_details ?? {}
      const live = headlineTcv(payload, { catalog, termParams, testBedCost: det.test_bed_cost ?? 0 })
      const head = wonHeadline({ status: opp.status, wonVersion: won.get(opp.id) ?? null, liveTcv: live, testBedCost: det.test_bed_cost ?? 0 })
      const prob = det.probability_override_pct ?? det.probability_pct ?? null
      return {
        ...opp,
        payload,
        account_name: opp.account_id ? (accountName[opp.account_id] ?? null) : null,
        total_contract_value: head.tcv,
        weighted_value: weightedValue(head.tcv, prob),
        headline_source: head.source,
        headline_note: head.note,
      }
    })
  })

  // GET /api/opportunities/:id
  app.get('/opportunities/:id', async (request, reply) => {
    const db = createUserClient(request.jwt)

    const [oppResult, revResult] = await Promise.all([
      db.from('records')
        .select('*, opportunity_details!opportunity_details_record_id_fkey(*)')
        .eq('id', request.params.id)
        .eq('record_type', 'opportunity')
        .is('deleted_at', null)
        .maybeSingle(),
      db.from('record_revisions')
        .select('revision_number, payload, created_at')
        .eq('record_id', request.params.id)
        .order('revision_number', { ascending: false })
        .limit(1)
        .maybeSingle()
    ])

    // A failed read is a 500 and only a missing row is a 404 (STEADY_2 item 1,
    // one of the five 404-on-error sites). The revision read is checked here
    // too: unchecked it answered `latest_revision_number: 1`, a wrong write
    // precondition (Architecture 13).
    if (oppResult.error) {
      request.log.error({ err: oppResult.error }, 'failed to read the opportunity')
      return reply.code(500).send({ error: oppResult.error.message })
    }
    if (!oppResult.data) {
      return reply.code(404).send({ error: 'not found' })
    }
    if (revResult.error) {
      request.log.error({ err: revResult.error }, 'failed to read the opportunity revision')
      return reply.code(500).send({ error: revResult.error.message })
    }

    const opp = oppResult.data

    // Account resolved server-side now (2026-08-16), matching Test
    // Bed's own GET /test-beds/:id exactly - Account became read-only
    // and inherited (no more Link-to-Account UI), so the frontend can no
    // longer rely on accountsCache being populated (that depended on the
    // removed panel's own on-open refresh, or on having visited
    // Contacts/Leads first). Same shape Test Bed returns: { id, name } |
    // null.
    let account = null
    if (opp.account_id) {
      const { data: acctRec, error: acctRecErr } = await db
        .from('records')
        .select('id, deleted_at')
        .eq('id', opp.account_id)
        .maybeSingle()
      if (acctRecErr) {
        request.log.error({ err: acctRecErr }, 'failed to read the opportunity\'s account')
        return reply.code(500).send({ error: acctRecErr.message })
      }
      if (acctRec && !acctRec.deleted_at) {
        const { data: acctRev, error: acctRevErr } = await db
          .from('record_revisions')
          .select('payload')
          .eq('record_id', acctRec.id)
          .order('revision_number', { ascending: false })
          .limit(1)
          .maybeSingle()
        if (acctRevErr) {
          request.log.error({ err: acctRevErr }, 'failed to read the opportunity\'s account revision')
          return reply.code(500).send({ error: acctRevErr.message })
        }
        // Round 34 Phase 5: the account's SHIPPING address travels with the
        // name, and it costs nothing: this handler already reads the account's
        // latest revision payload to get the name.
        //
        // IT IS RETURNED, NEVER COPIED. The proposal address on an Opportunity
        // is a flag saying "this deal uses the account's address", so the panel
        // renders the account's current value rather than a snapshot taken when
        // somebody ticked a box. A copy would go stale the day the account
        // moves and nothing would say so.
        //
        // SHIPPING rather than billing, confirmed with the business: shipping
        // is the delivery address, and the separate-PO-box case is what the
        // override exists for.
        const ap = acctRev?.payload ?? {}
        account = {
          id: acctRec.id,
          name: ap.name ?? null,
          shippingAddress: ap.shippingAddress ?? null,
          shippingAddress2: ap.shippingAddress2 ?? null,
          shippingCity: ap.shippingCity ?? null,
          shippingPostcode: ap.shippingPostcode ?? null,
          shippingCountry: ap.shippingCountry ?? null,
          shippingRegion: ap.shippingRegion ?? null,
        }
      }
    }

    // Every contact link on this Opportunity, unfiltered.
    //
    // FILTERED UNTIL ROUND 35 PHASE 5. From Round 3 Phase 3 this query
    // carried .in('role', VALID_OPPORTUNITY_BUYER_ROLES), four title-cased
    // strings feeding four fixed slots, and THAT FILTER IS WHY THE
    // VOCABULARY DIVERGED UNNOTICED: all four live Opportunities carried a
    // lowercase "commercial buyer" link that no slot ever displayed, because
    // the string did not match. Nothing looked broken, so nothing was
    // reported, and Phase 2 measured the cost across all 459 rows: 2 of 4
    // distinct roles already split across more than one spelling.
    //
    // The slots are gone and so is the filter. A panel that hides what it
    // cannot classify is how the next vocabulary diverges too.
    //
    // THE ERROR IS CHECKED, which the filtered query it replaces did not do.
    // A read whose error goes unchecked renders as an empty list, and here
    // that is indistinguishable from "this deal knows nobody", which is the
    // exact reading this panel exists to make trustworthy.
    const { data: allLinks, error: linksErr } = await db
      .from('record_contacts')
      .select('id, contact_id, role, role_id, role_other, created_at')
      .eq('record_id', opp.id)
      .order('created_at', { ascending: true })

    if (linksErr) {
      request.log.error({ err: linksErr }, 'failed to load contact links')
      return reply.code(500).send({ error: linksErr.message })
    }

    const links = allLinks ?? []
    const buyerContactIds = [...new Set(links.map(l => l.contact_id))]
    let buyerContactNames = {}
    if (buyerContactIds.length) {
      const { data: buyerContactRevs, error: buyerContactRevsErr } = await db
        .from('record_revisions')
        .select('record_id, payload')
        .in('record_id', buyerContactIds)
        .order('revision_number', { ascending: false })
      if (buyerContactRevsErr) {
        request.log.error({ err: buyerContactRevsErr }, 'failed to read linked contacts\' names')
        return reply.code(500).send({ error: buyerContactRevsErr.message })
      }
      for (const r of buyerContactRevs ?? []) {
        if (!(r.record_id in buyerContactNames)) buyerContactNames[r.record_id] = r.payload?.name ?? null
      }
    }

    // in_catalog: whether this link's role is one the catalog carries.
    //
    // AN EXACT MATCH, NOT A CASE-FOLDED ONE. "commercial buyer" and
    // "Commercial Buyer" are different values, and folding them here would
    // paper over the data-quality problem this panel exists to surface -
    // the same reasoning transitions.js already applies to variant matching.
    // A row reading "commercial buyer" against a catalog holding "Commercial
    // Buyer" is genuinely a role typed on the deal, and saying so is what
    // lets admin see what to reconcile.
    //
    // A STRING MATCH IS THE PHASE 3 MECHANISM AND PHASE 4 REPLACES IT. Once
    // the link row carries role_id, in_catalog is role_id !== null and this
    // comparison goes. It is written here rather than in the frontend so
    // there is one answer rather than two, and it is named here so the
    // replacement is a deletion rather than a second path left running.
    const { data: catalogRoles, error: catalogErr } = await db
      .from('contact_roles')
      .select('id, label')
    if (catalogErr) {
      request.log.error({ err: catalogErr }, 'failed to load the contact role catalog')
      return reply.code(500).send({ error: catalogErr.message })
    }
    const catalog = new Set((catalogRoles ?? []).map(r => r.label))

    // Round 35 Phase 4: role_id/role_other replace the string match for any
    // row the Key Customer Contacts panel wrote. in_catalog is now a fact
    // about the row rather than a comparison, for those rows; the comparison
    // survives only for rows that predate this phase and for Test Bed's,
    // which still carry text in `role`.
    const roleLabels = new Map((catalogRoles ?? []).map(r => [r.id, r.label]))

    // The current stance is the latest entry, and the history is every entry.
    // One query for every link on this record rather than one per link.
    let stanceByLink = new Map()
    if (links.length) {
      const { data: stanceRows, error: stanceErr } = await db
        .from('record_contact_stances')
        .select('id, record_contact_id, stance_id, note, created_by, created_at')
        .in('record_contact_id', links.map(l => l.id))
        .order('created_at', { ascending: false })
      if (stanceErr) {
        request.log.error({ err: stanceErr }, 'failed to load contact stances')
        return reply.code(500).send({ error: stanceErr.message })
      }
      const { data: stanceVocab, error: vocabErr } = await db
        .from('contact_stances')
        .select('id, label, axis')
      if (vocabErr) {
        request.log.error({ err: vocabErr }, 'failed to load the stance vocabulary')
        return reply.code(500).send({ error: vocabErr.message })
      }
      const stanceLabels = new Map((stanceVocab ?? []).map(v => [v.id, v]))
      for (const row of stanceRows ?? []) {
        const list = stanceByLink.get(row.record_contact_id) ?? []
        list.push({
          at: row.created_at,
          by: row.created_by,
          stance: stanceLabels.get(row.stance_id)?.label ?? null,
          axis: stanceLabels.get(row.stance_id)?.axis ?? null,
          note: row.note ?? null
        })
        stanceByLink.set(row.record_contact_id, list)
      }
    }

    const key_contacts = links.map(l => {
      // Ordered newest first by the query above, so [0] is current.
      const history = stanceByLink.get(l.id) ?? []
      return {
        id: l.id,
        contact_id: l.contact_id,
        name: buyerContactNames[l.contact_id] ?? null,
        role: l.role_id ? (roleLabels.get(l.role_id) ?? null) : (l.role_other ?? l.role),
        role_id: l.role_id,
        role_other: l.role_other,
        in_catalog: l.role_id ? true : (l.role_other ? false : catalog.has(l.role)),
        stance: history[0]?.stance ?? null,
        note: history[0]?.note ?? null,
        stance_history: history,
        linked_at: l.created_at
      }
    })

    // ── THE FRESHNESS THE SCREEN IS RENDERED AT. Round 41 G2/G3 ──────────
    //
    // The background poll compares this against what /pulse reports. It has to
    // come back WITH the record: establishing the baseline on the poll's first
    // tick instead would silently swallow any change that landed between the
    // load and that tick, and swallow it permanently, because the tick would
    // adopt the new value without re-reading.
    //
    // Its own read, checked, because an unchecked one here would hand the
    // screen a null baseline and the poll treats null as "no answer".
    const { data: freshRow, error: freshErr } = await db
      .from('record_freshness').select('freshness_at')
      .eq('record_id', request.params.id).maybeSingle()
    if (freshErr) {
      request.log.error({ err: freshErr }, 'failed to read record freshness for the detail view')
      return reply.code(500).send({ error: freshErr.message })
    }

    // ── THE BANNER'S FIGURES, from the same functions the list uses ──────
    //
    // The proposal version is the highest ISSUED major, ordered by (major,
    // minor) inside issuedMajor rather than by revision_number. Null here is
    // rendered as "none" by the screen, never as a blank.
    // ── R-L4a: THE APPROVED VERSION NEEDS THE APPROVAL STATE ────────────
    //
    // `issued_major` is set by PROMOTION and says nothing about approval, so
    // the field named "Approved version" was naming a version that might be
    // waiting on every track. Answering the question properly needs the
    // approvals, the requests that link them to versions, and the version-scoped
    // tracks this record type requires.
    //
    // FOUR EXTRA READS ON THIS ROUTE, AND THE COST IS STATED RATHER THAN HIDDEN.
    // They run inside the same Promise.all, so they cost one round trip's
    // latency rather than four, and `id` and `revision_number` join the version
    // row because the evaluator matches on them.
    const [{ data: verRows, error: verErr }, catalogResult, termParams, latestVer,
      approvalsRes, requestsRes, vRulesRes] = await Promise.all([
      db.from('deal_sheet_versions')
        .select('id, kind, status, major, minor, revision_number, inputs')
        .eq('record_id', request.params.id),
      // Caught to a marker rather than to null, and checked below: the detail
      // fails with a 500 when the catalog cannot be read (STEADY_2 item 1,
      // John's ruling). Swallowed to null, the headline computed with no
      // catalog and nothing said so. The LIST route keeps its fallback, whose
      // reason is written at its own site.
      currentRates(db).catch((err) => ({ readFailed: err })),
      readTermParams(db),
      /* P6: the LATEST version only, and its inputs. The row above stays light
         because `issuedMajor` needs three columns across every version; this
         one needs `inputs`, which is payload-sized, so it is bounded to the one
         version the Working Version field is about rather than widening the
         list query and carrying every version's inputs to the browser. */
      db.from('deal_sheet_versions')
        .select('kind, status, major, minor, inputs')
        .eq('record_id', request.params.id)
        .order('major', { ascending: false })
        .order('minor', { ascending: false })
        .limit(1),
      db.from('approvals')
        .select('track, decision, revision_number, approver_id, decided_at, request_id')
        .eq('record_id', request.params.id),
      db.from('transition_requests').select('id, frozen_version_id').eq('record_id', request.params.id),
      // The version-scoped tracks for this record TYPE, not for one transition:
      // the question here is "has this version been signed off", which is not
      // about any particular stage move.
      db.from('stage_gate_rules').select('requirement_detail')
        .eq('record_type', 'opportunity')
        .eq('requirement_type', 'approval_obtained'),
    ])
    if (verErr) {
      request.log.error({ err: verErr }, 'failed to read versions for the headline')
      return reply.code(500).send({ error: verErr.message })
    }
    if (catalogResult?.readFailed) {
      request.log.error({ err: catalogResult.readFailed }, 'failed to read the cost catalog for the headline')
      return reply.code(500).send({ error: catalogResult.readFailed.message })
    }
    // Each slot is checked by name: none may read as "no version", "no
    // approvals" or "no tracks" (STEADY_2 item 1, class D). Named rather than
    // looped, so the unchecked-result guard can see each one is read.
    const detailSlotErr = latestVer.error ?? approvalsRes.error ?? requestsRes.error ?? vRulesRes.error
    if (detailSlotErr) {
      request.log.error({ err: detailSlotErr }, 'failed to read versions, approvals or rules for the detail view')
      return reply.code(500).send({ error: detailSlotErr.message })
    }
    const headlinePayload = revResult.data?.payload ?? {}
    const det = opp.opportunity_details ?? {}
    const liveTcv = headlineTcv(headlinePayload, { catalog: catalogResult?.rates ?? null, termParams, testBedCost: det.test_bed_cost ?? 0 })
    // FROZEN_FIGURES R-FF4: a Closed Won record's value is its won version's.
    let won
    try { won = opp.status === WON_STAGE ? await wonVersionsOf(db, [opp.id]) : new Map() }
    catch (err) { return reply.code(500).send({ error: err.message }) }
    const head = wonHeadline({ status: opp.status, wonVersion: won.get(opp.id) ?? null, liveTcv, testBedCost: det.test_bed_cost ?? 0 })
    const tcv = head.tcv
    const prob = det.probability_override_pct ?? det.probability_pct ?? null

    return {
      ...opp,
      payload: headlinePayload,
      latest_revision_number: revResult.data?.revision_number ?? 1,
      freshness_at: freshRow?.freshness_at ?? null,
      total_contract_value: tcv,
      weighted_value: weightedValue(tcv, prob),
      headline_source: head.source,
      headline_note: head.note,
      // TERM_QUOTES V6: the won version, for the Term quote tab at Closed Won,
      // which shows its FROZEN figures and nothing live. The same row the
      // headline reads (wonVersionsOf), so the two cannot name different
      // versions; null at any other stage.
      won_version: (() => {
        const w = opp.status === WON_STAGE ? won.get(opp.id) ?? null : null
        if (!w) return null
        return { id: w.id, kind: w.kind ?? 'commercials', label: versionLabel(w), inputs: w.inputs ?? null, ask: w.frozen_figures?.page?.ask ?? null,
          basis: (w.kind === 'term_quote' && w.frozen_figures?.result) ? paymentBasisText(w.frozen_figures.result) : null }
      })(),
      // KEPT, and no longer what the Approved Version field reads. Other
      // callers read `issued_major` for "the highest PROMOTED major", which is
      // a true and useful fact; what changed is that the field claiming
      // approval no longer answers with it.
      issued_major: issuedMajor(verRows ?? []),
      // R-L4a: the highest version every required track has signed, or null.
      // The composer prints its stored minor (R-AV), so no ".0" is derived.
      approved_version: versionLabel(approvedVersionOf({
        versions: verRows ?? [],
        approvals: linkApprovalsToVersions(approvalsRes?.data ?? [], requestsRes?.data ?? []),
        latestRevision: revResult.data?.revision_number ?? 1,
        tracks: [...new Set((vRulesRes?.data ?? [])
          .filter((r) => (r.requirement_detail?.scope ?? '') === VERSION_SCOPE)
          .map((r) => r.requirement_detail?.track)
          .filter((t) => typeof t === 'string' && t.length))],
        payload: headlinePayload,
      })),
      working_version: workingVersionOf((latestVer?.data ?? [])[0] ?? null, headlinePayload),
      // TIDY_1 HD: the header's eighth figure, composed here through the one
      // reader so the strip prints it and decides nothing.
      pricing_label: pricingLabelOf(headlinePayload),
      account,
      key_contacts
    }
  })

  // PATCH /api/opportunities/:id — save the working payload (e.g. Commercials
  // tab edits) as a new immutable revision. This is the "working copy" save,
  // distinct from POST /api/deals/submit, which is the authoritative commit
  // step that recomputes server-side from whatever was last saved here.
  //
  // Field-level allowlist: only salesperson-controlled inputs (units, margin
  // overrides, installation choice, terms, payment structure, factoring) can
  // be written here. Cost rate fields (ssUnitCost/aqUnitCost/hemirUnitCost,
  // installation and hosting per-unit rates) are rejected outright - the
  // request is a merge onto the previous revision's payload, so anything
  // outside the allowlist (rates included) simply carries forward unchanged
  // rather than being silently dropped or zeroed.
  //
  // STOPGAP, per John (2026-08-11): this is a route-level allowlist, not a
  // real permission model - there is no role/admin distinction enforced
  // anywhere else in the app yet. The real fix is a proper Base Cost Data
  // table (admin-maintained rate catalog, matching the original prototype's
  // Base Costs tab), with Opportunities resolving/snapshotting rates from
  // it rather than holding them as freely-editable payload fields at all.
  // Out of scope for v1, tracked for later.
  const SALESPERSON_WRITABLE_KEYS = new Set([
    'ssExisting', 'ssNew', 'aqm', 'hemir',
    'installResp', 'lumpSumCost',
    // R-C2b: `priceOverrides` is a salesperson decision in exactly the way
    // `marginOverrides` is - the same act said the other way round - so it
    // belongs beside it.
    //
    // FOUND BY THE PROBE, NOT BY THE PHASE 0 THAT ASKED FOR IT. Phase 0(b)
    // was instructed to confirm every key the drawers would write sits in the
    // writable allowlist, and it checked `COMMERCIALS_OWNED_KEYS` - the
    // CLIENT's list - and reported clean. THERE ARE TWO ALLOWLISTS. This one
    // refused the write with "payload contains fields that cannot be set from
    // this endpoint", and the only reason the probe could say so is that it
    // captures the write's own answer rather than only whether the revision
    // moved (Verification 14).
    'targetMargin', 'marginOverrides', 'priceOverrides',
    // ── R-O7, 2026-09-20: THE HOSTING PRICE OVERRIDE ──────────────────────
    //
    // `hostingPriceMode` is 'margin' or 'perUnit'; `hostingUnitFees` is the
    // monthly fee for one unit of a type. They are salesperson-controlled in
    // exactly the sense this allowlist means: a per-unit fee is a price the
    // salesperson sets, the same decision `marginOverrides` above records from
    // the other direction.
    //
    // FOUND BY THE LIVE PROBE, NOT BY THE SUITE, and the shape is worth
    // keeping. The client sent both keys, the react suite proved it sent them,
    // the PATCH returned 200 and a new revision - and the route carried the
    // payload forward unchanged, because a key outside this list is silently
    // dropped rather than refused. The screen recalculated, the record did not
    // change, and NOTHING on either side reported a failure. Only reading the
    // record back out of the database could see it.
    'hostingPriceMode', 'hostingUnitFees',
    // ── R-OX1 and R-OX4, 2026-09-25: THE PAYMENT MODE AND THE OPEX OVERRIDES ─
    //
    // `paymentMode` is 'capex' or 'opex'; `opexUnitFees` is the ALL-IN monthly
    // fee for one unit of a type and `opexUnitMargins` is the same decision
    // stated as a blended margin. Salesperson-controlled in the same sense
    // every key above it is.
    //
    // THE SECOND ALLOWLIST, and it is here because the first one is not
    // enough. The C2 round checked `COMMERCIALS_OWNED_KEYS` on the client,
    // reported clean, and the route then refused the write. A key outside this
    // list is dropped SILENTLY rather than refused, which is the shape the R-O7
    // comment above records costing a live probe to find.
    'paymentMode', 'opexUnitFees', 'opexUnitMargins',
    // Round 40 Phase 1b. FOUR rate keys become writable and only four, because
    // an installation price is quoted per job while a camera costs what it
    // costs everywhere (DESIGN_PRINCIPLES.md, "Is this cost the same wherever
    // the deal happens"). The other six stay refused, and a test asserts that
    // rather than trusting this comment: "we only added four" is exactly the
    // claim Verification 19 catches.
    'inSsExisting', 'inSsNew', 'inAqm', 'inHemir',
    'warrantyPct', 'whtPct', 'gstPct', 'grossUp',
    'duration', 'structure', 'recoveryMonths', 'invoicing', 'milestones',
    'contractorMilestones',
    'factoring',
    // TERM_QUOTES P2 (John 2026-11-20): the term quote's working inputs and the
    // record's pricing method (spec v2.1, 14.1 and 14.2). Both are pricing keys,
    // so the Closed Won refusal below covers them (PRICING_OWNED_KEYS).
    'termQuote', 'pricingMethod',
    // Reference tab (B1/Milestone 6). lead/commercial/technical/legal
    // (Terminus Lead/Commercial/Technical/Legal Authority) were free text
    // until 2026-08-16, now a dropdown sourced from terminus_staff -
    // still written through this same PATCH/payload-merge path either
    // way, just constrained to a controlled option list client-side, so
    // they stay in this allowlist unchanged.
    // customerLead/commAddress are still free text, out of Milestone 6's
    // scope. techBuyer/commBuyer/legalBuyer/itBuyer were also free text
    // until Round 3 Phase 3 (2026-08-17), see the note below this
    // allowlist for where they moved to.
    // 'account' is deliberately NOT in this list - it's a real
    // records.account_id link, not a payload field, and as of 2026-08-16
    // it's read-only and inherited from the source Contact at creation
    // (matching Test Bed's own Account field), not writable through any
    // path, this one included.
    'lead', 'commercial', 'technical', 'legal',
    'customerLead', 'commAddress',
    // Round 34 Phase 4: region and country, which Test Bed has carried as
    // ordinary payload keys since Milestone 4 and Opportunity has never had.
    // Converging the Terminus Details panel needs them writable here before
    // the panel can offer them; without this the fields would render, accept
    // a value, and be refused by the allowlist on save.
    'region', 'country',
    // Round 34 Phase 5: the proposal address becomes six fields matching the
    // Account, plus the flag that says to use the account's instead.
    //
    // A DELIBERATE EXCEPTION to this round's organising principle, recorded as
    // one rather than left to read as drift. Everything else here converges on
    // Test Bed, and Test Bed's Site Address is ONE line plus a city because a
    // test bed is one deployment at one place. An Opportunity's proposal
    // address is a company's address, so it takes the Account's six-field
    // shape. The business overruled "consistent with Test Bed" on this field
    // and this is their reasoning.
    //
    // commAddress is unchanged and becomes line 1, so the one live record
    // carrying a value keeps it.
    'commAddress2', 'commCity', 'commPostcode', 'commCountry', 'commRegion',
    'commAddressSameAsAccount',
    // Round 20 Phase 5: the exit-criteria fields the new gate rules name.
    // A gate whose field cannot be written is not a gate, it is a wall, so
    // these land in the same change as the rules that require them. There
    // is no UI to tick them yet and that is stated in the phase report:
    // this makes them settable, not visible.
    // Round 26 Phase 2. Written by POST /opportunities/:id/assessment-reviewed
  // rather than by a PATCH, but named here anyway: Round 20 Phase 5 found a
  // gate whose field is not writable is a wall rather than a gate, and leaving
  // it out would make that true again the first time anyone reaches for a
  // PATCH.
  'assessmentReviewed',
  'exitQualBudget', 'exitQualTimeline', 'exitQualCommitment',
    'exitSolTechnicalSolution', 'exitSolBuyersKnown', 'exitSolKeyStakeholders', 'exitSolTermsReviewed',
    // exitPropPricingApproved REMOVED with its gate rule, Round 38. The key is
    // NOT deleted from any payload: one record holds a value and
    // record_revisions is append-only. It simply becomes orphaned data nothing
    // reads, and no new value can be written.
    'exitPropContractTerms', 'exitPropImplSchedule', 'exitPropDocumentation',
    'exitEvalClarificationsResponded', 'exitEvalRevisedPricing', 'exitEvalTechnicalClarifications',
    'exitNegScopeAgreed', 'exitNegPricingAgreed', 'exitNegLegalResolved',
    'exitNegCommercialsApproved', 'exitNegContractExecuted',
    'summary', 'oppType',
    'actualClose', 'estGoLive', 'actualGoLive',
    'notes',
    // ── THE FOLLOW-UP TASK. R3, the Opportunity round, 2026-09-19 ────────
    //
    // ONE MECHANISM, THREE RECORD TYPES, and the spelling is the mechanism.
    // `CONTACT_WRITABLE_KEYS` records the original reasoning and
    // `TEST_BED_WRITABLE_KEYS` records why the Test Bed took the same two
    // names rather than minting its own: taking the same spelling is what
    // lets ONE component serve every surface instead of three renderers of
    // one idea (Verification 20). This is the third caller of that decision,
    // not a fourth version of it.
    //
    // Both are ordinary payload fields on the ordinary write path, so they
    // are writable at every stage by construction rather than by a rule that
    // has to be kept in step with the stage list.
    //
    // AND THE CONTACT'S NURTURE GATE DOES NOT TRAVEL WITH THEM. A
    // `stage_gate_rules` row requires `followUpDate` for the contact
    // transition to Nurture. That is a CONTACT business rule about parking a
    // lead, not a property of these keys, and nothing here creates an
    // equivalent for the Opportunity. `scripts/tests/config-invariants.test.mjs`
    // asserts that no such rule exists rather than leaving it to be noticed.
    'followUpDate', 'followUpDescription',
    // name (Round 3 Phase 3, 2026-08-17): the header's Opportunity Name
    // was static text with no save path at all until now, same field
    // Contact detail's own click-to-edit header already treats as a
    // plain payload key.
    'name',
    // bidCurrency/proposalCurrency/fxContingency (Round 3 Phase 6,
    // 2026-08-17): the Structural Terms Currency card, confirmed scope
    // data entry only - never read by loadDealInputsFromOpportunity
    // below or calculateDeal, not wired into any calculation yet.
    'bidCurrency', 'proposalCurrency', 'fxContingency',
    // techBuyer/commBuyer/legalBuyer/itBuyer removed from this allowlist
    // (Round 3 Phase 3) - no longer free text. Confirmed safe to drop
    // outright rather than migrate: a live query found zero Opportunities
    // (of 3 total) with any of these 4 fields set, so there was no real
    // free-text data to carry forward. They became four fixed
    // record_contacts links, and Round 35 Phase 5 retired those in turn:
    // the write path is now POST /opportunities/:id/key-contacts, which
    // takes a catalog role_id or a typed role_other rather than one of four
    // hardcoded strings.
  ])

  app.patch('/opportunities/:id', async (request, reply) => {
    const { payload } = request.body ?? {}

    if (!payload || typeof payload !== 'object') {
      return reply.code(400).send({ error: 'payload is required' })
    }

    // ── THE WRITE BOUNDARY FOR NUMERIC KEYS. Round 38. ──────────────────
    //
    // A number or null, and nothing else. Not a numeric string, which is what
    // opportunity-reference.js sent for duration until this change, and not an
    // empty string.
    //
    // Measured across all 17,618 record_revisions on 2026-08-28: 159 of these
    // keys hold a numeric string against 241 holding a number, 49 of them
    // duration written by the Reference tab. NO BACKFILL WAS RUN - record_
    // revisions is append-only and its value as an audit trail is that nothing
    // rewrites it, so the variance already stored is absorbed at the READ
    // boundary by toNumberOrNull(). This guard is what stops it growing.
    //
    // Refused rather than coerced here. Coercing at the boundary would make the
    // server quietly accept a shape it is documenting as wrong, and the caller
    // would never learn.
    const badNumeric = WRITABLE_NUMERIC_KEYS
      .filter(k => k in payload && !isStorableNumeric(payload[k]))
    if (badNumeric.length) {
      return reply.code(400).send({
        error: 'numeric fields must be a number or null, never a string',
        fields: badNumeric.map(k => ({ key: k, received: typeof payload[k] === 'string' ? `string ${JSON.stringify(payload[k])}` : typeof payload[k] }))
      })
    }

    const disallowedKeys = Object.keys(payload).filter(k => !SALESPERSON_WRITABLE_KEYS.has(k))
    if (disallowedKeys.length) {
      return reply.code(400).send({
        error: 'payload contains fields that cannot be set from this endpoint',
        disallowed: disallowedKeys
      })
    }
    // TERM_QUOTES P2: the method is one of two, never cleared (an absent method
    // reads as Commercials, so clearing it would be a silent switch); the quote
    // is an object or null (no quote yet). An incomplete quote IS storable: the
    // working inputs are a draft, and the headline reads it as unpriced with the
    // engine's reason (spec 14.4).
    if ('pricingMethod' in payload && !PRICING_METHODS.includes(payload.pricingMethod)) {
      return reply.code(400).send({ error: `pricingMethod must be one of ${PRICING_METHODS.join(', ')}` })
    }
    if ('termQuote' in payload && payload.termQuote !== null
      && (typeof payload.termQuote !== 'object' || Array.isArray(payload.termQuote))) {
      return reply.code(400).send({ error: 'termQuote must be an object, or null when there is no quote' })
    }
    // TIDY_1 CT1: the term is Contract Duration, so a quote that carries a term
    // of its own is refused rather than stored and silently ignored.
    if ('termQuote' in payload) {
      const shape = termQuoteShapeRefusal(payload.termQuote)
      if (shape) return reply.code(400).send({ error: shape })
    }
    // Real bug found and fixed (2026-08-15), same shape and same scan as
    // PATCH /test-beds/:id: these fields had a writable key but zero
    // value validation. Client-side now uses <input type="date">/
    // type="number">, but per this session's own rule against trusting
    // client-only validation, the same rejection is enforced here too.
    for (const key of ['actualClose', 'estGoLive', 'actualGoLive']) {
      if (key in payload && !isValidIsoDate(payload[key])) {
        return reply.code(400).send({ error: `${key} must be a valid date (YYYY-MM-DD)` })
      }
    }
    // Past-date restriction (Round 3 Phase 3, 2026-08-17): estGoLive only -
    // actualClose/actualGoLive deliberately excluded, they record things
    // that already happened and must allow the past. Est. Close Date gets
    // the identical restriction below, in close-date-move, since it's a
    // real column, not a payload key, and moves through its own endpoint.
    if ('estGoLive' in payload && !isNotPastIsoDate(payload.estGoLive)) {
      return reply.code(400).send({ error: 'estGoLive cannot be in the past' })
    }
    if ('duration' in payload && !isValidNonNegativeInteger(payload.duration)) {
      return reply.code(400).send({ error: 'duration must be a non-negative whole number' })
    }

    // Round 3 Phase 4 (2026-08-17), corrected twice the same day: every
    // numeric entry field on the Commercials tab was originally forced
    // through isValidNonNegativeInteger, whole-numbers-only. That was
    // right for genuine counts (units, months) but wrong for margins/
    // rates - a real percentage like 12.5% has no business being
    // rejected, and it broke the factoring rate's own 1.5% default
    // outright (first correction). lumpSumCost and the milestone/
    // contractorMilestones usd amounts were left integer-only in that
    // first correction, flagged rather than assumed - real dollar
    // figures need cents too, same as the margin/rate fields need
    // fractional percent, so they're on COMMERCIAL_PERCENT_KEYS/the
    // percent branch below now (second correction, confirmed explicitly
    // requested, not a scope guess). recoveryMonths/factoring.termMonths/
    // milestones[].month are the only real counts left.
    const COMMERCIAL_INTEGER_KEYS = ['ssExisting', 'ssNew', 'aqm', 'hemir', 'recoveryMonths']
    for (const key of COMMERCIAL_INTEGER_KEYS) {
      if (key in payload && !isValidNonNegativeInteger(payload[key])) {
        return reply.code(400).send({ error: `${key} must be a non-negative whole number` })
      }
    }
    const COMMERCIAL_PERCENT_KEYS = ['targetMargin', 'warrantyPct', 'whtPct', 'gstPct', 'lumpSumCost']
    for (const key of COMMERCIAL_PERCENT_KEYS) {
      if (key in payload && !isValidNonNegativePercent(payload[key])) {
        return reply.code(400).send({ error: `${key} must be a non-negative number with at most 2 decimal places` })
      }
    }
    // marginOverrides (Unit Cost/Warranty, Hosting, and Installation
    // "Margin %" columns, all 12 line keys - `inLump` joined them at walk 11
    // D3, and this sentence is the kind of hardcoded count Architecture 9's
    // fourth variant is about: nothing could have failed on it) - every entry
    // is a percentage,
    // none are counts, so unlike the two lists above this object has no
    // integer members to split out.
    // A quoted installation rate is money, so it takes the same shape as the
    // other numeric payload values: a number or null, never a string, never
    // negative. Null is the absence that means "use the catalog".
    for (const key of ['inSsExisting', 'inSsNew', 'inAqm', 'inHemir']) {
      if (!(key in payload)) continue
      const v = payload[key]
      if (v === null) continue
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
        return reply.code(400).send({
          error: `${key} must be a non-negative number or null. Null means the Base Cost Data rate applies.`,
        })
      }
    }

    if (payload.marginOverrides && typeof payload.marginOverrides === 'object') {
      for (const [key, value] of Object.entries(payload.marginOverrides)) {
        if (!isValidNonNegativePercent(value)) {
          return reply.code(400).send({ error: `marginOverrides.${key} must be a non-negative number with at most 2 decimal places` })
        }
      }
    }
    // ── R-C2b: priceOverrides, and the KEY SET IS VALIDATED TOO ───────────
    //
    // Unlike marginOverrides, which accepts any key because every line may
    // carry a margin, this one refuses a key outside PRICE_OVERRIDE_KEYS.
    // `hwWarranty` is the reason: the warranty provision reaches the customer
    // at exactly what it cost, and a price override on it would be a margin
    // by another name.
    //
    // THE CALCULATOR ALSO REFUSES IT, in `priceOverrideFor`, and the
    // duplication is deliberate - the same two-layer shape the catalog
    // boundary uses. The route decides what reaches the record; the
    // calculator decides what can price a deal. Either alone is a single
    // point of failure, and this one is a pricing rule the business ruled.
    if (payload.priceOverrides && typeof payload.priceOverrides === 'object') {
      for (const [key, value] of Object.entries(payload.priceOverrides)) {
        if (!PRICE_OVERRIDE_KEYS.includes(key)) {
          return reply.code(400).send({ error: `priceOverrides.${key} is not an overridable line` })
        }
        if (!isValidNonNegativePercent(value)) {
          return reply.code(400).send({ error: `priceOverrides.${key} must be a non-negative number with at most 2 decimal places` })
        }
      }
    }
    // ── R-OX1 and R-OX4: THE MODE AND THE OPEX OVERRIDES ─────────────────
    //
    // The mode is an enumerated value and is refused outright when it is not
    // one of the two. A free-text mode would price as CAPEX by falling through
    // the comparison, which is the silent shape this estate keeps finding.
    if ('paymentMode' in payload && payload.paymentMode !== null
      && !['capex', 'opex'].includes(payload.paymentMode)) {
      return reply.code(400).send({ error: 'paymentMode must be capex or opex' })
    }
    // THE KEY SET IS VALIDATED, the same two-layer shape priceOverrides uses:
    // the route decides what reaches the record, the derivation decides what
    // can price a deal, and a key outside the three rows is neither.
    for (const mapKey of ['opexUnitFees', 'opexUnitMargins']) {
      const map = payload[mapKey]
      if (!map || typeof map !== 'object') continue
      for (const [key, value] of Object.entries(map)) {
        if (!OPEX_FEE_KEYS.includes(key)) {
          return reply.code(400).send({ error: `${mapKey}.${key} is not an OPEX row` })
        }
        if (!isValidNonNegativePercent(value)) {
          return reply.code(400).send({
            error: `${mapKey}.${key} must be a non-negative number with at most 2 decimal places`,
          })
        }
      }
    }
    // ── R-TL2, SERVER SIDE: ONE ROW MAY NOT STORE BOTH ────────────────────
    //
    // John's ruling 2026-09-30. The client clears the loser on entry; this is
    // what stops the pair ever being written, by any caller, and what cleans the
    // one record that already carries it.
    //
    // THE MARGIN IS DROPPED, NOT THE FEE, and not refused. The fee already wins
    // pricing under R-O7, so the margin beside it is INERT: dropping it changes
    // no figure, and refusing the save would reject a payload that prices
    // exactly as the record already does. The margin is the value that says
    // something untrue, so the margin is the one that goes.
    //
    // DROPPED RATHER THAN 400, deliberately. A refusal here would make an
    // existing record unsaveable until somebody cleared a cell they cannot see
    // the significance of - `TT-SGP-MANUFI-004` is exactly that record.
    if (payload.opexUnitFees && typeof payload.opexUnitFees === 'object'
      && payload.opexUnitMargins && typeof payload.opexUnitMargins === 'object') {
      const live = (v) => v !== null && v !== undefined && v !== ''
      const dropped = []
      for (const key of Object.keys(payload.opexUnitMargins)) {
        if (live(payload.opexUnitFees[key]) && live(payload.opexUnitMargins[key])) dropped.push(key)
      }
      if (dropped.length) {
        payload.opexUnitMargins = { ...payload.opexUnitMargins }
        for (const key of dropped) delete payload.opexUnitMargins[key]
        request.log.info({ record: request.params.id, dropped },
          'R-TL2: dropped an inert OPEX margin from a row that also stores a fee')
      }
    }

    // milestones/contractorMilestones: month is a real count (integer),
    // ── R-N1: A MILESTONE IS A MONTH AND A PERCENTAGE ─────────────────────
    //
    // Ruled by John 2026-09-21. The dollar figure is DERIVED from the
    // percentage at every reader, so it is no longer sent and is no longer
    // validated: a rule requiring a key nothing writes would refuse every
    // save.
    //
    // `usd` IS STILL REFUSED IF IT ARRIVES, rather than ignored. A caller
    // sending one is either an old client or a mistake, and accepting it
    // silently would put the stale second number back into the payload for a
    // future reader to find - which is exactly how this defect existed.
    // Refusing names the reason, so the caller is not left guessing.
    for (const listKey of ['milestones', 'contractorMilestones']) {
      if (!Array.isArray(payload[listKey])) continue
      for (const m of payload[listKey]) {
        if (!isValidNonNegativeInteger(m?.month)) {
          return reply.code(400).send({ error: `${listKey} month must be a non-negative whole number` })
        }
        if (m && 'usd' in m) {
          return reply.code(400).send({
            error: `${listKey} carries usd, which is derived from pct and is no longer stored`,
          })
        }
        if (!isValidNonNegativePercent(m?.pct)) {
          return reply.code(400).send({ error: `${listKey} pct must be a non-negative number with at most 2 decimal places` })
        }
      }
    }
    // factoring: ratePct is the one percentage in this object ("Rate %
    // (monthly)"), termMonths is a genuine month count.
    if (payload.factoring && typeof payload.factoring === 'object') {
      if ('ratePct' in payload.factoring && !isValidNonNegativePercent(payload.factoring.ratePct)) {
        return reply.code(400).send({ error: 'factoring.ratePct must be a non-negative number with at most 2 decimal places' })
      }
      if ('termMonths' in payload.factoring && !isValidNonNegativeInteger(payload.factoring.termMonths)) {
        return reply.code(400).send({ error: 'factoring.termMonths must be a non-negative whole number' })
      }
    }
    // Currency (Round 3 Phase 6, 2026-08-17): bidCurrency/proposalCurrency
    // are a real picklist (Terminus Ops.dc.html:5406, currencyOptions),
    // not free text - validated the same way VALID_SOURCES/
    // VALID_SITE_OWNERSHIP are elsewhere in this codebase. fxContingency
    // is a percentage, same isValidNonNegativePercent as every other
    // rate/percentage field.
    const VALID_CURRENCIES = ['USD', 'GBP', 'EUR', 'AED', 'SAR', 'SGD', 'AUD', 'CAD', 'JPY', 'INR']
    for (const key of ['bidCurrency', 'proposalCurrency']) {
      // null is the absence Round 41 item 3 introduced: the load fallback that
      // filled the control with USD is gone, so an unchosen select now sends
      // null rather than a currency nobody picked. Absent and null are the same
      // fact and both are valid; '' is neither and stays refused.
      if (payload[key] === null) continue
      if (key in payload && !VALID_CURRENCIES.includes(payload[key])) {
        return reply.code(400).send({ error: `${key} must be one of: ${VALID_CURRENCIES.join(', ')}` })
      }
    }
    if ('fxContingency' in payload && !isValidNonNegativePercent(payload.fxContingency)) {
      return reply.code(400).send({ error: 'fxContingency must be a non-negative number with at most 2 decimal places' })
    }

    const db = dbFor(request.jwt)

    // TIDY_1 CR1 (John 2026-11-26): only a country from the list can be
    // saved, on either Country key. Asked only when the write carries one, so
    // a stored custom value is never refused by an unrelated save, and a blank
    // clears the field. Through the one reader GET /country-regions serves.
    if ('country' in payload || 'commCountry' in payload) {
      let countries
      try { countries = await readCountryRegions(db) }
      catch (err) { return reply.code(500).send({ error: err.message }) }
      const refused = unlistedCountryRefusal(countries, payload)
      if (refused) return reply.code(400).send({ error: refused })
      // CR1a: and it is stored as the table spells it, whatever the case or
      // accents it was sent in (John 2026-11-26).
      Object.assign(payload, withListedSpelling(countries, payload))
    }

    const { data: record, error: recordErr } = await db
      .from('records')
      .select('id, status')
      .eq('id', request.params.id)
      .eq('record_type', 'opportunity')
      .maybeSingle()

    if (recordErr || !record) {
      return reply.code(404).send({ error: 'not found' })
    }

    // ── FROZEN_FIGURES R-FF4 (John, 2026-11-17): A WON DEAL'S PRICING IS FIXED ─
    //
    // Its figures are the won version's, so a pricing edit is refused with the
    // ruled sentence. The client refuses first with the same rule
    // (closedWonPricingRefusal, src/lib/pricing-keys.js); this is the
    // authority. Only a CHANGE is refused, so a save that resends a saved price
    // beside a non-pricing edit still lands, and non-pricing fields stay
    // editable. 409: the record's state forbids it, not the request's shape.
    // Its read feeds a validation only, and its error is refused.
    if (Object.keys(payload).some((k) => PRICING_OWNED_KEYS.includes(k))) {
      const { data: wonRev, error: wonErr } = await db.from('record_revisions').select('payload')
        .eq('record_id', record.id).order('revision_number', { ascending: false }).limit(1).maybeSingle()
      if (wonErr) {
        request.log.error({ err: wonErr }, 'failed to load current revision for the Closed Won check')
        return reply.code(500).send({ error: wonErr.message })
      }
      const wonRefusal = closedWonPricingRefusal(record.status, wonRev?.payload ?? {}, payload)
      if (wonRefusal) return reply.code(409).send({ error: wonRefusal })
    }

    // ── Round 34 Phase 2: the two date orderings ──────────────────────────
    //
    // A deal cannot go live before it closes. The business set both directions
    // of that one constraint: Actual Go Live cannot precede Actual Close, and
    // Est Go Live cannot precede Est Close. ACTUAL-VERSUS-ESTIMATE PAIRS ARE
    // DELIBERATELY UNCONSTRAINED, because beating a forecast is not an error.
    //
    // The shape is Round 15 Phase 1's on Test Bed, which this mirrors rather
    // than reinvents: guarded on the SUBMITTED keys so a save touching no date
    // is never checked, read from the MERGED values because the violation is
    // reachable from either end, and a record already violating stays saveable
    // for anything else while any edit touching a date must leave the pair
    // valid.
    //
    // THIS READ IS NOT THE ONE ROUND 17A REMOVED, and the difference is what
    // makes it safe. That read built the payload that got WRITTEN, so a failed
    // fetch looked like "no existing payload" and a save wiped every field down
    // to the submitted keys. This one feeds a VALIDATION and nothing else: it
    // is never merged into the write, and its error is checked and refused, so
    // "could not find out" can never be mistaken for "nothing there".
    //
    // It costs one round trip, and only on a save that touches a date.
    const DATE_ORDER_KEYS = ['actualClose', 'actualGoLive', 'estGoLive']
    if (DATE_ORDER_KEYS.some(k => k in payload)) {
      const [revRowResult, detailsResult] = await Promise.all([
        db.from('record_revisions').select('payload')
          .eq('record_id', record.id).order('revision_number', { ascending: false })
          .limit(1).maybeSingle(),
        db.from('opportunity_details').select('forecast_close_date')
          .eq('record_id', record.id).maybeSingle(),
      ])
      if (revRowResult.error) {
        request.log.error({ err: revRowResult.error }, 'failed to load current revision for date ordering')
        return reply.code(500).send({ error: revRowResult.error.message })
      }
      if (detailsResult.error) {
        request.log.error({ err: detailsResult.error }, 'failed to load forecast close date for date ordering')
        return reply.code(500).send({ error: detailsResult.error.message })
      }
      const merged = { ...(revRowResult.data?.payload ?? {}), ...payload }
      // Est. Close Date is not a payload key: it is opportunity_details
      // .forecast_close_date, written through close-date-move. So this rule
      // spans two endpoints, and the other half lives in that handler.
      const estClose = detailsResult.data?.forecast_close_date ?? null

      // THE MESSAGES NAME THE LABELS a user sees, not the payload keys, which
      // is the one thing Round 15's own comment says it fixed here and left
      // unfixed in seven other messages across this file.
      if (merged.actualClose && merged.actualGoLive && merged.actualGoLive < merged.actualClose) {
        return reply.code(400).send({ error: 'Actual Go Live cannot be before Actual Close Date' })
      }
      if (estClose && merged.estGoLive && merged.estGoLive < estClose) {
        return reply.code(400).send({ error: 'Est. Go Live cannot be before Est. Close Date' })
      }
    }

    // ── R-CF2 (COMMERCIALS_FACTORING): THE FACTORING TERM ENDS INSIDE THE CONTRACT ─
    //
    // Read from the MERGED values, as the date checks above are, because the
    // violation is reachable from either end (a longer term or a shorter
    // contract). The shared rule refuses only a save that CHANGES one of the
    // three inputs, so a record already over the limit stays saveable for
    // anything else. Its read feeds a validation only, and its error is refused.
    if ('duration' in payload || 'factoring' in payload) {
      const { data: prevRev, error: prevErr } = await db.from('record_revisions').select('payload')
        .eq('record_id', record.id).order('revision_number', { ascending: false }).limit(1).maybeSingle()
      if (prevErr) {
        request.log.error({ err: prevErr }, 'failed to load current revision for the factoring term check')
        return reply.code(500).send({ error: prevErr.message })
      }
      const before = prevRev?.payload ?? {}
      const refusal = validateFactoringTermAgainstDuration(before, { ...before, ...payload })
      if (refusal) return reply.code(400).send({ error: refusal })
    }

    // Round 17A Phase 1: the read that stood here existed only to build the
    // merge, which now happens inside the write. The response still needs the
    // resulting revision number and merged payload, and the function returns
    // both, so this route's contract is unchanged.
    //
    // WHAT THAT READ WAS PROTECTING, kept because deleting the code must not
    // delete the lesson: a Milestone 5 fix added an explicit error check here
    // because an unchecked one made a failed fetch look like "no existing
    // payload", so a save would silently wipe every other field down to this
    // PATCH's own keys. That failure mode is now structurally unreachable
    // rather than guarded: there is no client-side read left to fail.
    // ── THE RECORD-LEVEL FRESHNESS GUARD. Round 38, condition 6a. ────────
    //
    // expected_revision is the revision the screen was showing when it loaded.
    // When present, the write is CONDITIONAL on the record still being at that
    // revision, checked inside append_record_revision's advisory lock.
    //
    // Three per-FIELD checks existed before this, all in the browser and all
    // read-then-write: Contract Duration here, Customer Lead on the Reference
    // tab, Initial Lead on Test Bed. Each covered one key and left every other
    // key merging last-writer-wins with nothing checked, which
    // append_record_revision's own comment deferred as a separate concern.
    //
    // OPTIONAL. A caller that does not send it keeps today's behaviour exactly,
    // so this route change breaks no existing screen.
    const expected = readExpectedRevision(request.body)
    if (expected.error) return reply.code(400).send({ error: expected.error })

    // ── A CONDITIONAL FIELD'S INITIAL VALUE, ON THE TRANSITION ────────────
    //
    // Round 41 item 3. recoveryMonths applies only to two-phase and structure is
    // not known at creation, so a field that exists only on two-phase deals can
    // never get an initial value there. Without this the deal reaches two-phase
    // with a blank recovery period, which is finding 1 surviving the round that
    // exists to close it.
    //
    // A SANCTIONED CALL SITE, named in system-defaults.js and asserted by the
    // pin test. It is a save path, which is exactly what the one-caller property
    // forbade, and the property is amended rather than quietly widened: an
    // initial value is written when a field COMES INTO EXISTENCE, which for a
    // conditional field is when its governing input selects it.
    //
    // Only on a CHANGE of the governing input, and only when the field is
    // absent, so a save that leaves it alone writes nothing and a cleared field
    // stays cleared.
    //
    // TWO GOVERNING INPUTS, NOT ONE. The recovery period's is `structure`; the
    // factoring term's is `factoring.enabled`. The first version of this block
    // gated on `structure` alone, which meant the factoring term was written by
    // a structure change and never by switching factoring on.
    let payloadToWrite = payload
    if ('structure' in payload || 'factoring' in payload) {
      const { data: currentRev, error: currentRevErr } = await db
        .from('record_revisions').select('payload')
        .eq('record_id', record.id).order('revision_number', { ascending: false })
        .limit(1).maybeSingle()
      // A failed read must not become `before = {}`, which seeds a default
      // over every conditional field the stored payload already holds
      // (STEADY_2 item 1, class A). Nothing has been written yet.
      if (currentRevErr) {
        request.log.error({ err: currentRevErr }, 'failed to read the current revision before the save')
        return reply.code(500).send({ error: currentRevErr.message })
      }
      const before = currentRev?.payload ?? {}
      const seeded = defaultsForConditionalFields(before, { ...before, ...payload }, await readSystemDefaults(db))
      if (Object.keys(seeded).length) payloadToWrite = { ...payload, ...seeded }
    }

    const { data: newRevision, error: revErr } = await appendRecordRevision(
      db, record.id, payloadToWrite, request.user.id, [],
      // Read and validated by the one shared parser, which is also what makes
      // "did the client send one" answerable in the same shape everywhere.
      expected.precondition)

    if (revErr) {
      // A stale write is a conflict the user resolves by reloading, not a
      // server fault, so it must not go through sendWriteError's 500 path.
      // PT409 is the SQLSTATE append_record_revision raises for exactly this.
      if (revErr.code === 'PT409') {
        return reply.code(409).send({ error: revErr.message, stale: true })
      }
      request.log.error({ err: revErr }, 'failed to save opportunity payload')
      return sendWriteError(reply, revErr)
    }

    // `record_revision_number` is the key the client's adoption hook reads, and
    // ONLY a response that advanced the record may set it. `revision_number` is
    // kept beside it for the callers that already read it, but it is no longer
    // what the hook trusts: a deal_sheet_versions row carries that name too and
    // means something else by it. T4, 2026-09-02.
    return reply.send({
      record_id: record.id,
      revision_number: newRevision.revision_number,
      record_revision_number: newRevision.revision_number,
      payload: newRevision.payload,
    })
  })

  // POST /api/opportunities/:id/link-account removed entirely
  // (2026-08-16) - Account became read-only and inherited, matching
  // Test Bed's own Account field (no Link-to-Account UI there either).
  // This was its only caller (opportunity-reference.js's
  // performLinkRefAccount, also removed); confirmed via grep before
  // removing that nothing else in the app calls this endpoint. account_id
  // is still set once, at creation, from the source Contact's own linked
  // Account - that path (POST /contacts/:id/create-opportunity) is
  // unrelated and untouched.

  // POST /api/opportunities/:id/close-date-move
  // Est. Close Date is a real, indexed column on opportunity_details (used by
  // pipeline forecast reporting), not a payload key - so moving it needs its
  // own endpoint rather than the generic PATCH above, which only ever touches
  // record_revisions.payload. A reason is mandatory: this is the one Reference
  // field the extraction spec calls out as needing its own dedicated form
  // (date + reason), not the generic click-to-edit flow.
  app.post('/opportunities/:id/close-date-move', async (request, reply) => {
    const { date, reason } = request.body ?? {}

    if (!date || typeof date !== 'string' || !date.trim()) {
      return reply.code(400).send({ error: 'date is required' })
    }
    // Format + past-date validation, added Round 3 Phase 3 (2026-08-17) -
    // this endpoint previously had neither, confirmed by direct read
    // before this fix (unlike actualClose/estGoLive/actualGoLive on the
    // generic PATCH above, which already had isValidIsoDate). A past
    // "estimate" is nonsensical, same reasoning as estGoLive; unlike
    // Actual Close Date this always represents a forward-looking forecast,
    // never something already past, so this restriction applies
    // unconditionally, not just on a genuine change.
    if (!isValidIsoDate(date)) {
      return reply.code(400).send({ error: 'date must be a valid date (YYYY-MM-DD)' })
    }
    if (!isNotPastIsoDate(date)) {
      return reply.code(400).send({ error: 'date cannot be in the past' })
    }
    // THE REASON CHECK MOVED BELOW THE READ. Round 41 W2.
    //
    // It stood here, before anything had been read, and refused every request
    // with no reason. That is correct for a MOVE and wrong for the first
    // recording of a date, which is what a new opportunity always has: the walk
    // set an estimated close date on a fresh deal, was asked why it was being
    // moved, and typed "First Recording" - the sentence a person writes when a
    // form demands an answer to a question that has none.
    //
    // It cannot be decided here because deciding it needs the stored value, so
    // it is decided after the read, through closeDateNeedsReason.
    const db = createUserClient(request.jwt)

    const [oppDetailsResult, revRowResult] = await Promise.all([
      db.from('opportunity_details').select('forecast_close_date').eq('record_id', request.params.id).maybeSingle(),
      db.from('record_revisions')
        .select('revision_number, payload')
        .eq('record_id', request.params.id)
        .order('revision_number', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ])

    // A failed read is a 500 and only a missing row is a 404 (STEADY_2 item 1,
    // one of the five 404-on-error sites). The details read is checked too: a
    // failure there read as "no stored date", so every move looked like a
    // first recording and asked for no reason.
    if (revRowResult.error) {
      request.log.error({ err: revRowResult.error }, 'failed to read the opportunity for the close date move')
      return reply.code(500).send({ error: revRowResult.error.message })
    }
    if (oppDetailsResult.error) {
      request.log.error({ err: oppDetailsResult.error }, 'failed to read the stored close date')
      return reply.code(500).send({ error: oppDetailsResult.error.message })
    }
    if (!revRowResult.data) {
      return reply.code(404).send({ error: 'not found' })
    }

    // Round 34 Phase 2: the other end of "Est Go Live cannot precede Est
    // Close". Moving the close date LATER than a stored go-live date is the
    // same violation approached from the other side, and this endpoint is the
    // only way that field moves.
    //
    // THE SAME MESSAGE either way, because it is one constraint. Test Bed
    // states its equivalent once for both directions and a user who reads two
    // different sentences for one rule has to work out that they are the same
    // rule.
    //
    // No extra read: this handler already loads both the forecast date and the
    // latest revision, for the move note and the counter.
    const existingGoLive = (revRowResult.data?.payload ?? {}).estGoLive
    if (existingGoLive && existingGoLive < date) {
      return reply.code(400).send({ error: 'Est. Go Live cannot be before Est. Close Date' })
    }

    const stored = oppDetailsResult.data?.forecast_close_date ?? null
    const kind = closeDateChangeKind(stored, date)
    if (kind === 'unchanged') {
      return reply.code(400).send({ error: 'date is unchanged' })
    }
    // ── A REASON EXPLAINS A CHANGE, SO ONLY A CHANGE REQUIRES ONE ─────────
    //
    // Round 41 W2. closeDateNeedsReason is the one definition, in
    // src/lib/opportunity-dates.js, and the screen imports the SAME FILE from
    // /lib rather than deciding for itself. Verification 20: if the two
    // disagreed a person would be asked for something the server does not want,
    // or refused for something the screen never asked.
    if (closeDateNeedsReason(stored, date) && (!reason || typeof reason !== 'string' || !reason.trim())) {
      return reply.code(400).send({ error: 'reason is required' })
    }

    const oldDate = stored ?? 'not set'
    const payload = revRowResult.data.payload ?? {}
    // THE COUNTER COUNTS MOVES. A first recording is not one, so it does not
    // increment, which is the whole of the business's ruling stated in the
    // data rather than only in the dialogue: the first value is an initial
    // value, not a move.
    const closeMoves = kind === 'move' ? (payload.closeMoves ?? 0) + 1 : (payload.closeMoves ?? 0)
    const given = String(reason ?? '').trim()
    const note = {
      text: kind === 'move'
        ? `Est. Close Date moved from ${oldDate} to ${date.trim()}. ${given}`
        : `Est. Close Date set to ${date.trim()}.${given ? ` ${given}` : ''}`,
      at: new Date().toISOString(),
      by: request.user.email,
    }
    // Round 17A Phase 1: the read above STAYS, because closeMoves increments
    // and notes prepends, and both need the current values. Only those two
    // keys are sent; everything else is merged server-side from the current
    // payload rather than from this read.
    const { data: newRevision, error: revErr } = await appendRecordRevision(
      db, request.params.id, { closeMoves, notes: [note, ...(payload.notes ?? [])] }, request.user.id, [],
      // Additive: a counter increment and a note prepend, two keys wide.
      SINGLE_KEY_RMW)

    if (revErr) {
      // record_revisions_select is team-wide, so the existence check
      // above no longer 404s a non-owner. This insert's own RLS check is
      // what stops them, and sendWriteError turns that into the readable
      // refusal. See src/lib/write-errors.js.
      request.log.error({ err: revErr }, 'failed to save close-date-move revision')
      return sendWriteError(reply, revErr)
    }

    // opportunity_details_update is owner-only, and an UPDATE is not
    // refused loudly: RLS filters the row out, so this succeeds and
    // affects zero rows. The insert above already fails first for a
    // non-owner today, but checking this write's own result does not
    // depend on that ordering holding.
    const { data: updatedDetails, error: updateErr } = await db
      .from('opportunity_details')
      .update({ forecast_close_date: date.trim() })
      .eq('record_id', request.params.id)
      .select('record_id')

    if (updateErr) {
      request.log.error({ err: updateErr }, 'failed to update forecast_close_date')
      return sendWriteError(reply, updateErr)
    }
    if (!updatedDetails?.length) {
      return sendRefusal(reply)
    }

    const { error: auditLogErr } = await db.from('audit_log').insert({
      record_id: request.params.id,
      record_type: 'opportunity',
      // The action names what happened. `close_date_moved from "not set"` is
      // the audit row the walk produced, and it is a contradiction in the
      // record: nothing moved, a date was recorded for the first time.
      action: kind === 'move' ? 'close_date_moved' : 'close_date_set',
      actor_id: request.user.id,
      detail: kind === 'move'
        ? { from: oldDate, to: date.trim(), reason: given }
        : { to: date.trim() },
    })
    if (auditLogErr) request.log.error({ err: auditLogErr }, 'the write landed, but its audit row was not written')

    // Round 17A Phase 1: the number and the merged payload now come back from
    // the write itself rather than from figures computed before it, which is
    // the only way the response can describe what was actually stored.
    return reply.send({
      record_id: request.params.id,
      revision_number: newRevision.revision_number,
      record_revision_number: newRevision.revision_number,
      payload: newRevision.payload,
      forecast_close_date: date.trim(),
    })
  })

  // PUT /api/opportunities/:id/probability-override (Round 20 Phase 4)
  //
  // Sets or clears the per-record probability override. Author and
  // timestamp are written SERVER-SIDE from the authenticated session and
  // are never accepted from the client, which is the rule Round 11 settled
  // for score attribution and the same reason applies: an attribution the
  // caller supplies is a claim, not a record.
  //
  // A reason is required to SET and required to CLEAR. Removing a
  // judgement is itself a judgement, and a cleared override silently
  // hands the record back to the stage default, which is exactly the kind
  // of change that is invisible afterwards without a line saying why.
  app.put('/opportunities/:id/probability-override', async (request, reply) => {
    const { probability_pct, reason } = request.body ?? {}

    if (!reason?.trim()) {
      return reply.code(400).send({ error: 'reason is required' })
    }

    const clearing = probability_pct === null
    if (!clearing) {
      if (!Number.isInteger(probability_pct) || probability_pct < 0 || probability_pct > 100) {
        return reply.code(400).send({ error: 'probability_pct must be an integer from 0 to 100, or null to clear' })
      }
    }

    const db = createUserClient(request.jwt)

    const { data: details, error: readErr } = await db
      .from('opportunity_details')
      .select('probability_pct, probability_override_pct')
      .eq('record_id', request.params.id)
      .maybeSingle()

    if (readErr) {
      request.log.error({ err: readErr }, 'failed to read opportunity_details for probability override')
      return reply.code(500).send({ error: readErr.message })
    }
    if (!details) {
      return reply.code(404).send({ error: 'not found' })
    }

    // Clearing hands the record back to whatever its current stage says,
    // computed here rather than left stale. Without this the record would
    // keep displaying the overridden number until its next transition,
    // which is the same class of fault as the override being erased by one.
    let restoredDefault = null
    if (clearing) {
      const { data: record, error: recordErr } = await db
        .from('records').select('status, variant').eq('id', request.params.id).maybeSingle()
      if (recordErr) {
        request.log.error({ err: recordErr }, 'failed to read the record to restore its stage default')
        return reply.code(500).send({ error: recordErr.message })
      }
      if (record) {
        let q = db.from('stage_probability_defaults')
          .select('default_probability_pct')
          .eq('record_type', 'opportunity')
          .eq('stage', record.status)
        q = record.variant ? q.eq('variant', record.variant) : q.is('variant', null)
        const { data: def, error: defErr } = await q.maybeSingle()
        if (defErr) {
          request.log.error({ err: defErr }, 'failed to read the stage probability default')
          return reply.code(500).send({ error: defErr.message })
        }
        restoredDefault = def?.default_probability_pct ?? null
      }
    }

    const patch = clearing
      ? {
          probability_override_pct: null,
          probability_override_reason: null,
          probability_override_by: null,
          probability_override_at: null,
          ...(restoredDefault !== null ? { probability_pct: restoredDefault } : {}),
        }
      : {
          probability_override_pct: probability_pct,
          probability_override_reason: reason.trim(),
          probability_override_by: request.user.id,
          probability_override_at: new Date().toISOString(),
          probability_pct,
        }

    const { data: updated, error: updateErr } = await db
      .from('opportunity_details')
      .update(patch)
      .eq('record_id', request.params.id)
      .select('record_id')

    if (updateErr) {
      request.log.error({ err: updateErr }, 'failed to write probability override')
      return sendWriteError(reply, updateErr)
    }
    if (!updated?.length) {
      return sendRefusal(reply)
    }

    const { error: auditLogErr } = await db.from('audit_log').insert({
      record_id: request.params.id,
      record_type: 'opportunity',
      action: clearing ? 'probability_override_cleared' : 'probability_override_set',
      actor_id: request.user.id,
      detail: {
        from: details.probability_override_pct,
        to: clearing ? null : probability_pct,
        previous_probability_pct: details.probability_pct,
        reason: reason.trim(),
      },
    })
    if (auditLogErr) request.log.error({ err: auditLogErr }, 'the write landed, but its audit row was not written')

    return reply.send({
      probability_override_pct: clearing ? null : probability_pct,
      probability_pct: clearing ? restoredDefault : probability_pct,
    })
  })

  // POST /api/opportunities/:id/close-lost (Round 21 Phase 7)
  //
  // Losing a deal is ONE act, not a transition plus a note. A path that
  // records the status without the reason leaves a lost deal nobody can
  // report on, which is the whole point of the reason list, so both are
  // written by this route and the ordering is chosen so that a failure
  // cannot produce that state.
  //
  // ORDER, and why: the reason, the stage at death and the probability go
  // first, in one UPDATE, and the status change follows. If the status write
  // fails, the record is still in its working stage carrying reason columns,
  // which is visibly odd and recoverable. The reverse ordering would produce
  // a deal marked lost with no reason, which reads as complete and is not.
  //
  // WHAT THIS DOES NOT DUPLICATE. Closed Lost carries zero gate rules,
  // asserted rather than assumed at Round 20 Phase 5 and again here, so
  // there is no gate evaluation to bypass. It is reached through
  // reachable_from_any_stage, so there is no adjacency to satisfy either.
  // What this route repeats from the transition endpoint is the status
  // write, the revision and the audit row, and nothing that decides whether
  // the move is allowed.
  // POST /api/opportunities/:id/assessment-reviewed
  //
  // Round 26 Phase 2. Appends {at, by, stage} to an append-only series.
  //
  // NOT the generic exit-criteria tick, which PATCHes a single ISO timestamp.
  // A timestamp cannot satisfy min_length, and more importantly one timestamp
  // cannot say WHICH stages have been reviewed: the four rules each name their
  // own stage through entry_stage_at_or_after, so the record has to carry one
  // entry per stage reviewed.
  //
  // APPEND ONLY, with no clear. Every other tick toggles, and this one cannot:
  // "I read the assessment at Solution Alignment" is an event, and un-saying
  // it is not a thing a person does. The same reasoning makes score entries
  // append-only.
  //
  // The stage is the RECORD'S OWN, read server-side, never taken from the
  // client. A client-supplied stage would let a review be attributed to a
  // stage the record was never in, which is the one thing the currency clause
  // exists to prevent.
  app.post('/opportunities/:id/assessment-reviewed', async (request, reply) => {
    const db = createUserClient(request.jwt)

    const { data: record, error: recErr } = await db
      .from('records')
      .select('id, status')
      .eq('id', request.params.id)
      .eq('record_type', 'opportunity')
      .is('deleted_at', null)
      .maybeSingle()
    if (recErr) return reply.code(500).send({ error: recErr.message })
    if (!record) return reply.code(404).send({ error: 'opportunity not found' })

    const { data: revRow, error: revReadErr } = await db
      .from('record_revisions')
      .select('revision_number, payload')
      .eq('record_id', record.id)
      .order('revision_number', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (revReadErr) return reply.code(500).send({ error: revReadErr.message })
    if (!revRow) return reply.code(404).send({ error: 'opportunity has no revision' })

    const existing = Array.isArray(revRow.payload?.assessmentReviewed) ? revRow.payload.assessmentReviewed : []

    // Reviewing the same stage twice is a no-op rather than a second entry.
    // The gate asks whether this stage has been reviewed, not how often, and a
    // second row would be noise in a history a person reads.
    if (existing.some(e => e?.stage === record.status)) {
      return reply.code(200).send({ entries: existing.length, alreadyReviewed: true, stage: record.status })
    }

    const entry = { at: new Date().toISOString(), by: request.user.email, stage: record.status }
    const { data: newRevision, error: revErr } = await appendRecordRevision(
      db, record.id, { assessmentReviewed: [...existing, entry] }, request.user.id, [],
      // Additive: one entry onto assessmentReviewed.
      SINGLE_KEY_RMW)
    if (revErr) {
      request.log.error({ err: revErr }, 'failed to record assessment review')
      return sendWriteError(reply, revErr)
    }

    const { error: auditLogErr } = await db.from('audit_log').insert({
      record_id: record.id,
      record_type: 'opportunity',
      action: 'assessment_reviewed',
      actor_id: request.user.id,
      detail: { stage: entry.stage },
    })
    if (auditLogErr) request.log.error({ err: auditLogErr }, 'the write landed, but its audit row was not written')

    // The new revision, for the same reason the score route returns it: this
    // write moves the record and a client that cannot learn the new number
    // refuses its own next save. Walk finding 1.
    return reply.code(201).send({
      entry, entries: existing.length + 1,
      record_id: record.id,
      revision_number: newRevision?.revision_number ?? null,
      record_revision_number: newRevision?.revision_number ?? null,
    })
  })

  // POST /api/opportunities/:id/scores
  //
  // Round 25 Phase 3. The second caller of the shared score handler, and the
  // first Opportunity-side scoring code of any kind.
  //
  // This route and POST /test-beds/:id/scores are the SAME CODE with two
  // arguments. Rounds 21 and 22 found five separate cases of Test Bed-specific
  // code that silently did nothing for Opportunity, one live in production
  // since Round 9; a copied route would have been a sixth, agreeing on the day
  // it was written and drifting afterwards.
  app.post('/opportunities/:id/scores', async (request, reply) => {
    const result = await recordScoreEntry({
      db: createUserClient(request.jwt),
      recordType: 'opportunity',
      recordId: request.params.id,
      body: request.body,
      user: request.user,
      messages: { notFound: 'opportunity not found', noRevision: 'opportunity has no revision' },
      logError: (err, msg) => request.log.error({ err }, msg),
    })
    return reply.code(result.status).send(result.body)
  })

  // ── Key Customer Contacts, Round 35 Phase 4 ────────────────────────
  //
  // Three endpoints, and the shapes are deliberately not interchangeable.
  //
  //   POST   .../key-contacts              link a person, with a role
  //   DELETE .../key-contacts/:linkId      remove a person from this deal
  //   POST   .../key-contacts/:linkId/stance   record where they stand now
  //
  // REMOVE AND STANCE-CHANGE MUST NOT BECOME THE SAME OPERATION. They touch
  // different tables: remove deletes a record_contacts row, a stance change
  // inserts into record_contact_stances. Nothing here can do one while
  // meaning the other, which is a property of the shape rather than of care
  // at the call site.
  //
  // THE ONLY WRITE PATH INTO record_contacts FOR AN OPPORTUNITY. Phase 4
  // added these beside the four fixed slots' own endpoint, and Phase 5
  // retired that one. Test Bed keeps its own endpoint and its own model.
  //
  // PHASE 5 DELETED THESE BY ACCIDENT AND PHASE 6'S WALK FOUND IT. They sat
  // physically between the retired route's comment header and its handler,
  // so a removal cut from that header to that handler's closing brace took
  // all four. The Phase 5 checks counted the OLD endpoint to zero and never
  // asserted the NEW one still answered: it was used as SETUP, and setup
  // whose status nobody reads is not a check. A removal is two claims, the
  // thing is gone AND what replaced it still works, and only the first was
  // made.
  const ownedOpportunity = async (db, id, reply) => {
    const { data: opp, error } = await db
      .from('records')
      .select('id, account_id, owner_id')
      .eq('id', id)
      .eq('record_type', 'opportunity')
      .is('deleted_at', null)
      .maybeSingle()
    if (error) { reply.code(500).send({ error: error.message }); return null }
    if (!opp) { reply.code(404).send({ error: 'opportunity not found' }); return null }
    return opp
  }

  app.post('/opportunities/:id/key-contacts', async (request, reply) => {
    const { contact_id, role_id, role_other, stance_id, note } = request.body ?? {}
    const db = createUserClient(request.jwt)

    const opp = await ownedOpportunity(db, request.params.id, reply)
    if (!opp) return

    if (!contact_id) return reply.code(400).send({ error: 'contact_id is required' })

    // ── R-W3: THE SERVER HALF WAS ALREADY BUILT, AND THIS IS THE RECORD ──
    //
    // A check was added here and then REMOVED, because the route already
    // refuses an out-of-account contact about a hundred lines below, with a
    // named 422: "Contact is not linked to this Opportunity's Account". It
    // has been there since Round 35 and its own comment explains why the
    // scope is kept.
    //
    // MY PHASE 0 SAID OTHERWISE AND WAS WRONG. It read the top of this
    // handler, saw `ownedOpportunity` select `account_id` and not compare it,
    // and reported that "nothing validates that the contact belongs to it".
    // The comparison was simply further down than I read. The finding it
    // produced - that R-W3 needed a server-side refusal built - was false,
    // and the calibration is what caught it: removing the new check left the
    // refusal working, which is exactly what a duplicated rule looks like.
    //
    // NOT REINSTATED, DELIBERATELY. Two enforcements of one rule is
    // Architecture 3's shape: they agree today and drift later, and they
    // already disagreed about the status code, 409 against 422. The existing
    // one is kept because it sits after the role validation, where the row is
    // already loaded, and because it is the one the estate has been testing.
    const typed = String(role_other ?? '').trim()
    // Exactly one, checked here as well as by the CHECK constraint, so the
    // caller gets a sentence rather than a constraint violation.
    if (!!role_id === !!typed) {
      return reply.code(400).send({ error: 'supply exactly one of role_id or role_other' })
    }

    let resolvedRoleId = null
    if (role_id) {
      const { data: role, error: roleErr } = await db
        .from('contact_roles').select('id, label, active').eq('id', role_id).maybeSingle()
      if (roleErr) return reply.code(500).send({ error: roleErr.message })
      if (!role) return reply.code(404).send({ error: 'role not found' })
      // A retired role is not offered by GET /contact-roles, so a caller
      // sending one is working from a stale picker. Refused rather than
      // accepted quietly, because accepting it would put a row in the
      // catalog bucket that the catalog no longer offers.
      if (!role.active) return reply.code(422).send({ error: `${role.label} has been retired and cannot be assigned` })
      resolvedRoleId = role.id
    }

    if (typed) {
      // CASE-INSENSITIVE HERE, AND EXACT WHEN CLASSIFYING STORED ROWS. The
      // two are different jobs. Classifying an existing row must not fold
      // case, because "commercial buyer" against a catalog holding
      // "Commercial Buyer" is genuinely a typed role and saying so is what
      // surfaces the divergence. REFUSING NEW INPUT is where folding belongs:
      // this is the only moment at which a near-miss can be prevented rather
      // than merely reported.
      const { data: clash, error: clashErr } = await db
        .from('contact_roles').select('label').eq('active', true)
      if (clashErr) return reply.code(500).send({ error: clashErr.message })
      const hit = (clash ?? []).find(r => r.label.toLowerCase() === typed.toLowerCase())
      if (hit) {
        return reply.code(422).send({ error: `${hit.label} is already in the role catalog, so pick it rather than typing it` })
      }
    }

    const { data: contact, error: contactErr } = await db
      .from('records')
      .select('id, parent_record_id')
      .eq('id', contact_id)
      .eq('record_type', 'contact')
      .is('deleted_at', null)
      .maybeSingle()
    if (contactErr) return reply.code(500).send({ error: contactErr.message })
    if (!contact) return reply.code(404).send({ error: 'contact not found' })

    // THE ACCOUNT SCOPE IS INHERITED, NOT REQUIRED, AND IS KEPT DELIBERATELY.
    // POST /opportunities/:id/buyer-contacts refuses a Contact of another
    // Account because Test Bed's three contact_role_linked gates depend on
    // that being true. Round 35 Phase 0 established that NO opportunity gate
    // rule uses contact_role_linked, so nothing on this record type depends
    // on it. It is kept because loosening it would let a partner or an
    // intermediary onto a deal, which is a business decision nobody has been
    // asked for, and quietly widening it inside a phase about something else
    // is how scope moves without anyone choosing.
    if (!contact.parent_record_id || contact.parent_record_id !== opp.account_id) {
      return reply.code(422).send({ error: "Contact is not linked to this Opportunity's Account" })
    }

    // The default stance is read BEFORE the link is written, so a failed read
    // answers 500 with nothing written, rather than after it, where it could
    // only be logged and the opening stance was silently not set (STEADY_2
    // item 1, class A).
    let openingStanceId = stance_id
    if (!openingStanceId) {
      const { data: unknown, error: unknownErr } = await db
        .from('contact_stances').select('id').eq('label', 'Unknown').maybeSingle()
      if (unknownErr) {
        request.log.error({ err: unknownErr }, 'failed to read the default contact stance')
        return reply.code(500).send({ error: unknownErr.message })
      }
      openingStanceId = unknown?.id ?? null
    }

    const { data: inserted, error: insertErr } = await db
      .from('record_contacts')
      .insert({
        record_id: opp.id, contact_id, role: null,
        role_id: resolvedRoleId, role_other: typed || null,
        created_by: request.user.id
      })
      .select('id')

    // A DUPLICATE IS A SENTENCE, NOT A 500. The partial unique indexes refuse
    // the same contact in the same role twice on one record, and sendWriteError
    // maps only 42501, so a 23505 would reach the browser as a 500 carrying
    // "duplicate key value violates unique constraint
    // record_contacts_record_contact_role_id_uniq". That is the exact shape
    // Round 18A Phase 2 built sendWriteError to stop.
    //
    // MAPPED HERE RATHER THAN IN sendWriteError, deliberately. That helper is
    // called from about fifty sites and a duplicate means something different
    // at most of them; teaching it a second code inside a phase about
    // something else is how a shared helper acquires a purpose nobody asked
    // for, which src/lib/score-entry.js already records at length.
    if (insertErr?.code === '23505') {
      return reply.code(409).send({ error: 'That contact already holds that role on this Opportunity.' })
    }
    if (insertErr) return sendWriteError(reply, insertErr)
    // Rows, not just the error. Round 11 Phase 5: an RLS-filtered write
    // returns zero rows and no error, and reporting success on a null error
    // is the exact fault that let links accumulate unnoticed.
    if (!inserted?.length) return reply.code(403).send({ error: 'not permitted to link a contact on this Opportunity' })
    const linkId = inserted[0].id

    // Every link starts with a stance, and the default is Unknown, chosen by
    // the business. A person just linked is someone not yet placed, and
    // recording that honestly is worth more than a Neutral that cannot be
    // told apart from a real judgement. The default is read above, before the
    // link is written.
    if (openingStanceId) {
      const { error: stanceErr } = await db.from('record_contact_stances').insert({
        record_contact_id: linkId, stance_id: openingStanceId,
        note: String(note ?? '').trim() || null, created_by: request.user.id
      })
      if (stanceErr) request.log.error({ err: stanceErr }, 'link created but its opening stance was not recorded')
    }

    // Verification rule 8: the error is checked, including on a write whose
    // result is not otherwise read. Logged rather than returned: the link
    // itself succeeded, so failing the response would be worse than a missing
    // audit row. What it must not be is silent.
    const { error: auditErr } = await db.from('audit_log').insert({
      record_id: opp.id, record_type: 'opportunity',
      action: 'key_contact_linked', actor_id: request.user.id,
      detail: { contact_id, role_id: resolvedRoleId, role_other: typed || null }
    })
    if (auditErr) request.log.error({ err: auditErr }, 'key contact linked but not audited')

    return reply.code(201).send({ ok: true, id: linkId })
  })

  app.post('/opportunities/:id/key-contacts/:linkId/stance', async (request, reply) => {
    const { stance_id, note } = request.body ?? {}
    const db = createUserClient(request.jwt)

    const opp = await ownedOpportunity(db, request.params.id, reply)
    if (!opp) return

    // The link must belong to THIS opportunity. Without this a link id from
    // another record would be accepted, since the RLS policy on the stance
    // table checks ownership of whatever record the link points at, and the
    // caller may own both.
    const { data: link, error: linkErr } = await db
      .from('record_contacts').select('id, record_id')
      .eq('id', request.params.linkId).maybeSingle()
    if (linkErr) return reply.code(500).send({ error: linkErr.message })
    if (!link || link.record_id !== opp.id) return reply.code(404).send({ error: 'contact link not found on this Opportunity' })

    if (!stance_id) return reply.code(400).send({ error: 'stance_id is required' })
    const { data: stance, error: stanceErr } = await db
      .from('contact_stances').select('id, label, active').eq('id', stance_id).maybeSingle()
    if (stanceErr) return reply.code(500).send({ error: stanceErr.message })
    if (!stance) return reply.code(404).send({ error: 'stance not found' })
    if (!stance.active) return reply.code(422).send({ error: `${stance.label} has been retired and cannot be assigned` })

    const { data: written, error: writeErr } = await db
      .from('record_contact_stances')
      .insert({
        record_contact_id: link.id, stance_id: stance.id,
        note: String(note ?? '').trim() || null, created_by: request.user.id
      })
      .select('id, created_at')
    if (writeErr) return sendWriteError(reply, writeErr)
    if (!written?.length) return reply.code(403).send({ error: 'not permitted to record a stance on this Opportunity' })

    const { error: auditErr } = await db.from('audit_log').insert({
      record_id: opp.id, record_type: 'opportunity',
      action: 'key_contact_stance_recorded', actor_id: request.user.id,
      detail: { link_id: link.id, stance: stance.label }
    })
    if (auditErr) request.log.error({ err: auditErr }, 'stance recorded but not audited')

    return reply.code(201).send({ ok: true, id: written[0].id, at: written[0].created_at })
  })

  app.delete('/opportunities/:id/key-contacts/:linkId', async (request, reply) => {
    const db = createUserClient(request.jwt)

    const opp = await ownedOpportunity(db, request.params.id, reply)
    if (!opp) return

    const { data: link, error: linkErr } = await db
      .from('record_contacts').select('id, record_id, contact_id, role, role_id, role_other')
      .eq('id', request.params.linkId).maybeSingle()
    if (linkErr) return reply.code(500).send({ error: linkErr.message })
    if (!link || link.record_id !== opp.id) return reply.code(404).send({ error: 'contact link not found on this Opportunity' })

    // THE STANCE HISTORY IS COPIED OUT BEFORE THE CASCADE DESTROYS IT.
    // record_contact_stances cascades on this delete, which is what keeps
    // removal possible at all; audit_log references records rather than the
    // link, so this copy survives the removal. The history is preserved in
    // the table whose job is preserving it.
    const { data: history, error: histErr } = await db
      .from('record_contact_stances')
      .select('stance_id, note, created_by, created_at')
      .eq('record_contact_id', link.id)
      .order('created_at', { ascending: true })
    if (histErr) return reply.code(500).send({ error: histErr.message })

    // THIS ONE IS RETURNED, NOT LOGGED, and it is the only audit write in this
    // file that is. The cascade is about to destroy the stance entries, and
    // this row is the only copy that survives it. Deleting the link after
    // failing to record its history would lose the history silently, which is
    // the opposite of what an append-only stance is for.
    const { data: audited, error: auditErr } = await db.from('audit_log').insert({
      record_id: opp.id, record_type: 'opportunity',
      action: 'key_contact_removed', actor_id: request.user.id,
      detail: {
        link_id: link.id, contact_id: link.contact_id,
        role: link.role, role_id: link.role_id, role_other: link.role_other,
        stance_history: history ?? []
      }
    }).select('id')
    if (auditErr) return sendWriteError(reply, auditErr)
    if (!audited?.length) return reply.code(403).send({ error: 'not permitted to record this removal' })

    const { data: deleted, error: delErr } = await db
      .from('record_contacts').delete().eq('id', link.id).select('id')
    if (delErr) return sendWriteError(reply, delErr)
    // Rows, not the error. record_contacts had no DELETE policy at all until
    // Round 11 Phase 5, and the endpoint that first relied on one reported
    // success on a null error while the link was still there.
    if (!deleted?.length) return reply.code(403).send({ error: 'not permitted to remove this contact link' })

    return reply.send({ ok: true, removed: link.id, stance_entries_removed: (history ?? []).length })
  })

  app.post('/opportunities/:id/close-lost', async (request, reply) => {
    const { reason_id, note } = request.body ?? {}

    // Enforced here AND by a database CHECK. A route-level check is correct
    // for every caller that exists and silent for the next one, which this
    // project has recorded five times.
    if (!reason_id) {
      return reply.code(400).send({ error: 'reason_id is required' })
    }

    const db = createUserClient(request.jwt)

    const { data: reason, error: reasonErr } = await db
      .from('closed_lost_reasons')
      .select('id, label, active')
      .eq('id', reason_id)
      .maybeSingle()

    if (reasonErr) {
      request.log.error({ err: reasonErr }, 'failed to read closed lost reason')
      return reply.code(500).send({ error: reasonErr.message })
    }
    if (!reason || !reason.active) {
      return reply.code(400).send({ error: 'reason_id is not a current Closed Lost reason' })
    }

    const { data: record, error: recErr } = await db
      .from('records')
      .select('id, status, record_type, deleted_at')
      .eq('id', request.params.id)
      .maybeSingle()

    if (recErr) {
      request.log.error({ err: recErr }, 'failed to read record for close-lost')
      return reply.code(500).send({ error: recErr.message })
    }
    if (!record || record.deleted_at || record.record_type !== 'opportunity') {
      return reply.code(404).send({ error: 'not found' })
    }

    // A terminal stage cannot be left, and that includes being lost from
    // one. transitions.js refuses this for the generic path; refusing it
    // here keeps the two paths agreeing rather than leaving this one open.
    const { data: stageRow, error: stageErr } = await db
      .from('stage_definitions')
      .select('is_terminal')
      .eq('record_type', 'opportunity')
      .is('variant', null)
      .eq('stage_name', record.status)
      .maybeSingle()
    // A failed read must not OPEN the refusal below (STEADY_2 item 1, class B).
    if (stageErr) {
      request.log.error({ err: stageErr }, 'failed to read the stage for close-lost')
      return reply.code(500).send({ error: stageErr.message })
    }

    if (stageRow?.is_terminal) {
      return reply.code(400).send({ error: `${record.status} is a terminal stage and cannot be left` })
    }

    const lostAt = new Date().toISOString()

    // The configured default for Closed Lost, read rather than hardcoded.
    const { data: probDefault, error: probErr } = await db
      .from('stage_probability_defaults')
      .select('default_probability_pct')
      .eq('record_type', 'opportunity')
      .is('variant', null)
      .eq('stage', 'Closed Lost')
      .maybeSingle()
    if (probErr) {
      request.log.error({ err: probErr }, 'failed to read the Closed Lost probability default')
      return reply.code(500).send({ error: probErr.message })
    }

    // The override is CLEARED here, and this is a deliberate exception to
    // Round 20's rule that an override survives a stage change. That rule
    // exists because a judgement does not expire when the stage moves. A
    // lost deal is the one case where it does: the judgement was about a
    // deal that might close, and it did not. Leaving a 63 percent override
    // on a lost deal would put a number in the pipeline that is not merely
    // stale but false.
    const { data: updatedDetails, error: detErr } = await db
      .from('opportunity_details')
      .update({
        closed_lost_reason_id: reason.id,
        closed_lost_from_stage: record.status,
        closed_lost_note: note?.trim() ? note.trim() : null,
        closed_lost_at: lostAt,
        probability_pct: probDefault?.default_probability_pct ?? 0,
        probability_override_pct: null,
        probability_override_reason: null,
        probability_override_by: null,
        probability_override_at: null,
      })
      .eq('record_id', request.params.id)
      .select('record_id')

    if (detErr) {
      request.log.error({ err: detErr }, 'failed to record the loss')
      return sendWriteError(reply, detErr)
    }
    if (!updatedDetails?.length) {
      return sendRefusal(reply)
    }

    const { data: updatedRecord, error: statusErr } = await db
      .from('records')
      .update({ status: 'Closed Lost' })
      .eq('id', request.params.id)
      .select('id')

    if (statusErr) {
      request.log.error({ err: statusErr }, 'failed to set Closed Lost after recording the loss')
      return sendWriteError(reply, statusErr)
    }
    if (!updatedRecord?.length) {
      return sendRefusal(reply)
    }

    const { error: auditLogErr } = await db.from('audit_log').insert({
      record_id: request.params.id,
      record_type: 'opportunity',
      action: 'closed_lost',
      actor_id: request.user.id,
      detail: {
        from: record.status,
        to: 'Closed Lost',
        reason: reason.label,
        reason_id: reason.id,
        ...(note?.trim() ? { note: note.trim() } : {}),
      },
    })
    if (auditLogErr) request.log.error({ err: auditLogErr }, 'the write landed, but its audit row was not written')

    return reply.send({
      record_id: request.params.id,
      from: record.status,
      to: 'Closed Lost',
      reason: reason.label,
      probability_pct: probDefault?.default_probability_pct ?? 0,
    })
  })

}
