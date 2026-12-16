import { createUserClient, supabaseAdmin } from '../supabase.js'
import { ENGINE_ID } from '../engine-id.js'
import { sendWriteError, sendRefusal } from '../lib/write-errors.js'
import { payloadsDiffer } from '../lib/payload-diff.js'
import { appendRecordRevision, SINGLE_KEY_RMW } from '../lib/record-revision.js'
import { linkApprovalsToVersions, versionApprovalState, liveVersionApproval, APPROVAL_TRACK } from '../lib/version-approval.js'
import { buildApprovalPage, buildFrozenFigures, withFrozenFigures } from '../lib/approval-page.js'
import { scheduleReconciliation, refusalStatement } from '../lib/milestone-schedule.js';
import { resolveRates, frozenRates, frozenRatesAgree } from '../lib/rate-resolution.js';
import { frozenTerms, readSystemDefaults } from '../lib/system-defaults.js';
import { toNumberOrNull } from '../lib/numeric-payload.js'
import { resolveCurrentBatches, catalogToRates } from '../lib/base-costs.js'
// R-VL4: the ONE composer. Every label on this route comes through it, so a
// refusal, an audit row and the approval page cannot name one version three
// ways. Phase 0 found this file carrying five compositions including a full
// copy of the rule.
import { versionLabel } from '../lib/version-label.js'
// TERM_QUOTES: the method and kind through their one reading, the quote through
// its one gateway (R-TP1), and today's term settings through their one read.
import { PRICING_METHODS, PRICING_METHOD_LABELS, pricingMethodOf, versionKindOf } from '../lib/pricing-method.js'
import { termQuoteValue } from '../lib/term-quote.js'
import { readTermState, readTermParams } from '../lib/term-params.js'

// Deal Sheet versions. Round 37 Phase 3.
//
// Four operations, and the shape of each follows a business decision rather
// than a convention:
//
//   GET    /opportunities/:id/deal-sheet-versions        list, newest first
//   POST   /opportunities/:id/deal-sheet-versions        save a version, reason required
//   POST   /deal-sheet-versions/:vid/issue               a draft BECOMES the issued version
//   POST   /deal-sheet-versions/:vid/restore             recall overwrites current pricing
//
// There is no DELETE, at any level. A version is the record that a decision was
// made, and the table carries no delete policy either, so the rule is stated
// twice: in the schema and in the absence of a handler.

// The sections a version can carry today. Recorded ON the version rather than
// inferred when it is read, because inferring it later would answer "what does
// the Deal Sheet show now", and the question is "what existed then".
//
// Round 37 Phase 0 measured the input set as complete except one field, so this
// list is longer than the brief expected. `warrantyTreatment` is deliberately
// absent and its absence is the point: it is the one input with no field
// anywhere, so no version can claim to carry it.
const SECTIONS = ['units', 'rates', 'margins', 'terms', 'installation', 'milestones', 'tax', 'payment']

export default async function dealSheetVersionsRoutes(app) {
  // Resolve the catalog the same way the tab and deals.js do, through the one
  // shared file, so a version freezes what the screen priced against rather
  // than a second reading of the same table.
  // ── THE PAGE'S INPUTS, ASSEMBLED ONCE (FROZEN_FIGURES) ──────────────────
  //
  // The approval page and the issue route (R-FF1) both need exactly these, and
  // R-FF1's whole claim is that what a submission stores is what this page
  // would have shown at that moment. So one function assembles them and both
  // routes call it; moved here unchanged from the GET handler, comments and
  // all. `pageArgs(version)` returns buildApprovalPage's arguments for that
  // version (the page's own, or the one being submitted).
  async function approvalContext(db, record) {
      // The revision history, newest first. Used for the payload AND for dating
      // the last target change, so it is read once.
      //
      // THE WINDOW IS 200 AND IT IS STATED. A paged read that silently stops is
      // indistinguishable from one that found nothing (Verification 17), so when
      // the walk below exhausts this window without finding a different target,
      // it reports "not found in the last 200 revisions" rather than a date it
      // does not have.
      const REVISION_WINDOW = 200
      const { data: revisions, error: revErr } = await db
        .from('record_revisions')
        .select('revision_number, payload, created_at')
        .eq('record_id', record.id)
        .order('revision_number', { ascending: false })
        .limit(REVISION_WINDOW)
      if (revErr) return { status: 500, error: revErr.message }
      if (!revisions?.length) return { status: 409, error: 'this Opportunity has no revisions' }

      const latest = revisions[0]
      const payload = latest.payload ?? {}

      const { data: details, error: detailsErr } = await db
        .from('opportunity_details').select('test_bed_cost')
        .eq('record_id', record.id).maybeSingle()
      // A failed read must not price the version at a test bed cost of 0
      // (STEADY_2 item 1, class A).
      if (detailsErr) return { status: 500, error: detailsErr.message }

      let catalog
      try { catalog = await currentRates(db) } catch (err) {
        return { status: 500, error: err.message }
      }
      // TERM_QUOTES P3: a term DRAFT reprices on today's settings (R-TQ2); a
      // submitted one prices on its own, and needs none of these.
      const termParams = await readTermParams(db)

      const { data: versions, error: vErr } = await db
        .from('deal_sheet_versions')
        .select('id, kind, major, minor, status, reason, revision_number, inputs, rates, frozen_figures, created_by_email, created_at')
        .eq('record_id', record.id)
        .order('major', { ascending: false }).order('minor', { ascending: false })
      if (vErr) return { status: 500, error: vErr.message }

      const { data: approvalRows2, error: aErr } = await db
        .from('approvals')
        .select('revision_number, track, decision, approver_id, decided_at, request_id')
        .eq('record_id', record.id).eq('track', APPROVAL_TRACK)
      if (aErr) return { status: 500, error: aErr.message }
      const { data: reqRows2, error: rErr2 } = await db
        .from('transition_requests').select('id, frozen_version_id').eq('record_id', record.id)
      if (rErr2) return { status: 500, error: rErr2.message }
      const approvals = linkApprovalsToVersions(approvalRows2, reqRows2)

      const latestNumber = latest.revision_number
      const version = (versions ?? [])[0] ?? null

      // THROUGH THE SAME ENTRY POINT THE GATE USES. Verification 20, applied to
      // something this round created: liveVersionApproval was written for the
      // stage gate and this page kept assembling the same answer from the two
      // functions underneath it. Two paths, agreeing today. The page takes the
      // version it returns as block 2's baseline and its detail as the state.
      const live = liveVersionApproval({
        track: APPROVAL_TRACK, versions: versions ?? [], approvals: approvals ?? [], latestRevision: latestNumber, currentPayload: latest.payload,
      })
      const baseline = live.version
        ? { ...live.version, approval: live.detail ?? versionApprovalState(live.version, approvals ?? [], latestNumber, APPROVAL_TRACK, latest.payload) }
        : null

      // WHEN THE TARGET LAST MOVED. Walking newest to oldest, the first revision
      // holding a different target is the one before the change, so the change
      // landed on the revision after it.
      const currentTarget = toNumberOrNull(payload.targetMargin)
      let targetChangedAt = null
      let targetChangedWindowExhausted = false
      for (let i = 1; i < revisions.length; i++) {
        if (toNumberOrNull(revisions[i].payload?.targetMargin) !== currentTarget) {
          targetChangedAt = String(revisions[i - 1].created_at).slice(0, 10)
          break
        }
        if (i === revisions.length - 1 && revisions.length === REVISION_WINDOW) {
          targetChangedWindowExhausted = true
        }
      }

    const pageArgs = (v) => ({
      payload,
      testBedCost: details?.test_bed_cost ?? 0,
      version: v ? { ...v, approval: versionApprovalState(v, approvals ?? [], latestNumber, APPROVAL_TRACK, latest.payload) } : null,
      baseline,
      targetChangedAt,
      catalog: { rates: catalog.rates, batches: catalog.batches, missing: catalog.missing, asOf: catalog.asOf },
      record: { reference_code: record.reference_code, status: record.status },
      termParams,
    })
    return { version, versions: versions ?? [], latestNumber, targetChangedAt, targetChangedWindowExhausted, revisions, revisionWindow: REVISION_WINDOW, pageArgs }
  }

  // ── TERM_QUOTES: THE RECORD'S METHOD, READ FROM THE RECORD ────────────
  async function recordMethod(db, recordId) {
    const { data, error } = await db.from('record_revisions').select('payload')
      .eq('record_id', recordId).order('revision_number', { ascending: false }).limit(1).maybeSingle()
    if (error) return { error: error.message }
    return { method: pricingMethodOf(data?.payload) }
  }

  function methodMismatch(recordMethodName, asked) {
    return `This opportunity is priced by ${PRICING_METHOD_LABELS[recordMethodName]}, so its versions are `
      + `${PRICING_METHOD_LABELS[recordMethodName]} versions. Change its pricing method to version it as `
      + `${PRICING_METHOD_LABELS[asked]}.`
  }

  // ── TERM_QUOTES P3, P4: TAKING A TERM QUOTE VERSION ───────────────────
  //
  // The inputs are the quote (spec v2.1, 14.2) and the settings snapshot is
  // TODAY'S parameter object BY VALUE, derived here and never accepted from the
  // caller (Architecture 12; spec 14.3). A quote today's settings cannot price
  // is refused in the engine's own words: a version is a decision, and an
  // unpriceable one is not reproducible. Numbering is the database's, one
  // sequence across kinds (P1). A Closed Won record is refused by the
  // database (PT423), answered 409 by sendWriteError.
  async function postTermVersion(request, reply, { inputs, reason, expectedRevision }) {
    const db = createUserClient(request.jwt)
    const { data: record, error: recErr } = await db.from('records').select('id')
      .eq('id', request.params.id).eq('record_type', 'opportunity').is('deleted_at', null).maybeSingle()
    if (recErr) return reply.code(500).send({ error: recErr.message })
    if (!record) return reply.code(404).send({ error: 'opportunity not found' })
    const method = await recordMethod(db, record.id)
    if (method.error) return reply.code(500).send({ error: method.error })
    if (method.method !== 'term_quote') return reply.code(409).send({ error: methodMismatch(method.method, 'term_quote') })

    let state
    try { state = await readTermState(db) } catch (err) { return reply.code(500).send({ error: err.message }) }
    const priced = termQuoteValue(inputs, state.params)
    if (priced.refusal) return reply.code(400).send({ error: priced.refusal.message, code: priced.refusal.code })

    const { data: priorVersions, error: priorErr } = await db.from('deal_sheet_versions')
      .select('kind, inputs, major, minor').eq('record_id', record.id)
      .order('major', { ascending: false }).order('minor', { ascending: false }).limit(1)
    if (priorErr) return reply.code(500).send({ error: priorErr.message })
    const prior = priorVersions?.[0]
    if (prior && versionKindOf(prior) === 'term_quote' && !payloadsDiffer({ termQuote: inputs }, { termQuote: prior.inputs ?? {} })) {
      return reply.code(409).send({
        error: `No change since V${prior.major}.${prior.minor}. A version records a decision, `
          + 'so there is nothing to record until something differs.',
      })
    }

    const { data: created, error: insErr } = await db.rpc('insert_deal_sheet_version', {
      p_record_id: record.id,
      p_expected_revision: expectedRevision,
      p_reason: reason.trim(),
      p_inputs: inputs,
      p_rates: { params: state.params, as_of: state.asOf },
      p_sections: [],
      p_batch_id: null,
      p_created_by: request.user.id,
      p_created_by_email: request.user.email ?? null,
      p_kind: 'term_quote',
    })
    if (insErr?.code === 'PT409') return reply.code(409).send({ error: insErr.message, stale: true })
    if (insErr) {
      request.log.error({ err: insErr }, 'failed to save term quote version')
      return sendWriteError(reply, insErr)
    }
    const { error: auditLogErr } = await db.from('audit_log').insert({
      record_id: record.id, record_type: 'opportunity',
      action: 'deal_sheet_version_saved', actor_id: request.user.id,
      detail: { version_id: created.id, label: versionLabel(created), revision_number: created.revision_number, kind: 'term_quote' },
    })
    if (auditLogErr) request.log.error({ err: auditLogErr }, 'the write landed, but its audit row was not written')
    return reply.code(201).send(created)
  }

  async function currentRates(db) {
    const { data, error } = await db
      .from('base_cost_batches')
      .select('id, product, batch_label, effective_from, unit_cost, install_cost_existing, install_cost_new, hosting_cost_month')
    if (error) throw new Error(`Base Cost Data could not be read: ${error.message}`)
    const asOf = new Date().toISOString().slice(0, 10)
    const products = resolveCurrentBatches(data ?? [], asOf)
    const { rates, missing, batches } = catalogToRates(products)
    return { rates, missing, batches, products, asOf }
  }

  app.get('/opportunities/:id/deal-sheet-versions', async (request, reply) => {
    const db = createUserClient(request.jwt)
    const { data, error } = await db
      .from('deal_sheet_versions')
      // TQ_RESTORE L4: `rates` and the frozen ask join the select, so the Term
      // quote tab can show a draft's Base TCV on its OWN stored settings and a
      // submitted version's frozen Base TCV without a read per row. Columns,
      // not schema: no migration.
      .select('id, kind, major, minor, status, reason, sections, batch_id, revision_number, inputs, rates, ask:frozen_figures->page->ask, created_by, created_by_email, created_at, issued_by, issued_by_email, issued_at')
      .eq('record_id', request.params.id)
      .order('major', { ascending: false })
      .order('minor', { ascending: false })

    if (error) {
      request.log.error({ err: error }, 'failed to list deal sheet versions')
      return reply.code(500).send({ error: error.message })
    }
    const versions = data ?? []
    if (!versions.length) return []

    // The two facts the approval state is derived from. Both reads are checked:
    // an unchecked read here would make "no approvals" and "the query failed"
    // the same answer, and the second one renders as an unapproved deal.
    // `payload` joins the select: Round 41 decoupled supersession from the
    // revision number, so the state is derived by comparing the version's own
    // pricing snapshot against the record's current pricing. Same read, one more
    // column.
    const { data: latestRev, error: revErr } = await db
      .from('record_revisions')
      .select('revision_number, payload')
      .eq('record_id', request.params.id)
      .order('revision_number', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (revErr) {
      request.log.error({ err: revErr }, 'failed to read the current revision for version approval state')
      return reply.code(500).send({ error: revErr.message })
    }

    // request_id JOINS THE SELECT. A version's approvals are the ones whose
    // REQUEST named that version; matching on revision_number paired them by
    // coincidence and got every version on this record wrong.
    const { data: approvalRows, error: apprErr } = await db
      .from('approvals')
      .select('revision_number, track, decision, approver_id, decided_at, request_id')
      .eq('record_id', request.params.id)
      .eq('track', APPROVAL_TRACK)
    if (apprErr) {
      request.log.error({ err: apprErr }, 'failed to read approvals for version approval state')
      return reply.code(500).send({ error: apprErr.message })
    }
    const { data: reqRows, error: reqErr } = await db
      .from('transition_requests')
      .select('id, frozen_version_id')
      .eq('record_id', request.params.id)
    if (reqErr) {
      request.log.error({ err: reqErr }, 'failed to read requests for version approval state')
      return reply.code(500).send({ error: reqErr.message })
    }
    const approvals = linkApprovalsToVersions(approvalRows, reqRows)

    const latest = latestRev?.revision_number ?? null
    return versions.map((v) => ({
      ...v,
      // Derived on every read, never stored. See src/lib/version-approval.js.
      // NOT `?? {}`. An empty payload is not "no pricing recorded", it is a
      // comparison with nothing on one side, and it would read as either a
      // false supersede or a false all-clear depending on which side is empty.
      // Absent means absent: versionApprovalState answers 'unknown'.
      approval: versionApprovalState(v, approvals ?? [], latest, APPROVAL_TRACK, latestRev?.payload),
    }))
  })

  // ── GET /api/opportunities/:id/approval-page ─────────────────────────────
  //
  // Everything a commercial approver needs on one page, derived from what
  // approval exists to CATCH rather than from the order the calculation runs in.
  // The five blocks and the reasoning are in src/lib/approval-page.js; this
  // route only reads.
  //
  // READ-ONLY AND DERIVED ON EVERY REQUEST. Nothing here is stored, because
  // every input to it already is: the record's payload, the approved version's
  // own inputs and rates, the catalog, the approvals. A stored approval page
  // would be a sixth thing to keep true.
  app.get('/opportunities/:id/approval-page', async (request, reply) => {
    const db = createUserClient(request.jwt)

    const { data: record, error: recErr } = await db
      .from('records')
      .select('id, reference_code, status')
      .eq('id', request.params.id).eq('record_type', 'opportunity')
      .is('deleted_at', null).maybeSingle()
    if (recErr) return reply.code(500).send({ error: recErr.message })
    if (!record) return reply.code(404).send({ error: 'opportunity not found' })

    const ctx = await approvalContext(db, record)
    if (ctx.error) return reply.code(ctx.status).send({ error: ctx.error })
    const { latestNumber, targetChangedAt, targetChangedWindowExhausted, revisions } = ctx
    // FROZEN_FIGURES R-FF2: today's page is built as before and is the CHECK;
    // a submitted version's stored figures are laid over it and stand.
    const page = withFrozenFigures(buildApprovalPage(ctx.pageArgs(ctx.version)), ctx.version)

    return {
      ...page,
      meta: {
        revisionNumber: latestNumber,
        revisionsRead: revisions.length,
        targetChangedAt,
        targetChangeNotFoundWithin: targetChangedWindowExhausted ? ctx.revisionWindow : null,
      },
    }
  })

  // One version's full contents, for restore and for reading an old one.
  // Separate from the list deliberately: the list is read on every tab open and
  // the payloads are large.
  app.get('/deal-sheet-versions/:vid', async (request, reply) => {
    const db = createUserClient(request.jwt)
    const { data, error } = await db
      .from('deal_sheet_versions')
      .select('*')
      .eq('id', request.params.vid)
      .maybeSingle()

    if (error) {
      request.log.error({ err: error }, 'failed to read deal sheet version')
      return reply.code(500).send({ error: error.message })
    }
    if (!data) return reply.code(404).send({ error: 'version not found' })
    return data
  })

  app.post('/opportunities/:id/deal-sheet-versions', async (request, reply) => {
    const { inputs, reason, rates: clientRates, expected_revision: expectedRevision } = request.body ?? {}

    // Refused here as well as by the NOT NULL and the length CHECK. The schema
    // is what makes it true; this is what makes it a sentence the user reads
    // rather than a constraint-violation string.
    if (typeof reason !== 'string' || !reason.trim()) {
      // NEUTRAL HERE, SPECIFIC ON THE SCREEN. The client asks a different
      // question on a first version than on a later one (src/lib/version-reason.js)
      // and refuses with the matching sentence before any request is made. This
      // is the fallback for a caller that is not that screen, and it must not
      // assert "what changed" at somebody pricing a deal for the first time.
      return reply.code(400).send({ error: 'A reason is required for every version.' })
    }
    if (!inputs || typeof inputs !== 'object') {
      return reply.code(400).send({ error: 'inputs is required' })
    }

    // THE REVISION THIS VERSION IS TAKEN FROM. Required, not optional, because
    // an approval of a version is an approval of the revision it names and a
    // version naming nothing cannot be approved at all.
    //
    // The client has this number without a read: taking a version saves the
    // record first, and that save returns the revision it wrote.
    if (!Number.isInteger(expectedRevision)) {
      return reply.code(400).send({
        error: 'expected_revision is required: a version records the revision it was taken from.',
      })
    }

    // ── TERM_QUOTES P4: A VERSION'S KIND IS ITS RECORD'S METHOD ──────────
    //
    // The caller says which kind it is taking (the Commercials screen sends
    // none, so its versions are Commercials as before), and the record's own
    // pricingMethod must AGREE: the server reads the method rather than taking
    // the caller's word for it (Architecture 12), and refuses a mismatch rather
    // than storing Commercials inputs under a term kind or the reverse.
    const kind = request.body?.kind ?? 'commercials'
    if (!PRICING_METHODS.includes(kind)) {
      return reply.code(400).send({ error: `kind must be one of ${PRICING_METHODS.join(', ')}` })
    }
    if (kind === 'term_quote') return postTermVersion(request, reply, { inputs, reason, expectedRevision })

    // ── A VERSION MAY NOT CARRY A SCHEDULE THAT DOES NOT RECONCILE ──────
    //
    // Round 39. The client refuses this too, earlier and with better wording,
    // and that is not the control: a control that only exists in a browser is
    // not one. Same evaluator as the screen, imported rather than restated,
    // because two implementations of "does this add up" would agree today.
    //
    // Scoped to a schedule that EXISTS. Only Lump Sum deals have a contractor
    // schedule at all, so an unconditional check would refuse almost every
    // version for a table that was never meant to be filled in.
    const contractorRec = scheduleReconciliation(inputs.contractorMilestones, inputs.lumpSumCost)
    // W-C: incomplete blocks a VERSION and never a save. The save path does not
    // call this at all, which is what makes the split real rather than a
    // promise: there is no branch here that could be reached by a PATCH.
    if (contractorRec.hasSchedule && !contractorRec.issuable) {
      return reply.code(409).send({ error: contractorRec.incompleteStatement })
    }
    if (contractorRec.hasSchedule && !contractorRec.reconciles) {
      return reply.code(400).send({
        error: refusalStatement(contractorRec, 'The contractor payment schedule'),
      })
    }

    const db = createUserClient(request.jwt)

    const { data: record, error: recErr } = await db
      .from('records')
      .select('id')
      .eq('id', request.params.id)
      .eq('record_type', 'opportunity')
      .is('deleted_at', null)
      .maybeSingle()
    if (recErr) return reply.code(500).send({ error: recErr.message })
    if (!record) return reply.code(404).send({ error: 'opportunity not found' })
    const method = await recordMethod(db, record.id)
    if (method.error) return reply.code(500).send({ error: method.error })
    if (method.method !== 'commercials') return reply.code(409).send({ error: methodMismatch(method.method, 'commercials') })

    let catalog
    try {
      catalog = await currentRates(db)
    } catch (err) {
      return reply.code(500).send({ error: err.message })
    }

    // ── THE VERSION MUST CARRY THE COSTS IT WAS PRICED AT ────────────────
    //
    // The database floor (deal_sheet_versions_has_cost_basis) refuses a version
    // with NO rate at all. This is the exact rule, and it lives here because
    // only this point knows which products actually resolved: every key the
    // catalog produced must be in inputs.
    //
    // WHY IT IS CHECKED RATHER THAN FILLED IN. Overwriting inputs with the
    // catalog read here would make every version reproducible by construction
    // and mean nothing: the version would record what the SERVER resolved at
    // save time, not what the screen priced against, and the two can differ
    // whenever a batch turns over mid-session. A version that silently disagrees
    // with what the salesperson saw is the fault versions exist to prevent.
    // ── THE HONESTY TEST, RUN AT VERSION TIME ────────────────────────────
    //
    // SUPERSEDES the check that required inputs to carry every catalog rate.
    // That was correct while rates lived in the payload; Round 40 Phase 1b took
    // them out, so the same check would now refuse every version. The REASON it
    // existed is unchanged and is preserved above: a version must record what
    // the salesperson's screen priced against, not what the server resolved a
    // moment later, and the two differ whenever a batch turns over mid-session.
    //
    // So the client sends the rates it priced with, and the server resolves the
    // same record against the same catalog and refuses if they disagree. The
    // business's own words: a version's stored rates equal what the resolver
    // produces from that record and that catalog at that moment.
    //
    // Absent client rates is not a pass. A caller that sends none is refused
    // rather than trusted, because "no disagreement" and "nothing to compare"
    // are the two states Verification 14 exists to separate.
    const resolution = resolveRates(inputs, catalog.rates ?? {})
    if (!clientRates || typeof clientRates !== 'object') {
      return reply.code(400).send({
        error: 'rates is required: a version records the rates its screen priced against, '
          + 'so the server can confirm they still agree with the catalog.',
      })
    }
    const agreement = frozenRatesAgree(clientRates, resolution)
    if (!agreement.agree) {
      return reply.code(409).send({
        error: 'The Base Cost Data changed while this deal was open, so the screen and the server '
          + 'disagree about what it costs. Reload the Commercials tab and take the version again.',
        differing: agreement.differing,
      })
    }

    // ── ONE STATEMENT, UNDER THE RECORD'S OWN LOCK ───────────────────────
    //
    // The numbering rule has moved with the numbering: major carries forward,
    // minor increments, and major = 0 until something is issued, which is the
    // business's own reading of the scheme - "major is issued, and zero means
    // nothing has been". It now lives in insert_deal_sheet_version because that
    // is where the read it depends on happens.
    //
    // The revision check, the version numbering and the insert all happen inside
    // insert_deal_sheet_version, which takes the same advisory lock
    // append_record_revision takes. Two things follow that the route could not
    // give on its own:
    //
    //   No revision can land between the check and the insert, so a version
    //   cannot be born naming a revision the record has already left.
    //
    //   Two concurrent versions cannot read the same highest number. That race
    //   was previously caught by the unique constraint and surfaced as a raw
    //   23505, which is a collision handled rather than removed.
    //
    // The route no longer reads the record's revision or the latest version
    // number at all. Both reads existed only to supply values the function now
    // computes inside the lock, and keeping them would be a second path that
    // agrees today.
    // ── A VERSION WITH NO DELTA IS REFUSED. Round 41, sixth walk V3 ────────
    //
    // Taking a version that is byte-identical to the last one writes an
    // immutable row saying nothing changed, and the walk's screen then said
    // "Saved V0.4. The pricing was already saved", which reads as success for an
    // act that recorded nothing.
    //
    // Compared with payloadsDiffer, the same comparison the dirty state uses, so
    // "no change" means the same thing to the screen and to the route.
    //
    // AGAINST THE LATEST VERSION, not the latest ISSUED one: the question is
    // whether this differs from the last thing recorded, and a draft is a thing
    // recorded.
    //
    // THE LIMIT, STATED. This read is not inside insert_deal_sheet_version's
    // advisory lock, so two identical versions submitted concurrently could both
    // pass it. That is not a data hazard - the worst case is the duplicate row
    // this refuses, arriving by a route nobody takes - and moving the check into
    // the function is a migration, which this ruling did not authorise. Named
    // rather than left as an unstated gap.
    const { data: priorVersions, error: priorErr } = await db
      .from('deal_sheet_versions')
      .select('kind, inputs, major, minor')
      .eq('record_id', request.params.id)
      .order('major', { ascending: false }).order('minor', { ascending: false })
      .limit(1)
    if (priorErr) return reply.code(500).send({ error: priorErr.message })
    const prior = priorVersions?.[0]
    // A prior of the OTHER kind is always a change (a switch of method).
    if (prior && versionKindOf(prior) === 'commercials' && !payloadsDiffer(inputs, prior.inputs ?? {})) {
      return reply.code(409).send({
        error: `No change since V${prior.major}.${prior.minor}. A version records a decision, `
          + 'so there is nothing to record until something differs.',
      })
    }

    // W-J: taking a new version supersedes whatever was issued, so the criterion
    // stops being met. issuedProposal refuses on an unissued draft for the same
    // reason, and this keeps the visible criterion agreeing with it rather than
    // reporting a stale tick.
    //
    // AFTER the no-delta refusal above, deliberately: a refused version is not a
    // new draft and must not clear anything.
    const batchId = catalog.batches.safesight?.batch_id ?? Object.values(catalog.batches)[0]?.batch_id ?? null

    const { data: created, error: insErr } = await db.rpc('insert_deal_sheet_version', {
      p_record_id: request.params.id,
      p_expected_revision: expectedRevision,
      p_reason: reason.trim(),
      p_inputs: inputs,
      // ── THE RECORD STORES THE INPUT, THE VERSION STORES THE OUTPUT ────
      //
      // The business's ruling, Round 40 Phase 1b. The two artefacts hold
      // different facts and neither is a copy of the other:
      //
      //   the record  -> the DECISION: overridden, or not. It changes when
      //                  somebody decides differently.
      //   the version -> the PRICE: priced at these rates. It never changes.
      //
      // "The record holds what the deal decided, the catalog holds what things
      // cost, a version holds both, frozen."
      //
      // AND IT RECORDS WHICH WERE OVERRIDDEN, not only the effective numbers.
      // Once the catalog moves, an approver reading an old version cannot
      // otherwise tell whether $4,000 was a quotation somebody obtained or the
      // catalog figure of the day. The approval page needs that distinction and
      // the version is the only place it survives.
      // AND THE TERMS, Round 41. Contract duration and recovery period join the
      // freeze, each carrying the system default that was in force at the time.
      // The values themselves are already in p_inputs; what cannot be recovered
      // later is which default they were measured against, because an admin
      // changing it would silently rewrite the provenance of every past version.
      //
      // Carried in p_rates because that column is already the priced-with blob
      // rather than literally a rate map: it holds batches, missing and as_of
      // too. Noted rather than migrated, and the key is named `terms` so a
      // reader is not misled by the column's name.
      p_rates: {
        ...frozenRates(resolution),
        terms: frozenTerms(inputs, await readSystemDefaults(db)),
        batches: catalog.batches,
        missing: catalog.missing,
        as_of: catalog.asOf,
      },
      p_sections: SECTIONS,
      p_batch_id: batchId,
      p_created_by: request.user.id,
      // The email beside the uuid, the same convention assessment entries and
      // Notes History already use, because auth.users is not readable from the
      // client and a version's author has to be legible in the list.
      p_created_by_email: request.user.email ?? null,
    })

    if (insErr?.code === 'PT409') {
      return reply.code(409).send({ error: insErr.message, stale: true })
    }
    if (insErr) {
      request.log.error({ err: insErr }, 'failed to save deal sheet version')
      return sendWriteError(reply, insErr)
    }

    // ── THE CLEAR-ON-NEW-DRAFT IS REMOVED, AND THIS IS WHY ────────────────
    //
    // W-J's first version cleared proposalIssued here, so the criterion would
    // un-tick when a new draft superseded the issued version. It appended a
    // revision to do it - and A VERSION RECORDS THE REVISION IT WAS TAKEN FROM,
    // so the clear advanced the record one revision past the version that had
    // just been created and EVERY NEW VERSION WAS SUPERSEDED AT BIRTH.
    //
    // Caught by probe-version-approval, which asserts "one revision after
    // approval voids it" and read revisionsSince=2. An existing probe finding a
    // defect in a fix for something else, which is the argument for running the
    // whole gate rather than the tests for the thing you changed.
    //
    // THE LIMIT THIS LEAVES, stated rather than hidden: proposalIssued means "a
    // proposal has been issued", not "the CURRENT proposal is issued". A record
    // repriced after issuing shows the criterion MET while issuedProposal still
    // refuses the transition. That is a display saying less than the
    // enforcement knows - the direction that under-claims rather than
    // over-claims - and W-K's notice is what says the rest, in the words the
    // business chose: taking a version is not enough, it has to be issued.
    //
    // Closing it properly needs a requirement type that can COMPARE a payload
    // value with the record's revision, which is a gate-engine change and its
    // own decision. Named here rather than left as a gap somebody rediscovers.

    const { error: auditLogErr } = await db.from('audit_log').insert({
      record_id: request.params.id, record_type: 'opportunity',
      action: 'deal_sheet_version_saved', actor_id: request.user.id,
      detail: { version_id: created.id, label: versionLabel(created), revision_number: created.revision_number },
    })
    if (auditLogErr) request.log.error({ err: auditLogErr }, 'the write landed, but its audit row was not written')

    return reply.code(201).send(created)
  })

  // A DRAFT BECOMES THE ISSUED VERSION. An UPDATE that relabels, never a copy:
  // a copy would leave V0.4 and V1 holding the same figures, which is two
  // records of one fact.
  app.post('/deal-sheet-versions/:vid/issue', async (request, reply) => {
    const db = createUserClient(request.jwt)

    const { data: version, error: readErr } = await db
      .from('deal_sheet_versions')
      .select('id, record_id, kind, major, minor, status, revision_number')
      .eq('id', request.params.vid)
      .maybeSingle()
    if (readErr) return reply.code(500).send({ error: readErr.message })
    if (!version) return reply.code(404).send({ error: 'version not found' })

    // ── THE OWNERSHIP REFUSAL, IN WORDS. Added 2026-09-08 ─────────────────
    //
    // The policy is the enforcement: deal_sheet_versions_update_draft is now
    // scoped to the record's owner, so a non-owner's UPDATE affects zero rows.
    // The route already detects that further down - and answers "This version
    // could not be issued. It may already have been issued.", which would be
    // FALSE and would send the person looking for a version that is fine.
    //
    // So the route asks the question it can answer plainly. R3: presentation
    // and routes communicate; they never enforce. If this check were removed
    // the write would still be refused, one layer down, with a worse sentence.
    const { data: owner, error: ownErr } = await db
      .from('records').select('owner_id').eq('id', version.record_id).maybeSingle()
    if (ownErr) return reply.code(500).send({ error: ownErr.message })
    if (owner && owner.owner_id !== request.user.id) return sendRefusal(reply)

    if (version.status !== 'draft') {
      return reply.code(409).send({ error: 'This version has already been submitted for approval and cannot be changed.' })
    }

    // ── H2: A VERSION WITH NO FROZEN RATES MAY NOT BE SUBMITTED ───────────
    //
    // Ruled by John 2026-09-29. A version's whole purpose is to be the price
    // somebody approves, and a version with an empty rates column has no prices
    // frozen into it: the approval page prices it at zero and says zero, which
    // is honest and is not something anybody should be asked to sign.
    //
    // MEASURED AT PHASE 0, over every one of 5,515 versions with the walk
    // asserted equal to the exact count: 14 carry an empty rates column and ALL
    // FOURTEEN ARE DRAFTS. So no issued version is in this state today and none
    // is being retrospectively refused.
    //
    // IT IS A LIVE GAP, NOT A HISTORICAL ONE, which is why it is worth a guard.
    // Rates freeze at CREATE, not here, and until now this route asked only
    // whether the row was a draft. Submitting any one of those fourteen would
    // have produced exactly the state this refuses.
    //
    // FORWARD-ONLY. It gates the submission, so an immutable version already
    // issued is untouched: nothing re-reads an old row and re-judges it.
    //
    // `rates.rates` IS THE SHAPE, not a flat map. `frozenRates()` nests it and
    // that is the only shape in the estate, censused at 5,515 versions with
    // zero flat. Reading the wrong one of those two cost me a wrong Phase 0
    // figure before the walk corrected it.
    const { data: rateRow, error: rateErr } = await db
      .from('deal_sheet_versions').select('rates').eq('id', version.id).maybeSingle()
    if (rateErr) return reply.code(500).send({ error: rateErr.message })
    // TERM_QUOTES P3: a term version's basis is its settings snapshot, which
    // the cost-basis CHECK already requires in full; H2 is the Commercials
    // question of an empty rate table and does not arise for it.
    const frozen = versionKindOf(version) === 'term_quote' ? (rateRow?.rates?.params ?? null) : (rateRow?.rates?.rates ?? null)
    if (!frozen || Object.keys(frozen).length === 0) {
      return reply.code(409).send({
        error: 'This version has no frozen rates, so there is no price to approve. '
          + 'It was saved when no cost catalog was in effect. Save the current pricing '
          + 'as a new version and submit that one.',
      })
    }

    // ── THE NEXT MAJOR COMES FROM WHAT HAS BEEN ISSUED. Round 41, V1/V2/V4 ─
    //
    // It read `version.major + 1`, from the DRAFT being issued. Every draft has
    // major 0, so every draft targeted V1, and the second issue collided:
    //
    //   duplicate key value violates unique constraint
    //   deal_sheet_versions_record_id_major_minor_key
    //
    // which reached the user verbatim, because 23505 was mapped nowhere.
    //
    // The rule was not stale and the client label was not stale either. Both
    // read the same value from the same fresh cache and both applied a
    // derivation that was simply wrong: the next major is a fact about the
    // RECORD's issued history, not about the row being issued.
    const { data: issuedRows, error: issuedErr } = await db
      .from('deal_sheet_versions')
      .select('major, minor, status')
      .eq('record_id', version.record_id)
      .eq('status', 'issued')
      .order('major', { ascending: false })
      .limit(1)
    if (issuedErr) return reply.code(500).send({ error: issuedErr.message })
    const highestIssued = issuedRows?.[0]?.major ?? 0

    // ── THE ISSUE TARGET IS A DRAFT NEWER THAN THE LAST ISSUE ─────────────
    //
    // Ruled by the business after the seventh walk, and it sharpens the
    // sixth-walk rule rather than replacing it.
    //
    // THE SIXTH-WALK RULE was "only the latest draft is issuable", which stops
    // V0.3 being published as a newer version than V0.4. It is not enough on its
    // own: a STRANDED draft - one created before the last issue and never
    // issued - is still "the latest draft" once every newer one has been issued,
    // and the control offered "Issue V2.1 as V6" on a record whose current
    // pricing was nowhere near V2.1.
    //
    // THE NUMBERING MAKES THE TEST EXACT. insert_deal_sheet_version takes the
    // highest (major, minor) and increments minor, so a draft saved after V5 was
    // issued is V5.1 and carries major 5. A draft from before that issue carries
    // a LOWER major. So "newer than the last issue" is major = the highest
    // issued major, and it needs no timestamp.
    //
    // A SAVE DOES NOT CREATE A DRAFT, which is why the control can be empty at
    // all: PATCH /opportunities/:id never touches deal_sheet_versions, so moving
    // the record past an issued version leaves nothing to issue until somebody
    // saves a version from the current pricing. Confirmed by measurement, and it
    // is the premise the ruling rests on.
    const { data: drafts, error: draftErr } = await db
      .from('deal_sheet_versions')
      .select('id, major, minor')
      .eq('record_id', version.record_id)
      .eq('status', 'draft')
      .eq('major', highestIssued)
      .order('minor', { ascending: false })
      .limit(1)
    if (draftErr) return reply.code(500).send({ error: draftErr.message })
    if (!drafts?.length || drafts[0].id !== version.id) {
      // Two different refusals, because they call for two different acts.
      const stranded = version.major < highestIssued
      return reply.code(409).send({
        error: stranded
          ? `${versionLabel(version)} was drafted before ${versionLabel({ major: highestIssued, minor: 0 })} was approved, so it is `
            + 'not the next version. Restore it if you want its pricing back, then save that as a new draft.'
          : drafts?.length
            ? `${versionLabel(drafts[0])} is the newest draft, so it is the one that can be submitted for approval.`
            : 'There is no draft newer than the last submitted version. Save the current pricing as a version first.',
      })
    }

    // ── FROZEN_FIGURES R-FF1: THE FIGURES ARE FROZEN HERE, AT SUBMISSION ────
    //
    // Ruled by John 2026-11-17. DESIGN_PRINCIPLES section 3 rule 1: a figure a
    // decision rests on is recomputed and verified server-side at submission,
    // never taken from the client. So the SERVER prices the version, through
    // the approval page's own builder with the page's own inputs
    // (approvalContext), as the version will read once submitted: its new
    // number and status. What is stored is what the page would have shown at
    // this moment, and the submitted row can never change again.
    const { data: recordRow, error: recordErr } = await db
      .from('records').select('id, reference_code, status').eq('id', version.record_id).maybeSingle()
    if (recordErr) return reply.code(500).send({ error: recordErr.message })
    const ctx = await approvalContext(db, recordRow)
    if (ctx.error) return reply.code(ctx.status).send({ error: ctx.error })
    if (ctx.version?.id !== version.id) {
      return reply.code(409).send({ error: 'A newer version has been saved since this one. Reload and submit the newest.' })
    }
    const submitted = { ...ctx.version, major: highestIssued + 1, minor: 0, status: 'issued' }
    const frozenFigures = buildFrozenFigures(ctx.pageArgs(submitted), ENGINE_ID)
    // TERM_QUOTES P3: a quote its own stored settings cannot price has no
    // figures to freeze, so it is not submittable. Said in the engine's words.
    if (versionKindOf(version) === 'term_quote' && !frozenFigures.result) {
      return reply.code(409).send({ error: `${versionLabel(version)} cannot be submitted: ${frozenFigures.page?.ask?.refusal?.message ?? 'its quote has no price.'}` })
    }

    // R-FF5: only the SERVICE ROLE may write frozen_figures, and the trigger
    // requires them on every submission, so the relabel runs as the server.
    // The service role bypasses RLS, so the ownership rule RLS enforced before
    // is now enforced by the trigger too: the issuer must be the record's owner
    // (the route's own check above stays, to say so in words). The `status`
    // filter makes a second submission of the same row match nothing.
    const { data: updated, error: updErr } = await supabaseAdmin
      .from('deal_sheet_versions')
      .update({
        major: highestIssued + 1,
        minor: 0,
        status: 'issued',
        issued_by: request.user.id,
        issued_by_email: request.user.email ?? null,
        issued_at: new Date().toISOString(),
        frozen_figures: frozenFigures,
      })
      .eq('id', version.id)
      .eq('status', 'draft')
      .select()

    if (updErr) {
      request.log.error({ err: updErr }, 'failed to issue deal sheet version')
      // Through the shared mapper, so a 23505 arrives as a sentence rather than
      // as a constraint name. The derivation above should make it unreachable;
      // it is mapped anyway, because "unreachable" is a claim about today's
      // code and a raw Postgres message on screen is what the walk actually saw.
      return sendWriteError(reply, updErr)
    }
    // An update refused by RLS returns success with an empty set rather than an
    // error, which is the Verification 8 shape. The row count is the signal.
    if (!updated?.length) {
      return reply.code(409).send({ error: 'This version could not be submitted. It may already have been submitted for approval.' })
    }

    // ── W-J: THE CRITERION IS SATISFIED HERE AND NOWHERE ELSE ─────────────
    //
    // 20260901000001 added "Proposal issued" to the Proposal exit criteria, to
    // surface a precondition that was enforced and invisible. That migration
    // named its own risk: a criterion nobody can tick looks broken.
    //
    // MEASURED AFTER APPLYING IT: nothing in the repository wrote
    // proposalIssued, so it could never have been satisfied. This is the write.
    //
    // ISSUING IS THE ONLY ACT THAT SETS IT. It is not in
    // OPP_EXIT_CRITERION_KEYS, so the panel renders it as a state rather than a
    // tick; it is not in the PATCH allowlist, so no save can set it. The one
    // writer is this route, after the update has succeeded.
    //
    // THE REVISION, NOT `true`. payload_field_required tests non-empty, so a
    // boolean would tick once and stay ticked while the deal was repriced
    // underneath - which is the exact staleness issuedProposal exists to catch.
    // Storing the revision issued at makes the value falsifiable by a reader,
    // and the version-create route clears it when a new draft supersedes this
    // one. issuedProposal remains the enforcement; this is the label.
    const { data: markRevision, error: markErr } = await appendRecordRevision(
      db, version.record_id, { proposalIssued: version.revision_number ?? null }, request.user.id, [],
      SINGLE_KEY_RMW)
    if (markErr) {
      // Logged and not fatal: the version IS issued at this point and refusing
      // now would report a failure for something that happened. The criterion
      // reads unmet until the next issue, which is visible rather than silent.
      request.log.error({ err: markErr }, 'version issued but proposalIssued not recorded')
    }

    const { error: auditLogErr } = await db.from('audit_log').insert({
      record_id: version.record_id, record_type: 'opportunity',
      action: 'deal_sheet_version_issued', actor_id: request.user.id,
      // The audit says what was actually written, not what the old rule would
      // have produced. It read `V${version.major + 1}`, which was the same wrong
      // derivation in a third place and would have recorded V1 for every issue.
      detail: { version_id: version.id, from: versionLabel(version), to: versionLabel({ major: highestIssued + 1, minor: 0 }) },
    })
    if (auditLogErr) request.log.error({ err: auditLogErr }, 'the write landed, but its audit row was not written')

    // ── THE ROW IS A VERSION, AND THE RECORD ALSO MOVED. T4 ───────────────
    //
    // `updated[0]` is a deal_sheet_versions row and carries its own
    // `revision_number`, meaning the revision the version was TAKEN at. The
    // client's hook used to read that name and was left one revision behind on
    // every issue, which refused the next save of either kind.
    //
    // The hook now reads `record_revision_number` and a version row cannot
    // carry it, so this response is already safe. It is set here anyway,
    // because this route DID advance the record and the screen should follow
    // it: safe and stale is still stale.
    return { ...updated[0], record_revision_number: markRevision?.revision_number ?? null }
  })

  // RESTORE, not a read-only view. It overwrites the current pricing, which is
  // what the business asked for during a negotiation.
  //
  // The unsaved-work question is answered on the CLIENT, using the discard
  // dialogue Round 28 built and Round 34 extended, rather than by a second
  // mechanism here. This endpoint is the write; refusing to reach it while
  // there are unsaved changes is the guard's job, and adding a server-side
  // "are you sure" would be the third pattern that instruction warns against.
  app.post('/deal-sheet-versions/:vid/restore', async (request, reply) => {
    const db = createUserClient(request.jwt)

    const { data: version, error: readErr } = await db
      .from('deal_sheet_versions')
      .select('id, record_id, kind, major, minor, inputs')
      .eq('id', request.params.vid)
      .maybeSingle()
    if (readErr) return reply.code(500).send({ error: readErr.message })
    if (!version) return reply.code(404).send({ error: 'version not found' })

    return {
      version_id: version.id,
      record_id: version.record_id,
      label: versionLabel(version),
      kind: versionKindOf(version),
      inputs: version.inputs,
    }
  })
}
