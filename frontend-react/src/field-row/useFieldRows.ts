import { useCallback, useMemo, useRef, useState } from 'react'
import { useShell } from '../ShellContext'
import type { FieldDescriptor, FieldRowsController } from './types'

// ── THE SURFACE'S STATE, AND THE ONE DOOR ────────────────────────────────
//
// Behaviour 1: dirty is COMPUTED. Only the draft is stored; the original is
// read from the descriptor. That is a stronger reading of the contract than
// holding both, and it is deliberate:
//
//   - `draft !== orig` cannot go stale, because there is no second copy of
//     orig to drift from the record (Verification 20).
//   - if the record reloads while a row is open and the new value happens to
//     equal what the person typed, the field goes CLEAN. Under a stored orig
//     it would stay dirty against a value nobody holds any more. Behaviour 1
//     taken seriously produces the better answer on its own.
//
// The contract is silent on reload entirely; this is FINDING 5 in the report.
//
// Behaviour 6: the drafts live HERE, at the surface, because the bar
// aggregates across all of them and a row that owned its draft could not be
// counted by anything above it.
/**
 * A4, Leads round: `subject` IDENTIFIES WHAT IS BEING EDITED, AND CHANGING IT
 * DROPS EVERY DRAFT.
 *
 * THE ONE GENUINE MIGRATION REGRESSION OF THE SIX. The vanilla reset its edit
 * state on every load - `cdEdits = {}` inside `loadContactDetail`, and its own
 * comment at contact-detail.js:720 says so. React holds drafts in state, and
 * `main.tsx` RE-RENDERS one root per navigation rather than mounting a new
 * one, so nothing ever cleared them.
 *
 * Measured on the live screen before this was written: type into a lead,
 * navigate to the list, come back, and the field still reads EDITED NOT SAVED
 * with the bar showing 1 change. Somebody else's unsaved words, waiting on a
 * record they were not typed into.
 *
 * `subject` is OPTIONAL so the other three surfaces are unchanged until they
 * pass one. It is a reset key, not an identity the hook reasons about: the
 * hook only asks whether it DIFFERS from last render.
 */
export function useFieldRows(fields: FieldDescriptor[], subject?: string | null): FieldRowsController {
  const shell = useShell()
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [open, setOpen] = useState<Record<string, boolean>>({})

  // DURING RENDER, not in an effect, and the difference is the whole point. An
  // effect runs AFTER the first paint, so the new record would render once
  // carrying the old record's drafts - which is the defect, briefly, on every
  // navigation. React supports this exact pattern for derived-from-props state
  // and it is why the ref is compared here rather than in useEffect.
  const lastSubject = useRef<string | null | undefined>(subject)
  if (subject !== lastSubject.current) {
    lastSubject.current = subject
    if (Object.keys(drafts).length) setDrafts({})
    if (Object.keys(open).length) setOpen({})
  }

  // The descriptors, addressable by name. A name that is not here is not a
  // field on this surface, and every mutator below refuses it rather than
  // creating a draft for a field that does not exist.
  const byName = useMemo(() => {
    const m = new Map<string, FieldDescriptor>()
    for (const f of fields) m.set(f.name, f)
    return m
  }, [fields])

  // Read through a ref so the callbacks below do not have to be rebuilt when a
  // descriptor's value changes, while still seeing the current one.
  const latest = useRef(byName)
  latest.current = byName

  // ── A DRAFT THAT WAS SAVED IS NOT AN EDIT. TIDY_1, found by the probe ────
  //
  // A draft stays in the store after its save, where it equals the new
  // original and reads clean. When ANOTHER writer then moves the original (the
  // Term quote tab writes `duration` since CT1; another person; a script), that
  // old draft reappeared as "1 change", and the next Save wrote it back over
  // the other writer's value, silently. So when a field's original moves, a
  // draft that still equals the PREVIOUS original is dropped: it was never the
  // person's change, it was the value they had already saved. A draft that
  // differs from the previous original IS an unsaved edit and is kept.
  //
  // In render, like the subject reset above, so the first paint after the move
  // is already right; the update is functional and re-checks its condition.
  const prevOrig = useRef<Map<string, string> | null>(null)
  if (prevOrig.current) {
    const stale: [string, string][] = []
    for (const f of fields) {
      const before = prevOrig.current.get(f.name)
      if (before !== undefined && before !== f.value && drafts[f.name] === before) stale.push([f.name, before])
    }
    if (stale.length) {
      setDrafts((d) => {
        const next = { ...d }
        for (const [n, before] of stale) if (next[n] === before) delete next[n]
        return next
      })
    }
  }
  prevOrig.current = new Map(fields.map((f) => [f.name, f.value]))

  const origOf = useCallback((name: string) => latest.current.get(name)?.value ?? '', [])
  const valueOf = useCallback(
    (name: string) => (name in drafts ? drafts[name] : origOf(name)), [drafts, origOf])
  const isDirty = useCallback((name: string) => valueOf(name) !== origOf(name), [valueOf, origOf])

  const dirtyNames = useMemo(
    () => fields.filter((f) => !f.readOnly)
      .map((f) => f.name)
      .filter((n) => (n in drafts ? drafts[n] : origOf(n)) !== origOf(n)),
    [fields, drafts, origOf])

  const changes = useMemo(() => {
    const out: Record<string, string> = {}
    for (const n of dirtyNames) out[n] = drafts[n]
    return out
  }, [dirtyNames, drafts])

  // ── THE DOOR ───────────────────────────────────────────────────────────
  //
  // ONE hook, consulted by the click handler AND the keydown handler, because
  // the defect the contract records is exactly a row that refused the mouse and
  // stayed operable by keyboard.
  //
  // The guard is CALLED HERE, at entry, on every attempt. Not read at render,
  // not captured in a memo, not turned into a prop: the contract's own note is
  // that the door covers every field that exists AND every field added later,
  // with no timing dependency, and a value captured at render has one.
  const requestOpen = useCallback((name: string, seedChar?: string): boolean => {
    const field = latest.current.get(name)
    if (!field || field.readOnly) return false
    if (!shell.canEditFields()) return false

    setOpen((o) => ({ ...o, [name]: true }))
    // Behaviour 4: the seed character is KEPT. A row that opens on a keystroke
    // and drops it has lost a behaviour nobody reports and everybody feels.
    if (seedChar) setDrafts((d) => ({ ...d, [name]: seedChar }))
    return true
  }, [shell])

  /**
   * ── A12: THE DOOR'S ANSWER, FOR THE TAB STOP ONLY ───────────────────
   *
   * Read at render, which every other use of the door deliberately is not.
   * The contract's note is that the door has no timing dependency and a value
   * captured at render would reintroduce one - and that is still true of
   * OPENING, which goes on asking `requestOpen` at every attempt.
   *
   * A TAB STOP IS A DIFFERENT QUESTION. It is a property of the rendered
   * document rather than of an attempt, so it has to be answered while
   * rendering or not at all. A door that opens after the mount is honoured for
   * editing on the next attempt and for the tab order on the next render,
   * which is what a re-render already is.
   */
  const canEdit = shell.canEditFields()

  const close = useCallback((name: string) => {
    // CLOSING IS NOT DISCARDING. The draft survives, so the bar still counts it
    // and a save still sends it. Behaviour 5 says discard is not close; this is
    // the same sentence read from the other end.
    setOpen((o) => ({ ...o, [name]: false }))
  }, [])

  const setDraft = useCallback((name: string, value: string) => {
    if (!latest.current.has(name)) return
    setDrafts((d) => ({ ...d, [name]: value }))
  }, [])

  // Behaviour 5. Deleting the draft IS restoring the original, because the
  // input renders `draft ?? orig`. The row stays OPEN: the contract says
  // discard is not close, and a discard that also closed would be one.
  const discard = useCallback((name: string) => {
    setDrafts((d) => {
      if (!(name in d)) return d
      const next = { ...d }
      delete next[name]
      return next
    })
  }, [])

  const discardAll = useCallback(() => { setDrafts({}) }, [])

  return {
    fields,
    dirtyNames,
    dirtyCount: dirtyNames.length,
    changes,
    isOpen: (name) => !!open[name],
    isDirty,
    valueOf,
    requestOpen,
    canEdit,
    close,
    setDraft,
    discard,
    discardAll,
  }
}
