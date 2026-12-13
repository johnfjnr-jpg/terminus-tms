import { useCallback, useEffect, useRef, useState } from 'react'
import { VersionCard } from './VersionCard'
import { useShell } from '../ShellContext'
import type { AskReporter } from './VersionCard'
import type { DealVersion, PendingApproval } from './model'
import { versionLabel } from './model'
import { scheduleReconciliation, refusalStatement } from '../../../src/lib/milestone-schedule.js'
import { resolveRates, frozenRates } from '../../../src/lib/rate-resolution.js'

// ── THE VERSION CARD'S DATA AND ACTIONS ──────────────────────────────────
//
// Round 4 Phase 2. The card renders; this fetches, writes, and talks to the
// seam. The split is deliberate: every behaviour Phase 0 enumerated is testable
// against the card with no network, and the writes are testable here.
//
// THE SEAM IS THE INTERFACE, EVEN REACT TO REACT. This host consumes whatever
// seam it is handed and never reaches around it into the form, because the
// form's one-line revert hands this card a VANILLA adapter and the card must
// work against both. That is the round's governing constraint.

export interface VersionSeam {
  freezeCurrentState(): Promise<{
    payload: Record<string, unknown>
    contractorMilestones: unknown[]
    catalogRates: Record<string, unknown>
  }>
  hasUnsavedChanges(): boolean
  readContractorMilestones(): unknown[]
  populateForm(payload: Record<string, unknown>): void
  recompute(): unknown
}

interface Api {
  (method: string, path: string, body?: unknown):
  Promise<{ ok: boolean, status?: number, data?: unknown }>
}

declare global {
  interface Window {
    getOppLoadedRevision?: () => number | null
    openDiscardConfirm?: (onDiscard: () => void) => void
    oppPendingPricingApproval?: () => PendingApproval | null
    oppVersionGateApplies?: () => boolean
    requestPricingApproval?: (id: string, label: string, reporter?: AskReporter) => void
    oppCurrentVersionRejection?: () => unknown
    oppRefreshVersionActions?: () => void
  }
}

export function VersionCardHost({ opportunityId, seam, api, registerReload, won = false }: {
  opportunityId: string
  /** W (TQ_RESTORE): a Closed Won deal, where Restore is not offered. */
  won?: boolean
  seam: VersionSeam
  api: Api
  /**
   * Hands the list's own reload to whoever mounted this, so an init for a
   * record already on screen can refresh WITHOUT re-rendering the tree.
   *
   * A prop rather than a window global on purpose: the shell surface is
   * exactly four names and this is not one of them. It is also not the same
   * thing as `oppRefreshVersionActions`, which re-reads what is already held
   * and never refetches - in this card and in the vanilla alike.
   */
  registerReload?: (reload: () => void) => void
}) {
  const shell = useShell()
  const [versions, setVersions] = useState<DealVersion[]>([])
  // A render tick, so the two outward feeds can force a re-read the way the
  // vanilla's `renderVersionList()` did.
  const [, bump] = useState(0)
  const latest = useRef<DealVersion[]>([])
  latest.current = versions

  const load = useCallback(async () => {
    const r = await api('GET', `/api/opportunities/${opportunityId}/deal-sheet-versions`)
    setVersions(r.ok && Array.isArray(r.data) ? r.data as DealVersion[] : [])
  }, [api, opportunityId])

  useEffect(() => { void load() }, [load])
  useEffect(() => { registerReload?.(() => { void load() }) }, [registerReload, load])

  // ── THE TWO OUTWARD FEEDS, with the vanilla's semantics exactly ────────
  //
  // app.js calls both at moments IT chooses and never caches the answer, and it
  // says why at each site: the versions load after the rejection banner first
  // runs, and this card renders before stage-approvals resolve.
  useEffect(() => {
    window.oppCurrentVersionRejection = () => {
      const issued = (latest.current ?? []).filter((v) => v.status === 'issued')
      if (!issued.length) return null
      const current = issued[0]
      if (current?.approval?.state !== 'rejected') return null
      return {
        label: versionLabel(current),
        decidedAt: current.approval.decidedAt ?? null,
        revision: current.approval.revisionApproved ?? null,
      }
    }
    window.oppRefreshVersionActions = () => bump((n) => n + 1)
    return () => {
      delete window.oppCurrentVersionRejection
      delete window.oppRefreshVersionActions
    }
  }, [])

  const onSave = async (reason: string) => {
    // THE REFUSALS RUN BEFORE THE FREEZE, so a refused version writes nothing.
    // That is why the base comes from recompute() and not from the freeze: the
    // freeze SAVES, and refusing must not.
    const rec = scheduleReconciliation(
      seam.readContractorMilestones() as { usd?: number }[],
      Number((seam.recompute() as { lumpSumCost?: number })?.lumpSumCost ?? 0),
    ) as { hasSchedule: boolean, issuable: boolean, reconciles: boolean, incompleteStatement: string }
    if (rec.hasSchedule && !rec.issuable) throw new Error(rec.incompleteStatement)
    if (rec.hasSchedule && !rec.reconciles) {
      throw new Error(refusalStatement(rec, 'The contractor payment schedule') as string)
    }

    const alsoSaved = seam.hasUnsavedChanges()
    let frozen
    try {
      frozen = await seam.freezeCurrentState()
    } catch {
      throw new Error('The pricing could not be saved, so no version was taken.')
    }
    const pricedWith = frozenRates(resolveRates(frozen.payload, frozen.catalogRates))
    const r = await api('POST', `/api/opportunities/${opportunityId}/deal-sheet-versions`, {
      inputs: frozen.payload, reason, rates: pricedWith,
      expected_revision: window.getOppLoadedRevision?.() ?? null,
    })
    if (!r.ok) {
      const detail = (r.data as { error?: string } | undefined)?.error ?? 'The version could not be saved.'
      throw new Error(alsoSaved
        ? `Your pricing was saved, but the version was not taken: ${detail} Try taking the version again.`
        : detail)
    }
    await load()
  }

  const onIssue = async () => {
    const issued = latest.current.find((v) => v.status === 'issued')
    const highest = issued?.major ?? 0
    const draft = latest.current.find((v) => v.status === 'draft' && v.major === highest)
    if (!draft) return
    // ── THE REFUSAL IS READ, WHICH IT WAS NOT ─────────────────────────────
    //
    // This fired the POST and ignored the answer, so the route's next-version
    // rule and its no-delta refusal both died here: a 409 reloaded the list and
    // looked exactly like a successful issue that had changed nothing.
    //
    // It throws rather than returning a flag because that is the contract
    // `onSave` already has with this card, and the card renders whatever it
    // catches.
    const r = await api('POST', `/api/deal-sheet-versions/${draft.id}/issue`)
    if (!r.ok) {
      const said = (r.data as { error?: string } | undefined)?.error
      throw new Error(said || 'The version could not be submitted for approval.')
    }
    await load()
  }

  const onRestore = async (versionId: string) => {
    const go = async () => {
      const r = await api('POST', `/api/deal-sheet-versions/${versionId}/restore`)
      // TQ_RESTORE L6: a refusal SAYS WHY. This returned silently, so a route
      // refusal looked exactly like a Restore that had not been clicked.
      if (!r.ok) throw new Error((r.data as { error?: string } | undefined)?.error ?? 'That version could not be restored.')
      const data = r.data as { inputs?: Record<string, unknown>, kind?: string, label?: string }
      // TERM_QUOTES P1: one sequence holds both kinds. A term version's inputs
      // are a quote, not a Commercials form, so they are never poured into it.
      // L2 keeps term rows off this card; the refusal stays for any caller.
      if (data.kind === 'term_quote') {
        throw new Error(`${data.label ?? 'That version'} is a term quote version, so it cannot be restored into Custom pricing.`)
      }
      seam.populateForm(data.inputs ?? {})
      seam.recompute()
    }
    // RESTORE REFUSES-OR-DISCARDS rather than forcing a save first, and it asks
    // through the same discard dialogue the rest of the application uses.
    // L6: the restore after the dialogue is the card's promise too, so its
    // refusal reaches the feedback line rather than an unawaited throw (Phase 0
    // P5 measured that throw as an uncaught page error and nothing on screen).
    // Keep editing leaves the promise unsettled, which is "nothing happened".
    if (seam.hasUnsavedChanges()) {
      return new Promise<void>((resolve, reject) => { window.openDiscardConfirm?.(() => { go().then(resolve, reject) }) })
    }
    await go()
  }

  return (
    <VersionCard
      versions={versions}
      pending={window.oppPendingPricingApproval?.() ?? null}
      gateApplies={window.oppVersionGateApplies?.() !== false}
      onSave={onSave}
      onIssue={onIssue}
      // H1: through the shell's declared navigate service rather than a window
      // global, which is how this tree reaches the rest of the application.
      onOpenApproval={() => { shell.navigate('opportunity-approval', opportunityId) }}
      // STEADY_1 item 2: the door, read from the same function the sweep asks.
      canEdit={shell.canEditFields()}
      onRestore={onRestore}
      canRestore={!won}
      onAsk={(id, label, reporter) => window.requestPricingApproval?.(id, label, reporter)} />
  )
}
