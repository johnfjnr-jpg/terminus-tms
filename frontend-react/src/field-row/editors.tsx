import { useEffect, useId, useState } from 'react'
import type { RefObject } from 'react'
import type { FieldDescriptor, LookupOption } from './types'
import { typeAheadOrder, startsWithQuery } from '../../../src/lib/type-ahead.js'

// ── THE EDITOR SLOT ──────────────────────────────────────────────────────
//
// Migration Round 2, ruled at the Phase 0 close as route 3. This is the
// IMPLEMENTATION of the contract's own sentence rather than a departure from
// it:
//
//   "Field-specific editors. Dates, staff pickers, currency and the numeric
//    guard are per-field concerns LAYERED ON the row, not part of it."
//
// THE ROW KEEPS EVERYTHING THE CONTRACT MADE IT RESPONSIBLE FOR: draft state,
// the ownership door, dirty, the tab stop, the keydown opener, the seed
// character, discard, and the visibility swap. An editor receives a value and
// a way to report a new one, and that is all it can reach.
//
// WHAT AN EDITOR STRUCTURALLY CANNOT DO, and each is asserted:
//   - bypass the door. It is only ever mounted inside the row's edit half, and
//     the row opens that half through requestOpen. An editor has no reference
//     to the controller and cannot open anything.
//   - own dirty. It gets `value` and `onChange`. It cannot read `orig`, cannot
//     see other fields, and cannot compute or set a dirty flag.
//   - be operated while the row is closed. The edit half carries `hidden`, and
//     a hidden subtree is out of the tab order by specification.
//
// Text and select are the first two. Dates and currency arrive in Round 3
// without another refactor, which is why this cost less than a sibling
// component even though it is more work today.
export interface FieldEditorProps {
  field: FieldDescriptor
  /** The draft if there is one, else the original. The row decides which. */
  value: string
  /** Report a candidate value. The row applies its own guard before storing. */
  onChange(next: string): void
  /**
   * Escape. SUPERSEDED 2026-09-11 (A3/R3): the row REVERTS the field to its
   * last saved value and then closes. The previous contract - "the row closes;
   * it does NOT discard" - was a deliberate decision and is superseded in
   * writing at MIGRATION_FIELD_ROW_CONTRACT.md, not merely overwritten here.
   *
   * The editor still just REPORTS the key. What Escape MEANS is the row's to
   * decide, which is why this rebinding needed one change and not five.
   */
  onRequestClose(): void
  /**
   * R-K, walk 3, 2026-09-19. COMMIT AND MOVE.
   *
   * `+1` is "commit this field and open the next one", `-1` the same upward.
   * The editor REPORTS the intent and nothing else, exactly as it does for
   * Escape: which field is next, whether there is one, and what a panel even
   * is are all the row's to answer. An editor cannot see another field.
   *
   * COMMIT MEANS THE DRAFT, NOT THE RECORD. No editor and no row fires a
   * record-wide save; the bar remains the only thing that does.
   */
  onRequestMove(delta: -1 | 1): void
  /** The row focuses this on the open transition. */
  focusRef: RefObject<HTMLElement | null>
  testId: string
}

export type FieldEditor = (props: FieldEditorProps) => React.ReactElement

// ── WHICH KEYS THE EDITOR KEEPS FOR ITSELF ───────────────────────────────
//
// R-K rules that Enter and the vertical arrows commit and move. Applied to
// every editor alike that is wrong in three of five cases, and each one costs
// a capability the control exists to provide:
//
//   - Enter in a TEXTAREA is a newline. Taking it means the summary field can
//     never hold a second line.
//   - arrows in a SELECT choose the option. Taking them means a select cannot
//     be operated by keyboard at all, which is the whole of A12's point about
//     a control that invites the keyboard and then refuses it.
//   - arrows in a DATE input step the focused segment, same reasoning.
//
// So the property is DECLARED PER EDITOR KIND, in one table, and a new editor
// answers the question by joining it rather than by being named in a
// condition - the lesson TAKES_SEED below already records (Verification 37: a
// rule naming a mechanism polices the mechanism).
const EDITOR_KEYS: Record<string, { enter: boolean; arrows: boolean }> = {
  text: { enter: true, arrows: true },
  textarea: { enter: false, arrows: false },
  select: { enter: true, arrows: false },
  date: { enter: true, arrows: false },
  checkbox: { enter: true, arrows: true },
  // TIDY_1 CR1: the combobox keeps Enter (pick) and the arrows (move in the
  // list) for itself, and handles its own keys; listed here so the table
  // answers for every kind.
  combobox: { enter: false, arrows: false },
}

function kindOf(field: FieldDescriptor): string {
  return field.editor ?? (field.options ? 'select' : 'text')
}

/**
 * ONE KEY HANDLER FOR ALL FIVE EDITORS.
 *
 * Escape lived in five copies of the same line before this, which is five
 * readers of one decision (Verification 20) and the reason R-K would otherwise
 * have been a five-place change. The editors' own header says it: "the editor
 * still just REPORTS the key", and reporting it is now done in one place.
 */
export function editorKeyDown(
  field: FieldDescriptor,
  { onRequestClose, onRequestMove }: Pick<FieldEditorProps, 'onRequestClose' | 'onRequestMove'>,
) {
  const keys = EDITOR_KEYS[kindOf(field)] ?? { enter: true, arrows: true }
  return (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); onRequestClose(); return }
    // A modified Enter or arrow is somebody reaching for the browser or the
    // control, not for the next field.
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
    if (e.key === 'Enter' && keys.enter) { e.preventDefault(); onRequestMove(1); return }
    if (!keys.arrows) return
    if (e.key === 'ArrowDown') { e.preventDefault(); onRequestMove(1); return }
    if (e.key === 'ArrowUp') { e.preventDefault(); onRequestMove(-1) }
  }
}

// ── THE KEYSTROKE GUARD, KEYED ON inputMode ──────────────────────────────
//
// Unchanged from Round 1 and deliberately still keyed on what the field
// DECLARES rather than on a list of field names: the finding behind it was
// that a per-field guard is a to-do list to be completed again on every new
// field.
const ALLOWED: Partial<Record<string, RegExp>> = {
  numeric: /^-?\d*$/,
  decimal: /^-?\d*\.?\d*$/,
}

export function acceptsValue(inputMode: string | undefined, value: string): boolean {
  const rule = inputMode ? ALLOWED[inputMode] : undefined
  return rule ? rule.test(value) : true
}

export function TextEditor({ field, value, onChange, onRequestClose, onRequestMove, focusRef, testId }: FieldEditorProps) {
  return (
    <input
      ref={focusRef as RefObject<HTMLInputElement | null>}
      data-testid={testId}
      value={value}
      inputMode={field.inputMode}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={editorKeyDown(field, { onRequestClose, onRequestMove })}
    />
  )
}

// ── A2, 2026-09-06: showPicker, PORTED ──────────────────────────────────
//
// `window.revealFieldControl` calls `input.showPicker()` for a select or a
// date input when the open came from a user gesture. It appears nowhere in the
// React tree, so the select editor has been diverging silently since Round 2
// and a date editor would have inherited that.
//
// Never rethrow: NotAllowedError (no user activation) or InvalidStateError
// (detached) must leave the field open and usable, which is the vanilla's own
// recorded floor. Focus is already set by the row.
function offerPicker(el: HTMLElement | null): void {
  const withPicker = el as (HTMLElement & { showPicker?: () => void }) | null
  if (typeof withPicker?.showPicker !== 'function') return
  try { withPicker.showPicker() } catch { /* the field is open and usable */ }
}

// ── A8 AND A9, 2026-09-07: OPTIONS AS PAIRS, RESOLVED ONCE ───────────────
//
// `normaliseOptions` is the single place a declared list becomes pairs, and
// `displayValueFor` is the single place an id becomes readable. Both halves of
// the row go through them, which is the point: the vanilla reads its industry
// cache TWICE in adjacent lines, once to label the display and once to build
// the options, and that is Verification 20 at its smallest scale.
export function normaliseOptions(options: FieldDescriptor['options']): LookupOption[] {
  return (options ?? []).map((o) => (typeof o === 'string' ? { id: o, name: o } : o))
}

/**
 * A9. What the DISPLAY half shows for a stored value.
 *
 * A10: an id absent from the list falls back to the id itself rather than to
 * nothing. A blank display for a value the record holds reads as "not
 * recorded", and the next save would write that erasure down.
 */
export function displayValueFor(field: FieldDescriptor): string {
  const value = field.value ?? ''
  if (!value || !field.options) return value
  const list = normaliseOptions(field.options)
  // ── A10 APPLIES ONLY ONCE THERE IS A LIST. Round 6 Phase 2 ────────────
  //
  // An EMPTY options list means the choices are not known yet - the surface
  // fetches them (A11) and a row can render before they arrive. Falling back
  // to the id there puts a raw UUID on the screen during the load, which the
  // live walk caught: `display="c1160c2d-31fb-..."` where a name was expected.
  //
  // "The id is not among the choices I know" and "I do not know the choices"
  // are different states, and only the first is what A10 was written about.
  // With no list at all nothing has been established, so the row shows its
  // placeholder - the same thing it shows for any value it cannot render.
  // TIDY_1 CR1: a field that declares `unlisted` stores a value a person can
  // READ (a country's name, not an id), so while its list is unknown it shows
  // the value itself rather than the placeholder, which would read as "not
  // recorded" for a value the record holds.
  if (!list.length) return field.unlisted ? value : ''
  const hit = list.find((o) => o.id === value)
  if (hit) return hit.name
  // TIDY_1 CR1: a field that accepts only a listed choice says so of a stored
  // value the list does not hold ("custom: Singaore"), still without rewriting
  // it. A10's fallback to the value itself is unchanged for every other field.
  return field.unlisted ? field.unlisted(value) : value
}

/**
 * A10. The list an editor offers for a stored value: the declared options,
 * plus the stored one when the list does not recognise it.
 *
 * The unknown entry is APPENDED rather than substituted, so it can never
 * displace a real choice.
 */
export function optionsWithStored(field: FieldDescriptor, value: string): LookupOption[] {
  const list = normaliseOptions(field.options)
  if (!value || list.some((o) => o.id === value)) return list
  return [...list, { id: value, name: value }]
}

export function SelectEditor({ field, value, onChange, onRequestClose, onRequestMove, focusRef, testId }: FieldEditorProps) {
  // The empty option is what lets a set field be CLEARED. Without it a select
  // is a one-way door: once a value is chosen there is no way back to unset,
  // and "not recorded" stops being reachable from the screen.
  return (
    <select
      ref={focusRef as RefObject<HTMLSelectElement | null>}
      data-testid={testId}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={editorKeyDown(field, { onRequestClose, onRequestMove })}
      onFocus={(e) => offerPicker(e.currentTarget)}
    >
      <option value="">--</option>
      {optionsWithStored(field, value).map((o) =>
        <option key={o.id} value={o.id}>{o.name}</option>)}
    </select>
  )
}

// ── THE DATE EDITOR ─────────────────────────────────────────────────────
//
// `min` comes from the descriptor (A4). The vanilla's own split is kept: the
// native attribute catches most, and `isNotPastIsoDate` on the server is what
// actually rejects. Nothing here is authoritative.
export function DateEditor({ field, value, onChange, onRequestClose, onRequestMove, focusRef, testId }: FieldEditorProps) {
  return (
    <input
      type="date"
      ref={focusRef as RefObject<HTMLInputElement | null>}
      data-testid={testId}
      value={value}
      min={field.min}
      max={field.max}
      onChange={(e) => onChange(e.target.value)}
      onFocus={(e) => offerPicker(e.currentTarget)}
      onKeyDown={editorKeyDown(field, { onRequestClose, onRequestMove })}
    />
  )
}

// ── THE TEXTAREA EDITOR ─────────────────────────────────────────────────
// A6: it CAN hold a seed. revealFieldControl includes TEXTAREA explicitly,
// and its comment says why - the summary is the field a person is most likely
// to tab to and start typing into.
// ── AN OPEN DEFECT LIVES HERE. Round 5 Phase 2, NOT FIXED ──────────────
//
// MEASURED: typing "abcd" into a textarea row produces "dcba". selectionStart
// reads 0 after every keystroke, while an <input> in the same run reads
// 1, 2, 3, 4. Reproduction: scripts/round5/walk-reference.mjs, and the
// tightest form is in the Phase 2 report.
//
// Assigning `.value` to a TEXTAREA resets its selection to 0 where the same
// assignment on an <input> is a no-op, and React's controlled update assigns
// on every commit.
//
// TWO FIXES WERE TRIED AND NEITHER WORKED: memoising the descriptor identity
// so the row is not rebuilt mid-keystroke (kept, because it is right on its
// own terms), and a layout effect restoring the caret from onChange's
// selectionStart. The second is REMOVED rather than left in place: a fix that
// looks applied and does nothing is worse than the defect, because the next
// reader stops looking.
//
// The mechanism is not established. It is reported rather than guessed at.
export function TextareaEditor({ field, value, onChange, onRequestClose, onRequestMove, focusRef, testId }: FieldEditorProps) {
  return (
    <textarea
      ref={focusRef as RefObject<HTMLTextAreaElement | null>}
      data-testid={testId}
      rows={field.rows ?? 3}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={editorKeyDown(field, { onRequestClose, onRequestMove })}
    />
  )
}

// ── THE CHECKBOX EDITOR ─────────────────────────────────────────────────
//
// A7: used as a DIRECT INPUT on the surface rather than inside a row, but it
// is an editor because it reports a candidate the same way and the surface
// stores its draft in the same place.
//
// THE VALUE IS A STRING, and that is finding 1 rather than a style choice.
// Behaviour 1 compares `draft !== orig` strictly, so a boolean draft against a
// string original would read dirty forever. 'true' and '' are the two states,
// and '' is chosen for false because it is what an unset field already carries
// everywhere else on the surface.
export function CheckboxEditor({ field, value, onChange, onRequestClose, onRequestMove, focusRef, testId }: FieldEditorProps) {
  return (
    <input
      type="checkbox"
      ref={focusRef as RefObject<HTMLInputElement | null>}
      data-testid={testId}
      checked={value === 'true'}
      onChange={(e) => onChange(e.target.checked ? 'true' : '')}
      onKeyDown={editorKeyDown(field, { onRequestClose, onRequestMove })}
    />
  )
}

// ── THE COMBOBOX EDITOR. TIDY_1 CR1 (John 2026-11-26) ───────────────────
//
// Type to filter over `options`: names starting with the typed letters
// first, then names containing them (typeAheadOrder, the one rule). Arrow keys
// move, Enter picks the highlighted choice and moves on (R-K's commit and
// move), Escape puts back what was there (the row's revert, A3/R3).
//
// ONLY A LISTED CHOICE IS EVER REPORTED. What is typed is the editor's own
// query and never reaches `onChange`, so text nothing matches cannot become a
// draft and cannot be saved; leaving the row drops the query. The server
// refuses an unlisted country as well (PATCH /opportunities/:id), so this is
// the screen's half of one rule, not the whole of it.
export function ComboboxEditor({ field, value, onChange, onRequestClose, onRequestMove, focusRef, testId }: FieldEditorProps) {
  const list = normaliseOptions(field.options)
  const nameOf = (id: string) => list.find((o) => o.id === id)?.name ?? ''
  const [query, setQuery] = useState(() => nameOf(value))
  const [expanded, setExpanded] = useState(false)
  const [active, setActive] = useState(0)
  const listId = useId()
  // A choice landing (here or by a revert) shows its name and closes the list.
  useEffect(() => { setQuery(nameOf(value)); setExpanded(false) }, [value]) // eslint-disable-line react-hooks/exhaustive-deps
  const matches = expanded ? typeAheadOrder(list, query, (o: LookupOption) => o.name) as LookupOption[] : []
  const pick = (o: LookupOption) => { setQuery(o.name); setExpanded(false); onChange(o.id) }
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') { e.preventDefault(); setExpanded(false); onRequestClose(); return }
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (!expanded) { setExpanded(true); setActive(0); return }
      setActive((i) => Math.min(i + 1, Math.max(matches.length - 1, 0)))
      return
    }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); return }
    if (e.key === 'Enter') {
      e.preventDefault()
      const o = matches[active]
      if (o) { pick(o); onRequestMove(1) }
    }
  }
  const mark = (name: string) => {
    const q = query.trim()
    const at = q ? name.toLowerCase().indexOf(q.toLowerCase()) : -1
    if (at < 0) return name
    return <>{name.slice(0, at)}<b>{name.slice(at, at + q.length)}</b>{name.slice(at + q.length)}</>
  }
  const open = expanded && matches.length > 0
  return (
    <div className="combo">
      <input
        ref={focusRef as RefObject<HTMLInputElement | null>}
        data-testid={testId}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        autoComplete="off"
        value={query}
        onChange={(e) => { setQuery(e.target.value); setExpanded(true); setActive(0) }}
        onKeyDown={onKeyDown}
      />
      {open ? (
        <ul id={listId} role="listbox" className="combo-list" aria-label={`${field.label} choices`}>
          {matches.map((o, i) => (
            <li key={o.id} id={`${listId}-${i}`} role="option" aria-selected={i === active}
              className={startsWithQuery(o.name, query) ? 'combo-starts' : 'combo-contains'}
              // mousedown, not click: the input keeps focus, so the row's
              // leave-the-row close does not fire before the pick lands.
              onMouseDown={(e) => { e.preventDefault(); pick(o) }}>{mark(o.name)}</li>
          ))}
        </ul>
      ) : expanded && query.trim() ? (
        <div className="combo-list" role="status"><div className="combo-empty">Nothing in the list matches.</div></div>
      ) : null}
    </div>
  )
}

// The descriptor selects the editor. `options` present means a select unless
// the descriptor says otherwise, so a caller declares data rather than wiring.
const BY_KIND: Record<string, FieldEditor> = {
  text: TextEditor,
  select: SelectEditor,
  date: DateEditor,
  textarea: TextareaEditor,
  checkbox: CheckboxEditor,
  combobox: ComboboxEditor,
}

export function editorFor(field: FieldDescriptor): FieldEditor {
  if (field.editor) return BY_KIND[field.editor] ?? TextEditor
  // Round 2's rule, untouched: declaring `options` declares a select, so a
  // caller states DATA rather than wiring.
  return field.options ? SelectEditor : TextEditor
}

// ── DOES A SEED CHARACTER REACH THIS EDITOR? ─────────────────────────────
//
// MEASURED FROM THE VANILLA, not decided here. `window.revealFieldControl` in
// frontend/app.js computes:
//
//   const takesText = input.tagName === 'TEXTAREA'
//     || (input.tagName === 'INPUT' && (input.type === 'text' || input.type === 'number'))
//
// A <select> is NOT in that set, and the function's own comment says why:
// "Only a free-text control can take a character. A date input and a select
// cannot hold an arbitrary first character."
//
// So on the vanilla Account surface today, typing a character at a closed
// select row OPENS the row and FOCUSES the select, and the character is
// DISCARDED. That is the behaviour ported here, and it is recorded as a
// contract note rather than improved: the browser's own type-ahead takes over
// once the select has focus, so the keystroke is not wasted, it is handed to
// the control that knows what to do with it.
// ── A1, 2026-09-06: GENERALISED OFF SelectEditor's NAME ─────────────────
//
// This read `editorFor(field) !== SelectEditor`, which polices ONE MECHANISM
// rather than the effect (CLAUDE.md Verification 37). The vanilla's rule is
// `revealFieldControl`'s `takesText`, which excludes a date input as well as a
// select, and says so in its own comment: "A date input and a select cannot
// hold an arbitrary first character."
//
// A date editor added under the old condition would have opened its row on a
// character the input then discarded - FINDING 6's original defect, arriving
// through a new editor rather than a new field.
//
// So the PROPERTY is declared per editor kind, and a new editor answers the
// question by joining this table rather than by being named in a condition.
const TAKES_SEED: Record<string, boolean> = {
  text: true,       // an <input type="text"> keeps the character
  textarea: true,   // A6, and revealFieldControl includes TEXTAREA explicitly
  select: false,    // the browser's own type-ahead takes it once focused
  date: false,      // a date input cannot hold an arbitrary first character
  checkbox: false,  // it has no text to hold
  // TIDY_1 CR1: its typed text is a QUERY, never a value, so a seed character
  // would have to become a query the row cannot hand it; the row opens and
  // focuses the input, and typing continues there.
  combobox: false,
}

export function editorTakesSeed(field: FieldDescriptor): boolean {
  const kind = field.editor ?? (field.options ? 'select' : 'text')
  return TAKES_SEED[kind] ?? true
}
