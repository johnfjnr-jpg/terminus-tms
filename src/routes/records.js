import { createUserClient } from '../supabase.js'
import { sendWriteError } from '../lib/write-errors.js'
import { computeBlocking, approvalSatisfiesRule, ruleScope, loadVersionApproval, GATE_RECORD_SELECT } from './transitions.js'
import { usesWorkflow } from '../lib/transition-requests.js'
import { VERSION_SCOPE } from '../lib/version-approval.js'
// R-VL4: the ONE composer, in place of a copy of the rule split across three
// lines that the previous name-list guard could not see.
import { versionLabel } from '../lib/version-label.js'

/**
 * Builds the stage-approvals panel's per-track state for one stage.
 *
 * Exported so the agreement test can call the REAL function rather than a
 * copy of it. A test that mirrors this logic would keep passing if this
 * drifted, which is exactly how this panel and computeBlocking came apart
 * in the first place.
 *
 * Judged by the shared approvalSatisfiesRule, the same predicate
 * computeBlocking uses, so the panel and the gate cannot disagree.
 * Deduplicated by track but evaluated against the RULE, since scope lives
 * on the rule and not on the track. Note stageName, not record.status:
 * each row answers "what would it take to exit THIS stage", the same
 * question the gate asks with from_stage.
 */
// requestApprovals is a PARAMETER, not a closure read. The first version read it
// from the route's scope and this function is exported and called by the suite,
// so it threw ReferenceError in three gate tests. A function that reaches
// outside itself for a value is a function its callers cannot satisfy.
export function buildStageTracks(stageRules, approvals, stageName, currentRevision, versionApprovals = {}, requestApprovals) {
  const seen = new Set()
  return (stageRules ?? [])
    .filter(r => r.requirement_type === 'approval_obtained' && r.requirement_detail?.track)
    .filter(r => {
      const t = r.requirement_detail.track
      if (seen.has(t)) return false
      seen.add(t)
      return true
    })
    .map(rule => {
      const track = rule.requirement_detail.track
      // Verification 23: this panel and computeBlocking answered the same
      // question by different rules once already, which is why
      // approvalSatisfiesRule exists at all. A version-scoped rule adds a third
      // possible divergence, so the panel is handed the SAME loaded answer the
      // gate uses rather than deriving one.
      const versionApproval = versionApprovals[track]
      // A WORKFLOW TYPE'S ANSWER DOES NOT DEPEND ON THE CANDIDATE ROWS, so it is
      // asked once rather than once per row. `.find` over an empty list never
      // calls the predicate, so a record with no pre-workflow approvals would
      // have read "not approved" however many requests had approved it. The
      // same shape was in computeBlocking and is fixed there too.
      //
      // ── AND NOT FOR A VERSION-SCOPED TRACK. Item 4, 2026-09-02 ──────────
      //
      // The FOURTH place this same condition lives, and the one it would have
      // hurt most: the panel would have reported a version-scoped track by the
      // workflow's reading while the gate used the version evaluator, which is
      // Verification 43's divergence in the function written to prevent it. A
      // green "approved" here against a gate that refuses is the wrong-green
      // this project has now had three instances of.
      const useRequest = requestApprovals !== undefined
        && (rule.requirement_detail?.scope ?? '') !== VERSION_SCOPE
      const workflowApproved = useRequest
        ? approvalSatisfiesRule({ decision: 'approved', track }, rule,
          { from_stage: stageName, currentRevision, requestApprovals })
        : null
      const decision = workflowApproved !== null
        ? (workflowApproved ? (approvals ?? []).find(a => a.track === track && a.decision === 'approved') ?? true : null)
        : (approvals ?? []).find(a =>
          approvalSatisfiesRule(a, rule, { from_stage: stageName, currentRevision, versionApproval }))
      return {
        track,
        // The scope travels with the row so the panel can SAY which model this
        // track is under. Without it the screen would have to infer it from the
        // stage name, which is the model stated in a second place.
        scope: rule.requirement_detail?.scope ?? 'revision',
        // The version the sign-off is held against, for the running history.
        // Read off the evaluator the gate uses, never re-derived.
        version_label: versionLabel(versionApproval?.version),
        approved: !!decision,
        approver_id: (typeof decision === 'object' && decision?.approver_id) || null,
        decided_at: (typeof decision === 'object' && decision?.decided_at) || null,
        // Why it is not approved, when the reason is not simply "nobody has".
        reason: decision ? null
          : workflowApproved !== null
            ? 'No open transition request carries an approval on this track.'
            : (versionApproval && !versionApproval.live ? versionApproval.reason : null),
      }
    })
}

export default async function recordsRoutes(app) {
  // ── POST /api/records AND GET /api/records ARE RETIRED ─────────────────
  //
  // Deleted 2026-09-08, the record creation atomicity round, ruling 6.
  //
  // THE ROUND SET OUT TO MAKE POST /records ATOMIC and measured first. It was
  // the last non-atomic creation path and it carried its own TODO naming that
  // fix, so the work looked obvious. The census found:
  //
  //   - ZERO callers, anywhere. No screen, no script, no test, no probe, no
  //     raw fetch, across 379 tracked files. The exact literal '/records'
  //     appeared TWICE in the whole estate and both were these two definitions,
  //     so there was no indirection either.
  //   - TWO records created through it, ever. Both smoke_test, both
  //     2026-08-02, both since hard-deleted. Neither was an atomicity failure:
  //     the route wrote its audit row only after the revision insert
  //     succeeded, so an audit row present proves the revision landed.
  //   - ONE refusal, where POST /test-beds has five and POST /contacts four,
  //     and any non-empty string accepted as record_type. It could mint a
  //     test_bed with no Account or a type that had never existed, bypassing
  //     every precondition the typed routes enforce.
  //
  // So the atomicity class closed by DELETION rather than by a migration, and
  // the TODO died with the route. GET /records went with it: the same census
  // line showed it had no caller either, and the approval queue's own comment
  // in frontend/app.js records why nothing used it - the records list carries
  // fifteen columns and no name.
  //
  // IF A GENERIC CREATION PATH IS EVER NEEDED, ruling 7: it is built NEW at
  // that time, atomic from birth via a SECURITY INVOKER function, carrying a
  // record_type allowlist so it cannot be this bypass again.
  // convert_test_bed and create_opportunity_from_contact are the shape.
  //
  // Deliberately prose and not commented-out code. Verification 7's third
  // clause: a commented-out route naming a retired path is an escape route
  // somebody reaches for, and worse than no note at all.

  // GET /api/records/:id — fetch a single record with its latest revision
  app.get('/records/:id', async (request, reply) => {
    const db = createUserClient(request.jwt)

    const [recordResult, revResult] = await Promise.all([
      db.from('records').select('*').eq('id', request.params.id).is('deleted_at', null).maybeSingle(),
      db.from('record_revisions')
        .select('*')
        .eq('record_id', request.params.id)
        .order('revision_number', { ascending: false })
        .limit(1)
        .maybeSingle()
    ])

    // A failed read is a 500 and only a missing row is a 404; and a failed
    // revision read must not answer `latest_revision: null` (STEADY_2 item 1:
    // one of the five 404-on-error sites, and class D).
    if (recordResult.error) {
      request.log.error({ err: recordResult.error }, 'failed to read the record')
      return reply.code(500).send({ error: recordResult.error.message })
    }
    if (!recordResult.data) {
      return reply.code(404).send({ error: 'not found' })
    }
    if (revResult.error) {
      request.log.error({ err: revResult.error }, 'failed to read the record\'s latest revision')
      return reply.code(500).send({ error: revResult.error.message })
    }

    return { record: recordResult.data, latest_revision: revResult.data }
  })

  // ── GET /api/records/:id/pulse ─────────────────────────────────────────
  //
  // ── IT READS ONE TIMESTAMP NOW. Round 41 G2/G3 ────────────────────────
  //
  // The first version read `records.status` and the max revision number, and
  // that pair was a CLAIM about which events matter. It was wrong three times
  // in one feature: a transition writes no revision, the pulse's own response
  // was adopted as one, and approvals, raises and withdrawals touch neither.
  //
  // `record_freshness.freshness_at` is maintained by a trigger on the record and
  // on every satellite, so "did anything about this record change" is ONE
  // QUESTION WITH ONE SOURCE and cannot be blind to an event class again. That
  // is Verification 43 - read from the same source the enforcement writes -
  // applied to freshness.
  //
  // `status` STAYS in the response and is no longer part of the comparison: the
  // client needs to know WHICH stage to land on, which is a different question
  // from whether anything changed. The revision stays for the same reason - the
  // client holds one and a re-read has to agree with it.
  //
  // AND THIS ROUTE WRITES NOTHING, which is what keeps the self-adoption trap
  // shut by construction rather than by an exclusion somebody has to remember.
  //
  // F4, 2026-09-02. The cheapest possible answer to "has anything happened to
  // this record", for the background poll that keeps a second session current.
  //
  // TWO COLUMNS AND NOTHING ELSE, DELIBERATELY. The poll runs every few seconds
  // on an open record, so a full re-read here would be the poll's cost rather
  // than the change's: the whole design is that an unchanged record is nearly
  // free and only a CHANGED one pays for a re-render.
  //
  // `status` travels with the revision because a transition is exactly the
  // event this exists to notice, and the client needs to know the stage MOVED
  // rather than merely that a revision landed. Fetching the stage separately
  // would be a second request on the cheap path.
  //
  // RLS is the boundary, as everywhere: this runs as the user, so a record they
  // cannot read answers 404 rather than leaking that it changed.
  app.get('/records/:id/pulse', async (request, reply) => {
    const db = createUserClient(request.jwt)

    const [recordResult, revResult, freshResult] = await Promise.all([
      db.from('records').select('id, status').eq('id', request.params.id)
        .is('deleted_at', null).maybeSingle(),
      db.from('record_revisions').select('revision_number')
        .eq('record_id', request.params.id)
        .order('revision_number', { ascending: false }).limit(1).maybeSingle(),
      db.from('record_freshness').select('freshness_at')
        .eq('record_id', request.params.id).maybeSingle(),
    ])

    // Both errors checked. Verification 8: an unchecked read here would make
    // "no revisions" and "the query failed" the same answer, and the poll reads
    // that answer as "nothing has changed" - a staleness that looks like calm.
    if (recordResult.error) {
      request.log.error({ err: recordResult.error }, 'pulse: failed to read the record')
      return reply.code(500).send({ error: recordResult.error.message })
    }
    if (revResult.error) {
      request.log.error({ err: revResult.error }, 'pulse: failed to read the revision')
      return reply.code(500).send({ error: revResult.error.message })
    }
    if (freshResult.error) {
      request.log.error({ err: freshResult.error }, 'pulse: failed to read the freshness')
      return reply.code(500).send({ error: freshResult.error.message })
    }
    if (!recordResult.data) return reply.code(404).send({ error: 'not found' })

    return {
      id: recordResult.data.id,
      status: recordResult.data.status,
      revision_number: revResult.data?.revision_number ?? null,
      // Every record was backfilled a row, so a null here means the read found
      // nothing rather than "never touched". The client treats a null as "no
      // answer" and does not re-read on it, which is the same refusal-to-guess
      // the version comparison makes.
      freshness_at: freshResult.data?.freshness_at ?? null,
    }
  })

  // GET /api/records/:id/stage-approvals
  // Read-only view for the Stage & Approvals tab: every stage in the
  // record's lifecycle (not just the current one), with its dot state,
  // a plain-language exit-criteria list derived from stage_gate_rules
  // (both approval_obtained and document_status requirement rows), and
  // which approval_obtained tracks are already decided on the current
  // revision. This does not decide who may approve - it only shows what's
  // required and what's already true. The actual transition gate (does an
  // approval exist before allowing the stage to advance) already lives in
  // transitions.js; this endpoint is purely for display.
  app.get('/records/:id/stage-approvals', async (request, reply) => {
    const db = createUserClient(request.jwt)

    const { data: record, error: recordErr } = await db
      .from('records')
      .select('id, record_type, status, variant')
      .eq('id', request.params.id)
      .is('deleted_at', null)
      .maybeSingle()

    if (recordErr || !record) {
      return reply.code(404).send({ error: 'not found' })
    }

    let stageQuery = db
      .from('stage_definitions')
      .select('stage_name, sort_order, phase')
      .eq('record_type', record.record_type)
      .order('sort_order', { ascending: true })
    stageQuery = record.variant ? stageQuery.eq('variant', record.variant) : stageQuery.is('variant', null)

    let rulesQuery = db
      .from('stage_gate_rules')
      .select('from_stage, requirement_type, requirement_detail')
      .eq('record_type', record.record_type)
    rulesQuery = record.variant
      ? rulesQuery.or(`variant.is.null,variant.eq.${record.variant}`)
      : rulesQuery.is('variant', null)

    // `payload` joins the select for the version-scoped approval evaluator:
    // Round 41 decides supersession by comparing pricing, not revision numbers.
    // A failed read must not become revision 1, which reads every approval as
    // stale or current against the wrong number (STEADY_2 item 1, class C).
    const { data: revRow, error: revRowErr } = await db
      .from('record_revisions')
      .select('revision_number, payload')
      .eq('record_id', record.id)
      .order('revision_number', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (revRowErr) {
      request.log.error({ err: revRowErr }, 'failed to read the current revision for stage approvals')
      return reply.code(500).send({ error: revRowErr.message })
    }
    const currentRevision = revRow?.revision_number ?? 1

    const [stagesResult, rulesResult, approvalsResult] = await Promise.all([
      stageQuery,
      rulesQuery,
      // Round 7: NOT filtered by revision_number here. This panel covers
      // every stage at once, and whether a given approval counts depends on
      // its rule's scope - a stage-scoped rule matches on approvals.stage
      // and ignores the revision entirely. Filtering here would decide that
      // question before the rule is known, which is precisely the bug this
      // replaces: the panel filtered on revision while computeBlocking
      // honoured scope, so after any edit the gate stayed satisfied while
      // the panel showed the tracks un-ticked.
      db.from('approvals')
        .select('track, decision, approver_id, decided_at, stage, revision_number')
        .eq('record_id', record.id)
    ])

    if (stagesResult.error) return reply.code(500).send({ error: stagesResult.error.message })
    if (rulesResult.error) return reply.code(500).send({ error: rulesResult.error.message })
    if (approvalsResult.error) return reply.code(500).send({ error: approvalsResult.error.message })

    // Version-scoped tracks, loaded ONCE per track through the same loader
    // computeBlocking uses. This panel covers every stage of the record, and a
    // version-scoped answer is a property of the record rather than of a stage,
    // so one load serves them all.
    // ── A WORKFLOW TYPE'S PANEL READS THE REQUEST TOO ──────────────────────
    //
    // Round 41. The stage-approvals panel and computeBlocking disagreeing is a
    // defect that shipped once already, which is why this loads the same thing
    // the gate does rather than a second view of it.
    // ── EACH STAGE READS ITS OWN REQUEST. Round 41, sixth walk V8 ──────────
    //
    // THE DEFECT THIS REPLACES. This built ONE Set from the record's single OPEN
    // request and handed the same Set to every stage. On a record with no open
    // request the Set was empty, so every track on every stage read "waiting" -
    // including two stages whose approvals were sitting on closed requests. The
    // walk saw Solution Alignment on a record at Proposal showing Commercial,
    // Technical and Legal all undecided, on a record that could not have reached
    // Proposal without all three.
    //
    // Six approvals existed on that record, on two closed requests, and the
    // panel could see none of them. The pre-workflow rows were unreachable too:
    // approvalSatisfiesRule returns requestApprovals.has(track) for a workflow
    // type and never reaches the stage or revision branches, so both sources
    // were live and both were invisible.
    //
    // TWO QUESTIONS, ONE PANEL, and that is why the binding is per stage:
    //
    //   the CURRENT stage answers "what is outstanding NOW" -> the open request
    //   a PAST stage answers "what was decided THEN"        -> its own request
    //
    // APPROVED REQUESTS ONLY, for a past stage. A withdrawn request carried no
    // decision that stood, and a rejected one was superseded by the request that
    // followed it: this record's Proposal exit was rejected once and approved
    // afterwards, and showing the rejection would say a stage was refused when it
    // was subsequently passed. Most recent first, for the same reason.
    //
    // A STAGE WITH NO APPROVED REQUEST READS EMPTY, and that is correct rather
    // than a gap: it was never approved. A zero-track stage renders empty as it
    // always did, because it has no track rows at all.
    let requestApprovalsByStage = null
    if (usesWorkflow(record.record_type)) {
      // Neither read may fail into "nobody has approved" (STEADY_2 item 1,
      // class C; Verification 43: a wrong empty is a positive claim).
      const { data: reqs, error: reqsErr } = await db.from('transition_requests')
        .select('id, from_stage, status, kind, requested_at')
        .eq('record_id', record.id).eq('kind', 'transition')
        .order('requested_at', { ascending: false })
      if (reqsErr) {
        request.log.error({ err: reqsErr }, 'failed to read transition requests for stage approvals')
        return reply.code(500).send({ error: reqsErr.message })
      }
      const ids = (reqs ?? []).map((r) => r.id)
      const { data: allApprovals, error: allApprovalsErr } = ids.length
        ? await db.from('approvals').select('request_id, track, decision').in('request_id', ids)
        : { data: [], error: null }
      if (allApprovalsErr) {
        request.log.error({ err: allApprovalsErr }, 'failed to read approvals for stage approvals')
        return reply.code(500).send({ error: allApprovalsErr.message })
      }
      const byRequest = new Map()
      for (const a of allApprovals ?? []) {
        if (a.decision !== 'approved') continue
        if (!byRequest.has(a.request_id)) byRequest.set(a.request_id, new Set())
        byRequest.get(a.request_id).add(a.track)
      }
      requestApprovalsByStage = (stageName) => {
        const wanted = stageName === record.status ? 'open' : 'approved'
        const req = (reqs ?? []).find((r) => r.from_stage === stageName && r.status === wanted)
        return req ? (byRequest.get(req.id) ?? new Set()) : new Set()
      }
    }

    const versionApprovals = {}
    for (const track of new Set((rulesResult.data ?? [])
      .filter((r) => r.requirement_type === 'approval_obtained' && ruleScope(r) === VERSION_SCOPE)
      .map((r) => r.requirement_detail?.track)
      .filter(Boolean))) {
      const loaded = await loadVersionApproval(db, record.id, track, currentRevision, revRow?.payload)
      if (loaded.error) return reply.code(500).send({ error: loaded.error.message })
      versionApprovals[track] = loaded.versionApproval
    }

    const stages = stagesResult.data ?? []
    const rules = rulesResult.data ?? []
    const approvals = approvalsResult.data ?? []
    const currentIdx = stages.findIndex(s => s.stage_name === record.status)

    const result = stages.map((stage, idx) => {
      const state = currentIdx < 0 ? 'upcoming' : (idx < currentIdx ? 'completed' : idx === currentIdx ? 'current' : 'upcoming')
      const stageRules = rules.filter(r => r.from_stage === stage.stage_name)

      // payload_field_required/contact_role_linked (2026-08-15, Milestone
      // 4): added so Test Bed's Qualification gate (3 payload fields + 3
      // buyer-role links, no approval_obtained rows at all) shows real
      // criteria text here instead of "--" - without this, this display
      // endpoint would be nearly empty for the one stage Test Bed
      // actually has gate rules on today. Benefits Opportunity too, for
      // free, if it ever gains a payload_field_required-gated stage.
      const criteria = stageRules.map(r => {
        if (r.requirement_type === 'approval_obtained') {
          return `Requires an approved ${r.requirement_detail?.track} decision`
        }
        if (r.requirement_type === 'document_status') {
          return `Requires ${r.requirement_detail?.document} to be ${r.requirement_detail?.status}`
        }
        if (r.requirement_type === 'payload_field_required') {
          return `Requires ${r.requirement_detail?.field} to be set`
        }
        if (r.requirement_type === 'contact_role_linked') {
          return `Requires a Contact linked as ${r.requirement_detail?.role}`
        }
        return null
      }).filter(Boolean)

      // The signature is unchanged: the sixth argument is still one Set or
      // undefined. What changed is that the caller computes it per stage rather
      // than once for the record.
      const tracks = buildStageTracks(
        stageRules, approvals, stage.stage_name, currentRevision, versionApprovals,
        requestApprovalsByStage ? requestApprovalsByStage(stage.stage_name) : undefined)

      return { stage_name: stage.stage_name, sort_order: stage.sort_order, phase: stage.phase, state, criteria, tracks }
    })

    return result
  })

  // GET /api/records/:id/history
  //
  // Round 18 Phase 4. THE ONLY read of audit_log anywhere in this system.
  // Every other reference to that table is an insert, so "reads it once" is
  // structural here rather than a convention to keep: there is one query, in
  // one place, and any second consumer calls this route.
  //
  // READ-ONLY BY CONSTRUCTION. audit_log has no UPDATE or DELETE policy at
  // all, deny-by-default since the initial schema, so there is no write to
  // expose even if something wanted to. This route selects and returns.
  //
  // RAW, DELIBERATELY. `action` and `detail` are returned exactly as stored,
  // and `actor_id` as the uuid it is. Round 18 Phase 4 ships without
  // vocabulary work on purpose: what each action should say to a person is
  // the expensive judgement, and it is better made looking at real entries
  // than guessed at beforehand.
  //
  // Ordered newest first, which is the only display decision taken here and
  // is the same direction notes already use.
  app.get('/records/:id/history', async (request, reply) => {
    const db = createUserClient(request.jwt)

    const { data: record, error: recordErr } = await db
      .from('records')
      .select('id')
      .eq('id', request.params.id)
      .is('deleted_at', null)
      .maybeSingle()
    if (recordErr) return reply.code(500).send({ error: recordErr.message })
    if (!record) return reply.code(404).send({ error: 'not found' })

    const { data: entries, error } = await db
      .from('audit_log')
      .select('id, action, actor_id, timestamp, detail')
      .eq('record_id', request.params.id)
      .order('timestamp', { ascending: false })

    if (error) {
      request.log.error({ err: error }, 'failed to read record history')
      return reply.code(500).send({ error: error.message })
    }
    return reply.send({ entries: entries ?? [] })
  })

  // GET /api/records/:id/exit-criteria (Round 5 Phase 5, 2026-08-17)
  // Read-only, for the Exit Criteria panel: what's still outstanding to
  // exit a given stage (i.e. the blocking[] a real transition attempt
  // from that stage would return), computed via the exact same
  // computeBlocking() transitions.js itself uses - never performs the
  // transition, this never writes to records.status, purely a read. The
  // brief's own instruction: reuse the existing gate-check logic, don't
  // build a second, separate criteria-computation path (unlike
  // stage-approvals above, which pre-dates this and re-derives its own
  // plain-language criteria text independently - not touched here,
  // Round 5 Phase 7 removed its only caller on the Test Bed side).
  //
  // ?stage= (Round 6 Phase 3, 2026-08-17): optional override for which
  // stage to compute exit criteria FROM - each of Test Bed's 8 stage
  // tabs now shows its own outstanding requirements for that specific
  // stage, not just the record's real current one. Defaults to
  // record.status when omitted, reproducing the exact original
  // behaviour for any caller that doesn't pass it (the same
  // generalization shape GET /test-beds/:id/document-requirements?stage=
  // already established in Round 5 Phase 7). The actual field/approval/
  // document checks inside computeBlocking() still run against the
  // record's real, current payload and revision regardless of which
  // stage was requested - only which stage_gate_rules rows get looked up
  // changes, not what data they're checked against.
  app.get('/records/:id/exit-criteria', async (request, reply) => {
    const db = createUserClient(request.jwt)

    const { data: record, error: recordErr } = await db
      .from('records')
      .select(GATE_RECORD_SELECT)
      .eq('id', request.params.id)
      .is('deleted_at', null)
      .maybeSingle()

    if (recordErr || !record) {
      return reply.code(404).send({ error: 'not found' })
    }

    let stageQuery = db
      .from('stage_definitions')
      .select('stage_name, sort_order, is_terminal')
      .eq('record_type', record.record_type)
      .order('sort_order', { ascending: true })
    stageQuery = record.variant ? stageQuery.eq('variant', record.variant) : stageQuery.is('variant', null)

    const { data: stages, error: stagesErr } = await stageQuery
    if (stagesErr) return reply.code(500).send({ error: stagesErr.message })

    const fromStage = request.query.stage || record.status
    const currentIdx = (stages ?? []).findIndex(s => s.stage_name === fromStage)

    // Round 20 Phase 2: a record already in a terminal stage is heading
    // nowhere, so it has no exit criteria.
    //
    // The property that matters here is the stage the record is IN, not
    // the one it would move to. Closed Won sorts last and is the genuine
    // next stage after Negotiating, so it must keep being offered. Closed
    // Lost sorts to position 0, ahead of Qualification, so a lost deal's
    // currentIdx is 0 and stages[currentIdx + 1] is Qualification: without
    // this, the exit-criteria panel on a lost deal would list what is
    // needed to qualify it.
    //
    // is_terminal defaults false, so every stage that predates this column
    // behaves exactly as it did.
    const currentRow = currentIdx >= 0 ? stages[currentIdx] : undefined
    const nextStage = currentIdx >= 0 && !currentRow?.is_terminal
      ? stages[currentIdx + 1]
      : undefined

    if (!nextStage) {
      // Either the requested stage isn't in this record type's own
      // stage list at all (data issue, shouldn't happen given the
      // invariant transitions.js already enforces), or it's genuinely
      // the final stage already - either way, nothing to exit toward,
      // an empty, honest list rather than a fabricated one.
      return { from_stage: fromStage, to_stage: null, blocking: [], requirements: [] }
    }

    // A failed read must not evaluate the gate against revision 1 and no
    // payload (STEADY_2 item 1, class C).
    const { data: revRow, error: revRowErr } = await db
      .from('record_revisions')
      .select('revision_number, payload')
      .eq('record_id', record.id)
      .order('revision_number', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (revRowErr) {
      request.log.error({ err: revRowErr }, 'failed to read the current revision for exit criteria')
      return reply.code(500).send({ error: revRowErr.message })
    }
    const currentRevision = revRow?.revision_number ?? 1

    const { requirements, blocking, error: blockingErr } = await computeBlocking(db, record, fromStage, nextStage.stage_name, currentRevision, revRow?.payload)
    if (blockingErr) {
      request.log.error({ err: blockingErr }, 'failed to compute exit criteria')
      return reply.code(500).send({ error: blockingErr.message })
    }

    // Round 9 Phase 3.1: `requirements` is every criterion for this
    // transition with its `met` flag, which is what the tick list needs.
    // `blocking` is the unmet subset and is returned UNCHANGED, so the
    // two existing consumers (renderTbStageExitCriteria in
    // test-bed-detail.js and the chevron hover popup in app.js, both of
    // which read only to_stage and blocking[].message) keep working
    // without modification. The change is purely additive.
    return { from_stage: fromStage, to_stage: nextStage.stage_name, blocking, requirements }
  })
}
