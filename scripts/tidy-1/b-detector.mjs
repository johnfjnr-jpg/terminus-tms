// TIDY_1: is migration B applied? Both verdicts are defined (build
// discipline 3), and anything else is a stop rather than a guess.
//
// The call names B's FULL signature with a contact id that cannot exist, so
// B's body refuses before it writes anything:
//
//   APPLIED       PT404 "contact not found", from B's own body
//   NOT APPLIED   PGRST202, PostgREST finding no function with those names
//   anything else throws, naming what came back
//
// The earlier detector omitted p_probability_pct. PostgREST matches a
// function by its argument NAMES, so a three-name call answered PGRST202 with
// B applied, and the probe read "not applied" (the TIDY_1 branch gate,
// 2026-11-27). `argNames` is a parameter only so the calibration can ask with
// main's names and show the other verdict; the probe always uses the default.
//
// Queued: retire this once main carries B, when only one signature exists.
export const B_ARGS = ['p_contact_id', 'p_payload', 'p_country_code', 'p_probability_pct']

export async function detectB(db, argNames = B_ARGS) {
  const fill = { p_contact_id: '00000000-0000-0000-0000-000000000000', p_payload: {},
    p_country_code: 'XXX', p_reference_code: null, p_probability_pct: null }
  const args = Object.fromEntries(argNames.map((n) => [n, fill[n]]))
  const { error } = await db.rpc('create_opportunity_from_contact', args)
  if (error?.code === 'PT404' && error.message === 'contact not found') return true
  if (error?.code === 'PGRST202') return false
  throw new Error(`B detector: neither verdict (${error ? `${error.code} ${error.message}` : 'no error at all'})`)
}
