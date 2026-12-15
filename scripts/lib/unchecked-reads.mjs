// ONE DEFINITION OF "AN UNCHECKED SUPABASE RESULT", imported by the guard.
//
// STEADY_2 item 1 (John's ruling 2026-12-15, option (a)). Verification 8: every
// Supabase call has its `error` checked, and `?? []` turns an unchecked error
// into a zero that reads as a measurement. Phase 0 counted 64 unchecked read
// sites in src/routes by three scans, and two of the scans gave a false
// reading each:
//
//   - a 40-line WINDOW read test-beds.js:690 as unchecked, because its error
//     is checked 121 lines later in the same function;
//   - a FILE-WIDE match read records.js:147 as checked, because a variable of
//     the same name has its `.error` read in a DIFFERENT route of the file.
//
// So this guard is SCOPE-AWARE: a result's error must be read inside the
// function that made the call, after the call, at any distance. Neither a
// window nor the whole file.
//
// HOW, WITHOUT A PARSER. The repository carries no JavaScript parser (the
// TypeScript under frontend-react is v7, whose JS API is marked unstable and
// runs over IPC to a native binary: too fragile for a gate). So the source is
// read in three steps, each one a property of the language rather than a guess
// about the code around it:
//
//   1. stripJs removes comments (Verification 39: prose must not satisfy it).
//   2. mask() blanks the CONTENTS of strings, template literals and regular
//      expressions, keeping `${...}` code, so a brace or a `.from(` inside a
//      string cannot be read as code. Offsets and newlines are preserved.
//   3. Braces are matched, and a `{` is a FUNCTION BODY when it follows `=>`,
//      or follows `)` whose `(` is not owned by if/for/while/switch/catch/with.
//
// Every call whose chain contains `.from(` or `.rpc(` is then walked back to
// its statement and classified by HOW ITS RESULT IS CONSUMED. A shape the
// classifier does not know RAISES BY NAME (Verification 12's author-side
// clause: a guard that cannot classify an input must not return a shorter
// list).
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { stripJs } from './strip-comments.mjs'

export const ROOT = path.resolve(new URL('../../', import.meta.url).pathname)

export class UnparseableChain extends Error { name = 'UnparseableChain' }

const REGEX_AFTER = new Set('(,=:[!&|?{};+-*%~^<>'.split(''))
const REGEX_KEYWORDS = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'do', 'else', 'case', 'throw', 'await', 'yield'])

/** Blank string, template and regex CONTENTS (not `${}` code). Same length, same newlines. */
export function mask(src) {
  const out = src.split('')
  const blank = (i) => { if (out[i] !== '\n') out[i] = ' ' }
  const tplDepth = [] // brace depth at which each open template's `${` started
  let depth = 0
  let i = 0
  const prevSignificant = (j) => {
    let k = j - 1
    while (k >= 0 && /\s/.test(src[k])) k--
    if (k < 0) return { ch: '', word: '' }
    let w = k
    while (w >= 0 && /[\w$]/.test(src[w])) w--
    return { ch: src[k], word: src.slice(w + 1, k + 1) }
  }
  const scanTemplate = () => { // at the char after an opening ` or after a closing } of ${}
    while (i < src.length) {
      const c = src[i]
      if (c === '\\') { blank(i); blank(i + 1); i += 2; continue }
      if (c === '`') { i++; return }
      if (c === '$' && src[i + 1] === '{') { tplDepth.push(depth); depth++; i += 2; return 'expr' }
      blank(i); i++
    }
    throw new UnparseableChain('unterminated template literal')
  }
  while (i < src.length) {
    const c = src[i]
    if (c === '"' || c === "'") {
      i++
      while (i < src.length && src[i] !== c) {
        if (src[i] === '\\') { blank(i); i++ }
        if (src[i] === '\n') throw new UnparseableChain(`unterminated string at offset ${i}`)
        blank(i); i++
      }
      i++
      continue
    }
    if (c === '`') { i++; scanTemplate(); continue }
    if (c === '{') { depth++; i++; continue }
    if (c === '}') {
      depth--
      if (tplDepth.length && tplDepth[tplDepth.length - 1] === depth) { tplDepth.pop(); i++; scanTemplate(); continue }
      i++
      continue
    }
    if (c === '/') {
      const p = prevSignificant(i)
      const isRegex = p.ch === '' || REGEX_AFTER.has(p.ch) || REGEX_KEYWORDS.has(p.word)
      if (!isRegex) { i++; continue }
      i++
      let inClass = false
      while (i < src.length) {
        const r = src[i]
        if (r === '\n') throw new UnparseableChain(`unterminated regular expression at offset ${i}`)
        if (r === '\\') { blank(i); blank(i + 1); i += 2; continue }
        if (r === '[') inClass = true
        else if (r === ']') inClass = false
        else if (r === '/' && !inClass) break
        blank(i); i++
      }
      i++
      continue
    }
    i++
  }
  return out.join('')
}

const NOT_FUNCTION_PARENS = new Set(['if', 'for', 'while', 'switch', 'catch', 'with'])

/** Function body ranges [open, close] in masked source. */
export function functionBodies(m) {
  const stack = []
  const bodies = []
  for (let i = 0; i < m.length; i++) {
    const c = m[i]
    if (c === '{') {
      let k = i - 1
      while (k >= 0 && /\s/.test(m[k])) k--
      let fn = false
      if (m[k] === '>' && m[k - 1] === '=') fn = true
      else if (m[k] === ')') {
        let d = 0, j = k
        for (; j >= 0; j--) { if (m[j] === ')') d++; else if (m[j] === '(') { d--; if (d === 0) break } }
        let w = j - 1
        while (w >= 0 && /\s/.test(m[w])) w--
        const end = w
        while (w >= 0 && /[\w$]/.test(m[w])) w--
        fn = !NOT_FUNCTION_PARENS.has(m.slice(w + 1, end + 1))
      }
      stack.push({ open: i, fn })
    } else if (c === '}') {
      const o = stack.pop()
      if (!o) throw new UnparseableChain(`unbalanced } at offset ${i}`)
      if (o.fn) bodies.push([o.open, i])
    }
  }
  if (stack.length) throw new UnparseableChain('unbalanced {')
  return bodies
}

const lineOf = (s, i) => s.slice(0, i).split('\n').length
const matchForward = (m, i) => { // m[i] is ( or [ ; returns index of the matching closer
  const open = m[i], close = open === '(' ? ')' : open === '[' ? ']' : '}'
  let d = 0
  for (let j = i; j < m.length; j++) { if (m[j] === open) d++; else if (m[j] === close) { d--; if (d === 0) return j } }
  throw new UnparseableChain(`unbalanced ${open} at offset ${i}`)
}

/** The chain's first character: walk back over `a.b`, `a()`, whitespace and dots. */
function chainHead(m, dot) {
  let k = dot - 1
  for (;;) {
    while (k >= 0 && /\s/.test(m[k])) k--
    if (m[k] === ')') {
      let d = 0
      for (; k >= 0; k--) { if (m[k] === ')') d++; else if (m[k] === '(') { d--; if (d === 0) break } }
      k--
      continue
    }
    if (/[\w$]/.test(m[k])) {
      while (k >= 0 && /[\w$]/.test(m[k])) k--
      let j = k
      while (j >= 0 && /\s/.test(m[j])) j--
      if (m[j] === '.' || (m[j] === '?' && m[j + 1] === '.')) { k = m[j] === '.' && m[j - 1] === '?' ? j - 2 : j - 1; continue }
      return k + 1
    }
    return k + 1
  }
}

/** The chain's end: method calls continue it, anything else ends it. */
function chainEnd(m, dot, fromName = false) {
  let i = fromName ? dot + 1 : matchForward(m, m.indexOf('(', dot)) + 1
  for (;;) {
    let j = i
    while (j < m.length && /\s/.test(m[j])) j++
    if (m[j] === '.' && /[\w$]/.test(m[j + 1] ?? '')) {
      let k = j + 1
      while (/[\w$]/.test(m[k])) k++
      const name = m.slice(j + 1, k)
      while (/\s/.test(m[k])) k++
      if (m[k] === '(') { if (name === 'then' || name === 'catch') return { end: matchForward(m, k) + 1, then: true }; i = matchForward(m, k) + 1; continue }
      return { end: i, then: false } // a property read after the call, e.g. `.data`
    }
    return { end: i, then: false }
  }
}

const STATEMENT_START = /^(?:(?:const|let|var|return|await|if|throw|for|while|else|try|export|async|function)\b|[\w$.]+\s*=(?![=>]))/

/**
 * Walk back from the chain head to its statement. Returns the statement start
 * and the containers crossed on the way: an enclosing `(` or `[`, with the
 * text just before it and the element index of the head inside it.
 */
function statementOf(m, head) {
  const containers = []
  let depth = 0
  let k = head - 1
  let commas = 0
  for (; k >= 0; k--) {
    const c = m[k]
    if (c === ')' || c === ']' || c === '}') { depth++; continue }
    if (c === '(' || c === '[' || c === '{') {
      if (depth > 0) { depth--; continue }
      if (c === '{') break // the enclosing block: the statement starts after it
      containers.push({ open: k, kind: c, index: commas })
      commas = 0
      continue
    }
    if (depth === 0 && c === ',') commas++
    if (depth === 0 && c === ';') break
    if (depth === 0 && c === '\n') {
      // A line break ends a statement (this codebase writes no semicolons)
      // when the next line opens one AND the line before does not end
      // mid-expression (`=`, `,`, an operator, an open bracket).
      let p = k - 1
      while (p >= 0 && /\s/.test(m[p])) p--
      const continues = p >= 0 && /[=,([?:&|+\-*/<>!]/.test(m[p])
      const rest = m.slice(k + 1, containers.length ? containers[containers.length - 1].open : head).trimStart()
      if (!continues && STATEMENT_START.test(rest)) break
    }
  }
  return { start: k + 1, containers }
}

/** Whether a statement boundary lies inside `text`: a `;`, or a line break
 * where the line before does not end mid-expression and the next line opens a
 * statement. The same test statementOf uses, so the two cannot disagree. */
function crossesStatement(text) {
  if (text.includes(';')) return true
  for (let k = text.indexOf('\n'); k >= 0; k = text.indexOf('\n', k + 1)) {
    let p = k - 1
    while (p >= 0 && /\s/.test(text[p])) p--
    if (p >= 0 && /[=,([?:&|+\-*/<>!]/.test(text[p])) continue
    if (STATEMENT_START.test(text.slice(k + 1).trimStart())) return true
  }
  return false
}

/** `{ data: a, error: e, count }` -> Map(key -> binding). */
function objectPattern(text) {
  const inner = text.trim().replace(/^\{/, '').replace(/\}$/, '')
  const out = new Map()
  for (const part of inner.split(',').map((s) => s.trim()).filter(Boolean)) {
    const mm = /^(\w+)\s*(?::\s*(\w+))?\s*(?:=.*)?$/s.exec(part)
    if (!mm) throw new UnparseableChain(`destructure element not understood: ${part}`)
    out.set(mm[1], mm[2] ?? mm[1])
  }
  return out
}
/** Split the top level of `[a, { data: b }, c]` or `{...}` text by commas. */
function topLevelSplit(text) {
  const parts = []
  let d = 0, cur = ''
  for (const ch of text) {
    if ('([{'.includes(ch)) d++
    if (')]}'.includes(ch)) d--
    if (ch === ',' && d === 0) { parts.push(cur); cur = '' } else cur += ch
  }
  if (cur.trim()) parts.push(cur)
  return parts.map((s) => s.trim())
}

const ref = (name) => new RegExp(`(?<![\\w$.])${name.replace(/\$/g, '\\$')}(?![\\w$])(?!\\s*:(?!:))`, 'g')
const firstRef = (text, name) => { const r = ref(name).exec(text); return r ? r.index : -1 }

/**
 * Judge one result binding, given the text of its function AFTER the
 * statement. Returns null when checked, or the reason it is not.
 */
function judgeObject(after, keys) {
  if (!keys.has('error')) {
    return `takes ${[...keys.keys()].join(', ')} and no error`
  }
  const e = keys.get('error')
  const eAt = firstRef(after, e)
  if (eAt < 0) return `binds error as \`${e}\` and never reads it in this function`
  const d = keys.get('data')
  if (d) {
    const dAt = firstRef(after, d)
    if (dAt >= 0 && dAt < eAt) {
      // The same statement may read both (`if (error || !data)`): allowed when no
      // statement boundary separates the data use from the error check.
      if (crossesStatement(after.slice(dAt, eAt))) return `uses \`${d}\` in a statement before the one reading \`${e}\``
    }
  }
  return null
}
function judgeResultVar(after, x) {
  const esc = x.replace(/\$/g, '\\$')
  if (new RegExp(`(?<![\\w$.])${esc}\\??\\.error\\b`).test(after)) return null
  if (new RegExp(`[(,]\\s*${esc}\\s*[,)]`).test(after)) return null // handed whole to a call
  const de = new RegExp(`\\{([^{}]*)\\}\\s*=\\s*${esc}(?![\\w$])`).exec(after)
  if (de) return judgeObject(after.slice(de.index + de[0].length), objectPattern(`{${de[1]}}`))
  if (new RegExp(`(?<![\\w$.])${esc}\\??\\.data\\b`).test(after)) return `reads \`${x}.data\` and never \`${x}.error\` in this function`
  if (firstRef(after, x) < 0) return `the result \`${x}\` is never read`
  throw new UnparseableChain(`result variable \`${x}\` is used in a way the guard does not classify`)
}

/** Functions a whole result may be handed to, each defined to check `error`. */
export const CHECKING_HELPERS = new Set()

/**
 * Every Supabase call in `files` whose error is not checked in its own
 * function. Keyed `<relative path>::<line>` for the report; raises on a shape
 * it cannot classify.
 */
export function findUncheckedResults(files = srcFiles()) {
  return findUncheckedIn(files.map((f) => ({ rel: path.relative(ROOT, f), raw: readFileSync(f, 'utf8') })))
}

/** The same, over source text: what the calibration feeds it, with no file on disk. */
export function findUncheckedIn(sources) {
  const found = []
  const handedTo = new Map()
  let examined = 0
  for (const { rel, raw } of sources) {
    let m, bodies
    try { m = mask(stripJs(raw)); bodies = functionBodies(m) } catch (e) { throw new UnparseableChain(`${rel}: ${e.message}`) }
    const scopeOf = (i) => bodies.filter(([a, b]) => a < i && i < b).sort((x, y) => (x[1] - x[0]) - (y[1] - y[0]))[0] ?? [0, m.length]
    const queryVars = []
    const sites = []
    for (const mm of m.matchAll(/\.\s*(from|rpc)\s*\(/g)) {
      const dot = mm.index
      const head = chainHead(m, dot)
      const headText = m.slice(head, dot).trim()
      if (/^(Array|Buffer|Object|Promise)$/.test(headText)) continue
      // only the OUTERMOST from/rpc of a chain (a chain has one)
      sites.push({ dot, head })
    }
    const judge = (head, end, then, line, viaVar) => {
      examined++
      const where = `${rel}:${line}`
      if (then) throw new UnparseableChain(`${where}: a chain ending in .then/.catch`)
      const { start, containers } = statementOf(m, head)
      const [, scopeEnd] = scopeOf(head)
      const stmtPrefix = m.slice(start, containers.length ? containers[containers.length - 1].open : head).trim()
      // the end of the whole statement: past every container we are inside
      let stmtEnd = end
      for (const c of containers) stmtEnd = Math.max(stmtEnd, matchForward(m, c.open) + 1)
      const after = m.slice(stmtEnd, scopeEnd)
      const inner = containers[0]
      const fail = (why) => found.push({ key: where, file: rel, line, why })
      const named = (fn) => { try { return fn() } catch (e) { throw new UnparseableChain(`${where}: ${e.message}`) } }
      // Handed whole to a call: must(await ..., 'x'), check(...). Recorded by name.
      if (inner && inner.kind === '(') {
        const before = m.slice(0, inner.open).trimEnd()
        const name = /([\w$.]+)$/.exec(before)?.[1] ?? ''
        if (name === 'Promise.all') { /* fall through to the array handling */ }
        else if (/^\s*await\s*$/.test(m.slice(inner.open + 1, head)) || m.slice(inner.open + 1, head).trim() === '') {
          // `(await chain)` parenthesised, or `name(await chain`
          if (name && !/^(if|while|return|await)$/.test(name)) {
            handedTo.set(name, (handedTo.get(name) ?? 0) + 1)
            if (!CHECKING_HELPERS.has(name)) fail(`handed to \`${name}()\`, which is not a declared checking helper`)
            return
          }
          // `(await chain).data` read straight off
          const tail = m.slice(matchForward(m, inner.open) + 1, matchForward(m, inner.open) + 12)
          if (/^\s*\??\.(data|count)\b/.test(tail)) return fail('reads `.data` straight off the call, never `.error`')
          if (/^\s*\??\.error\b/.test(tail)) return
          throw new UnparseableChain(`${where}: parenthesised result used as \`${tail.trim()}\``)
        }
      }
      // Promise.all([...]): element `index` of an array pattern.
      const arr = containers.find((c) => c.kind === '[')
      const decl = /^(?:const|let|var)\s+([\s\S]+?)\s*=\s*([\s\S]*)$/.exec(stmtPrefix)
      const assign = /^\(?\s*(\{[\s\S]*\})\s*=\s*([\s\S]*)$/.exec(stmtPrefix)
      if (arr && decl && /^\[/.test(decl[1].trim())) {
        const el = topLevelSplit(decl[1].trim().slice(1, -1))[arr.index]
        if (el === undefined) throw new UnparseableChain(`${where}: Promise.all element ${arr.index} has no binding`)
        if (el === '' ) return fail('a Promise.all slot whose result is not bound')
        if (/^\{/.test(el)) { const why = judgeObject(after, objectPattern(el)); return why && fail(why) }
        if (/^[\w$]+$/.test(el)) { const why = named(() => judgeResultVar(after, el)); return why && fail(why) }
        throw new UnparseableChain(`${where}: Promise.all binding \`${el}\``)
      }
      if (containers.length) throw new UnparseableChain(`${where}: the call sits inside \`${m.slice(containers[0].open - 20, containers[0].open + 1).trim()}\``)
      const pat = decl ? decl[1].trim() : assign ? assign[1] : null
      const init = decl ? decl[2] : assign ? assign[2] : null
      if (pat !== null) {
        const awaited = /\bawait\s*$/.test(init) || viaVar
        if (!awaited) {
          if (/^[\w$]+$/.test(pat) && init.trim() === '') { queryVars.push({ name: pat, from: end, scopeEnd }); return }
          throw new UnparseableChain(`${where}: an unawaited call bound as \`${pat} = ${init}\``)
        }
        if (/^\{/.test(pat)) { const why = judgeObject(after, objectPattern(pat)); return why && fail(why) }
        if (/^[\w$]+$/.test(pat)) { const why = named(() => judgeResultVar(after, pat)); return why && fail(why) }
        throw new UnparseableChain(`${where}: binding \`${pat}\``)
      }
      if (/^return\b/.test(stmtPrefix)) { handedTo.set('return', (handedTo.get('return') ?? 0) + 1); return fail('returned to the caller unchecked') }
      if (/^(await)?$/.test(stmtPrefix)) return fail('the result is discarded: the error is never read')
      throw new UnparseableChain(`${where}: statement \`${stmtPrefix.slice(0, 60)}\``)
    }
    for (const s of sites) {
      const { end, then } = chainEnd(m, s.dot)
      judge(s.head, end, then, lineOf(m, s.head))
    }
    for (const q of queryVars) {
      // Every STANDALONE use of the query variable is where its result is
      // consumed: `await q`, or `q` as a Promise.all element. A reassignment
      // (`q = ...`) and a chained refinement (`q.eq(...)`) are not uses.
      const esc = q.name.replace(/\$/g, '\\$')
      const re = new RegExp(`(?<![\\w$.])${esc}(?![\\w$])`, 'g')
      re.lastIndex = q.from
      let hit
      let uses = 0
      while ((hit = re.exec(m)) && hit.index < q.scopeEnd) {
        const own = statementOf(m, hit.index).start
        const stmt = m.slice(own, hit.index + q.name.length + 3).trim()
        if (/^\s*=(?![=>])/.test(m.slice(hit.index + q.name.length))) continue // the assignment target itself
        if (new RegExp(`^(?:if\\s*\\([^]*?\\)\\s*)?${esc}\\s*=(?![=>])`).test(stmt)) continue // a reassignment, not a use
        uses++
        const { end, then } = chainEnd(m, hit.index + q.name.length - 1, true)
        judge(hit.index, end, then, lineOf(m, hit.index), true)
      }
      if (!uses) throw new UnparseableChain(`${rel}: query \`${q.name}\` is never consumed in its function`)
    }
  }
  return { found, examined, handedTo: Object.fromEntries(handedTo) }
}

/** Every .js file under src/. */
export function srcFiles(dir = path.join(ROOT, 'src')) {
  const out = []
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (/\.(js|mjs)$/.test(e.name)) out.push(p)
    }
  }
  walk(dir)
  return out.sort()
}
