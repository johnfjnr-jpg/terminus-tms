// ── GP: THE GATE REFUSES TO START WITHOUT A USABLE BROWSER ───────────────
//
// TIDY_1 GP (John, 2026-11-26). Seven gate stages need a browser. Without one
// they SKIPPED, and G1 (2026-11-15) made a skip red, but only at the END,
// after every other stage had run for minutes, and the database suite had
// created and torn down its fixtures for a run that could never be green.
//
// So the question is asked FIRST, before any stage, and a "no" stops the
// gate with a non-zero exit and nothing run.
//
// "USABLE" HAS ONE DEFINITION, and it is not this file's: it is
// scripts/check-browser-usable.mjs, which LOADS puppeteer and LAUNCHES a
// browser, because a directory is not an install (2026-09-14: a swept
// /tmp left lib and src and no install, and a presence check passed). This
// runs that check; it does not decide again (Verification 20).
//
// An UNSET variable is refused by name before the check runs: the loader would
// otherwise try a bare `import('puppeteer')`, which is not a dependency of this
// repository and answers for whatever happens to be on the machine.
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { scratchRecipe } from './puppeteer.mjs'

const CHECK = join(dirname(fileURLToPath(import.meta.url)), '..', 'check-browser-usable.mjs')

/**
 * @param {Record<string, string|undefined>} env - the environment the gate would run its stages in
 * @returns {{ ok: true } | { ok: false, why: string }}
 */
export function browserPreflight(env) {
  const recipe = scratchRecipe('npm run verify').map((l) => `  ${l}`).join('\n')
  if (!env?.PUPPETEER_PATH) {
    return { ok: false, why: `PUPPETEER_PATH is not set, so seven browser stages cannot run. Nothing was started.\n${recipe}` }
  }
  const r = spawnSync(process.execPath, [CHECK], { env, encoding: 'utf8', timeout: 120000 })
  if (r.status === 0) return { ok: true }
  const said = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim().split('\n').slice(0, 6).join('\n')
  return { ok: false, why: `PUPPETEER_PATH=${env.PUPPETEER_PATH} is not usable: scripts/check-browser-usable.mjs exited ${r.status ?? r.signal}. Nothing was started.\n${said}\n${recipe}` }
}
