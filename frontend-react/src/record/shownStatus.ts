// ── TIDY_1 K12 FIX: ONE READER OF THE RECORD'S STATUS ─────────────────────
//
// John's rulings on the K12 merged-gate red, 2026-11-30, item 3: the Closed
// Won lock reads the same status source as the won banner, one reader, held,
// as shownMethod.ts holds the pricing method.
//
// THE FINDING IT FIXES, measured (.verify/tidy-1/close3/). The won banner read
// the status from the shell's load (the record handed to the Term quote tab).
// The pricing method switch's lock read the Reference panel's OWN copy, which
// refreshes only through a second GET that nothing waits for. In 1 of 20 runs
// of K12's own path, that GET landed 669ms after the view was revealed, and a
// person on the Reference tab saw the switch ENABLED on a Closed Won record
// for 636ms. The server refuses the change (409), so nothing is lost; the
// screen offers a click the record cannot take.
//
// HELD BY FRESHNESS, THEN REVISION, AND THAT IS A DEPARTURE FROM THE RULING'S
// WORDS, recorded rather than taken quietly. The ruling says "held by
// revision". A stage change does not append a revision:
// raise_transition_request sets `records.status` and `updated_at` and nothing
// else, so a load from before a win and a load after it carry the SAME
// revision, and a rule keyed on revision alone could not tell them apart. The
// record GET also answers `freshness_at`, which the freshness triggers bump on
// every transition request, revision and approval. That stamp moves with a
// win, so it orders the loads; the revision breaks a tie.
//
// THE LATER LOAD WINS; AN EARLIER ONE IS NOT SHOWN. By the load's stamp
// against the one held:
//   - EARLIER: a load sent before the change it is racing. Not shown; logged.
//   - LATER: shown.
//   - THE SAME: shown if it agrees. A disagreement at one stamp cannot come
//     from one transaction; it is logged as a warning and the later arrival is
//     shown, because holding a status that the record may have left would be
//     the stale lock this module exists to remove.
//
// HELD PER RECORD, in a map: K10d's lesson, a single slot answers for the next
// record until its own load lands.

interface Held { status: string, at: number | null, revision: number | null }

const held = new Map<string, Held>()
let version = 0
const subs = new Set<() => void>()
const emit = () => { version++; for (const f of subs) f() }
const int = (v: unknown): number | null => (Number.isInteger(v) ? v as number : null)
const stamp = (v: unknown): number | null => {
  if (typeof v !== 'string' || !v) return null
  const t = Date.parse(v)
  return Number.isFinite(t) ? t : null
}

export const subscribeShownStatus = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const shownStatusVersion = () => version

/** The status to show for record `id`. `own` is used only when nothing is held for it. */
export function shownStatus(id: string, own: string | null | undefined): string | null {
  return held.get(id)?.status ?? own ?? null
}

/** -1, 0 or 1: the load's place against the held one. Unknown parts do not order. */
function order(load: Held, have: Held): number {
  if (load.at !== null && have.at !== null && load.at !== have.at) return load.at < have.at ? -1 : 1
  if (load.revision !== null && have.revision !== null && load.revision !== have.revision) return load.revision < have.revision ? -1 : 1
  return 0
}

/** A load of record `id` arrived carrying `status` at `freshnessAt` and `revision`. Returns the status to show. */
export function reconcileStatusLoad(id: string, status: string | null | undefined, freshnessAt: unknown, revision: unknown): string | null {
  if (typeof status !== 'string' || !status) return shownStatus(id, null)
  const load: Held = { status, at: stamp(freshnessAt), revision: int(revision) }
  const have = held.get(id)
  if (!have) { held.set(id, load); emit(); return status }
  const o = order(load, have)
  if (o < 0) {
    if (status !== have.status) console.info(`[record-status] a stale load (${status}) arrived after the one held (${have.status}); not shown`)
    return have.status
  }
  if (o === 0 && status !== have.status) console.warn(`[record-status] two loads at one stamp disagree (${have.status}, then ${status}); showing the later`)
  if (status === have.status && have.at === load.at && have.revision === load.revision) return status
  held.set(id, load); emit()
  return status
}

/** Tests only: forget everything held. */
export function resetShownStatus(): void { held.clear(); emit() }
