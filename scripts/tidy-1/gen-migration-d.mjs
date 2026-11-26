#!/usr/bin/env node
// TIDY_1 migration D (John, 2026-11-26): seed country_regions with the full
// ISO 3166-1 list, each entry mapped to one of the five regions. A DRAFT for
// John's review; this writes the files and applies nothing.
//
//   node scripts/tidy-1/gen-migration-d.mjs          write both files
//   node scripts/tidy-1/gen-migration-d.mjs --check  exit 1 if either differs
//
// ONE LIST, TWO FILES. The seed and its rollback are both generated from the
// table below, so the rollback cannot name a row the seed did not write
// (the same reason the RC rollback is sliced from its source migration).
//
// Names are the common English short names, not the ISO formal ones, because
// they are what a person types into the combobox: "Russia", not "Russian
// Federation"; "Turkey" (ISO's short name has been "Türkiye" since 2022);
// "Sint Maarten" as the mockup draws it. The alpha-2 code is kept beside each
// name here as the evidence of coverage, and is not stored.
//
// BORDERLINE marks a mapping that is a judgement rather than a fact, for
// John's ruling. The report lists each with the proposal and its alternative.
import { readFileSync, writeFileSync } from 'node:fs'

const A = 'Americas', E = 'Europe & UK', M = 'Middle East', P = 'APAC', F = 'Africa'
const BORDERLINE = new Set()
const b = (code) => { BORDERLINE.add(code); return code }

// [alpha-2, name, region]
export const ISO = [
  ['AD', 'Andorra', E], ['AE', 'United Arab Emirates', M], [b('AF'), 'Afghanistan', P],
  ['AG', 'Antigua and Barbuda', A], ['AI', 'Anguilla', A], ['AL', 'Albania', E],
  [b('AM'), 'Armenia', E], ['AO', 'Angola', F], [b('AQ'), 'Antarctica', P],
  ['AR', 'Argentina', A], ['AS', 'American Samoa', P], ['AT', 'Austria', E],
  ['AU', 'Australia', P], ['AW', 'Aruba', A], ['AX', 'Åland Islands', E],
  [b('AZ'), 'Azerbaijan', E], ['BA', 'Bosnia and Herzegovina', E], ['BB', 'Barbados', A],
  ['BD', 'Bangladesh', P], ['BE', 'Belgium', E], ['BF', 'Burkina Faso', F],
  ['BG', 'Bulgaria', E], ['BH', 'Bahrain', M], ['BI', 'Burundi', F],
  ['BJ', 'Benin', F], ['BL', 'Saint Barthélemy', A], ['BM', 'Bermuda', A],
  ['BN', 'Brunei', P], ['BO', 'Bolivia', A], ['BQ', 'Caribbean Netherlands', A],
  ['BR', 'Brazil', A], ['BS', 'Bahamas', A], ['BT', 'Bhutan', P],
  [b('BV'), 'Bouvet Island', E], ['BW', 'Botswana', F], ['BY', 'Belarus', E],
  ['BZ', 'Belize', A], ['CA', 'Canada', A], ['CC', 'Cocos (Keeling) Islands', P],
  ['CD', 'Democratic Republic of the Congo', F], ['CF', 'Central African Republic', F],
  ['CG', 'Republic of the Congo', F], ['CH', 'Switzerland', E], ['CI', "Côte d'Ivoire", F],
  ['CK', 'Cook Islands', P], ['CL', 'Chile', A], ['CM', 'Cameroon', F],
  ['CN', 'China', P], ['CO', 'Colombia', A], ['CR', 'Costa Rica', A],
  ['CU', 'Cuba', A], ['CV', 'Cabo Verde', F], ['CW', 'Curaçao', A],
  ['CX', 'Christmas Island', P], [b('CY'), 'Cyprus', E], ['CZ', 'Czechia', E],
  ['DE', 'Germany', E], [b('DJ'), 'Djibouti', F], ['DK', 'Denmark', E],
  ['DM', 'Dominica', A], ['DO', 'Dominican Republic', A], [b('DZ'), 'Algeria', M],
  ['EC', 'Ecuador', A], ['EE', 'Estonia', E], [b('EG'), 'Egypt', M],
  ['EH', 'Western Sahara', F], ['ER', 'Eritrea', F], ['ES', 'Spain', E],
  ['ET', 'Ethiopia', F], ['FI', 'Finland', E], ['FJ', 'Fiji', P],
  [b('FK'), 'Falkland Islands', A], ['FM', 'Micronesia', P], ['FO', 'Faroe Islands', E],
  ['FR', 'France', E], ['GA', 'Gabon', F], ['GB', 'United Kingdom', E],
  ['GD', 'Grenada', A], [b('GE'), 'Georgia', E], ['GF', 'French Guiana', A],
  ['GG', 'Guernsey', E], ['GH', 'Ghana', F], ['GI', 'Gibraltar', E],
  [b('GL'), 'Greenland', A], ['GM', 'Gambia', F], ['GN', 'Guinea', F],
  ['GP', 'Guadeloupe', A], ['GQ', 'Equatorial Guinea', F], ['GR', 'Greece', E],
  [b('GS'), 'South Georgia and the South Sandwich Islands', A], ['GT', 'Guatemala', A], ['GU', 'Guam', P],
  ['GW', 'Guinea-Bissau', F], ['GY', 'Guyana', A], ['HK', 'Hong Kong', P],
  ['HM', 'Heard Island and McDonald Islands', P], ['HN', 'Honduras', A], ['HR', 'Croatia', E],
  ['HT', 'Haiti', A], ['HU', 'Hungary', E], ['ID', 'Indonesia', P],
  ['IE', 'Ireland', E], [b('IL'), 'Israel', M], ['IM', 'Isle of Man', E],
  ['IN', 'India', P], [b('IO'), 'British Indian Ocean Territory', P], ['IQ', 'Iraq', M],
  ['IR', 'Iran', M], ['IS', 'Iceland', E], ['IT', 'Italy', E],
  ['JE', 'Jersey', E], ['JM', 'Jamaica', A], ['JO', 'Jordan', M],
  ['JP', 'Japan', P], ['KE', 'Kenya', F], [b('KG'), 'Kyrgyzstan', E],
  ['KH', 'Cambodia', P], ['KI', 'Kiribati', P], ['KM', 'Comoros', F],
  ['KN', 'Saint Kitts and Nevis', A], ['KP', 'North Korea', P], ['KR', 'South Korea', P],
  ['KW', 'Kuwait', M], ['KY', 'Cayman Islands', A], [b('KZ'), 'Kazakhstan', E],
  ['LA', 'Laos', P], ['LB', 'Lebanon', M], ['LC', 'Saint Lucia', A],
  ['LI', 'Liechtenstein', E], ['LK', 'Sri Lanka', P], ['LR', 'Liberia', F],
  ['LS', 'Lesotho', F], ['LT', 'Lithuania', E], ['LU', 'Luxembourg', E],
  ['LV', 'Latvia', E], [b('LY'), 'Libya', M], [b('MA'), 'Morocco', M],
  ['MC', 'Monaco', E], ['MD', 'Moldova', E], ['ME', 'Montenegro', E],
  ['MF', 'Saint Martin', A], ['MG', 'Madagascar', F], ['MH', 'Marshall Islands', P],
  ['MK', 'North Macedonia', E], ['ML', 'Mali', F], ['MM', 'Myanmar', P],
  ['MN', 'Mongolia', P], ['MO', 'Macao', P], ['MP', 'Northern Mariana Islands', P],
  ['MQ', 'Martinique', A], ['MR', 'Mauritania', F], ['MS', 'Montserrat', A],
  ['MT', 'Malta', E], ['MU', 'Mauritius', F], ['MV', 'Maldives', P],
  ['MW', 'Malawi', F], ['MX', 'Mexico', A], ['MY', 'Malaysia', P],
  ['MZ', 'Mozambique', F], ['NA', 'Namibia', F], ['NC', 'New Caledonia', P],
  ['NE', 'Niger', F], ['NF', 'Norfolk Island', P], ['NG', 'Nigeria', F],
  ['NI', 'Nicaragua', A], ['NL', 'Netherlands', E], ['NO', 'Norway', E],
  ['NP', 'Nepal', P], ['NR', 'Nauru', P], ['NU', 'Niue', P],
  ['NZ', 'New Zealand', P], ['OM', 'Oman', M], ['PA', 'Panama', A],
  ['PE', 'Peru', A], ['PF', 'French Polynesia', P], ['PG', 'Papua New Guinea', P],
  ['PH', 'Philippines', P], [b('PK'), 'Pakistan', P], ['PL', 'Poland', E],
  ['PM', 'Saint Pierre and Miquelon', A], ['PN', 'Pitcairn Islands', P], ['PR', 'Puerto Rico', A],
  ['PS', 'Palestine', M], ['PT', 'Portugal', E], ['PW', 'Palau', P],
  ['PY', 'Paraguay', A], ['QA', 'Qatar', M], ['RE', 'Réunion', F],
  ['RO', 'Romania', E], ['RS', 'Serbia', E], [b('RU'), 'Russia', E],
  ['RW', 'Rwanda', F], ['SA', 'Saudi Arabia', M], ['SB', 'Solomon Islands', P],
  ['SC', 'Seychelles', F], [b('SD'), 'Sudan', F], ['SE', 'Sweden', E],
  ['SG', 'Singapore', P], [b('SH'), 'Saint Helena, Ascension and Tristan da Cunha', F], ['SI', 'Slovenia', E],
  ['SJ', 'Svalbard and Jan Mayen', E], ['SK', 'Slovakia', E], ['SL', 'Sierra Leone', F],
  ['SM', 'San Marino', E], ['SN', 'Senegal', F], ['SO', 'Somalia', F],
  ['SR', 'Suriname', A], ['SS', 'South Sudan', F], ['ST', 'São Tomé and Príncipe', F],
  ['SV', 'El Salvador', A], ['SX', 'Sint Maarten', A], ['SY', 'Syria', M],
  ['SZ', 'Eswatini', F], ['TC', 'Turks and Caicos Islands', A], ['TD', 'Chad', F],
  [b('TF'), 'French Southern Territories', P], ['TG', 'Togo', F], ['TH', 'Thailand', P],
  [b('TJ'), 'Tajikistan', E], ['TK', 'Tokelau', P], ['TL', 'Timor-Leste', P],
  [b('TM'), 'Turkmenistan', E], [b('TN'), 'Tunisia', M], ['TO', 'Tonga', P],
  [b('TR'), 'Turkey', E], ['TT', 'Trinidad and Tobago', A], ['TV', 'Tuvalu', P],
  ['TW', 'Taiwan', P], ['TZ', 'Tanzania', F], ['UA', 'Ukraine', E],
  ['UG', 'Uganda', F], [b('UM'), 'United States Minor Outlying Islands', P], ['US', 'United States', A],
  ['UY', 'Uruguay', A], [b('UZ'), 'Uzbekistan', E], ['VA', 'Vatican City', E],
  ['VC', 'Saint Vincent and the Grenadines', A], ['VE', 'Venezuela', A], ['VG', 'British Virgin Islands', A],
  ['VI', 'United States Virgin Islands', A], ['VN', 'Vietnam', P], ['VU', 'Vanuatu', P],
  ['WF', 'Wallis and Futuna', P], ['WS', 'Samoa', P], ['YE', 'Yemen', M],
  ['YT', 'Mayotte', F], ['ZA', 'South Africa', F], ['ZM', 'Zambia', F],
  ['ZW', 'Zimbabwe', F],
]

// The proposal for each BORDERLINE entry and the alternative John may prefer.
export const WHY = {
  EG: 'Middle East; alternative Africa. Commercially grouped with the Gulf (MENA) more often than with sub-Saharan Africa.',
  TR: 'Europe & UK; alternative Middle East. EU candidate and in European trade groupings; Anatolia borders Iraq and Syria. ISO short name is "Türkiye".',
  RU: 'Europe & UK; alternative APAC. Most of the population and commerce is west of the Urals.',
  KZ: 'Europe & UK; alternative APAC. The Central Asian states are proposed with Russia, as the CIS grouping a regional sales split usually follows.',
  KG: 'Europe & UK; alternative APAC. As Kazakhstan.',
  TJ: 'Europe & UK; alternative APAC. As Kazakhstan.',
  TM: 'Europe & UK; alternative Middle East or APAC. As Kazakhstan.',
  UZ: 'Europe & UK; alternative APAC. As Kazakhstan.',
  GE: 'Europe & UK; alternative Middle East. The Caucasus: Council of Europe members.',
  AM: 'Europe & UK; alternative Middle East. As Georgia.',
  AZ: 'Europe & UK; alternative Middle East. As Georgia.',
  CY: 'Europe & UK; alternative Middle East. An EU member, geographically in the eastern Mediterranean.',
  IL: 'Middle East; alternative Europe & UK. Geography; some groupings place it with Europe.',
  AF: 'APAC; alternative Middle East. South Asia, with Pakistan.',
  PK: 'APAC; alternative Middle East. South Asia, with India.',
  DZ: 'Middle East, ruled by John 2026-11-26 (drafted as Africa). North Africa (the Maghreb), with Egypt.',
  MA: 'Middle East, ruled by John 2026-11-26 (drafted as Africa). As Algeria.',
  TN: 'Middle East, ruled by John 2026-11-26 (drafted as Africa). As Algeria.',
  LY: 'Middle East, ruled by John 2026-11-26 (drafted as Africa). As Algeria.',
  SD: 'Africa; alternative Middle East. Arab League member, in Africa.',
  DJ: 'Africa; alternative Middle East. Arab League member, in the Horn of Africa.',
  GL: 'Americas; alternative Europe & UK. North American geography, a Danish territory.',
  FK: 'Americas; alternative Europe & UK. South American geography, a UK territory.',
  GS: 'Americas; alternative Europe & UK. As the Falklands.',
  BV: 'Europe & UK; alternative Africa. Uninhabited Norwegian dependency in the South Atlantic.',
  SH: 'Africa; alternative Europe & UK. South Atlantic UK territory, nearest Africa.',
  IO: 'APAC; alternative Africa. Indian Ocean UK territory.',
  TF: 'APAC; alternative Africa. Southern Indian Ocean French territory, with Heard Island.',
  UM: 'APAC; alternative Americas. US territories, almost all in the Pacific.',
  AQ: 'APAC; alternative none fits. Antarctica belongs to no region; listed so the list is complete.',
}

const q = (s) => `'${s.replace(/'/g, "''")}'`
const VERSION = '20261126000004'
const NAME = `${VERSION}_country_regions_iso_seed`
const C_SEED = new Set(['Iceland', 'Singapore'])

export function migration() {
  const rows = ISO.map(([code, name, region], i) =>
    `  (${q(name)}, ${q(region)})${i === ISO.length - 1 ? '' : ','}  -- ${code}${BORDERLINE.has(code) ? ' BORDERLINE' : ''}`)
  return `-- TIDY_1 migration D (John, 2026-11-26): seed country_regions with the full
-- ISO 3166-1 list (${ISO.length} entries), each mapped to one of the five regions.
--
-- A DRAFT for review. Generated by scripts/tidy-1/gen-migration-d.mjs, which
-- writes this file and its rollback from one list; edit the list, never this.
--
-- IDEMPOTENT AND NEVER OVERWRITING (the ruling): a country already in the
-- table, by the case-insensitive unique index, is skipped by ON CONFLICT DO
-- NOTHING, so a region an admin has changed stands, and C's two seed rows
-- (Iceland, Singapore) are left exactly as they are.
--
-- NO LEDGER ROW IN THIS FILE (CLAUDE.md Architecture 10, corrected
-- 2026-09-08): applied by hand, record the version as a separate statement
-- after the apply.
--
-- Names are common English short names, as typed into the combobox. Rows
-- marked BORDERLINE are judgements listed for John's ruling.
--
-- Not parse-checked: this session reaches Postgres only through PostgREST
-- (CLAUDE.md build discipline 14).

insert into public.country_regions (country, region)
values
${rows.join('\n')}
on conflict do nothing;

notify pgrst, 'reload schema';
`
}

export function rollback() {
  const mine = ISO.filter(([, name]) => !C_SEED.has(name))
  const pairs = mine.map(([code, name, region], i) =>
    `  (${q(name)}, ${q(region)})${i === mine.length - 1 ? '' : ','}  -- ${code}`)
  return `-- Rollback of ${NAME}.sql (TIDY_1 migration D).
--
-- Generated with the migration from one list by scripts/tidy-1/gen-migration-d.mjs.
--
-- REMOVES ONLY WHAT D WROTE AND NOBODY HAS TOUCHED SINCE: a row still holding
-- exactly D's (country, region) pair AND no updated_by. An admin's change sets
-- updated_by (the update policy requires updated_by = auth.uid()), so a row an
-- admin changed is kept, and so is a row an admin added. C's two seed rows,
-- Iceland and Singapore, are not D's and are not listed.
--
-- Then D's own ledger row, as the other rollbacks in this directory do.

delete from public.country_regions
where updated_by is null
  and (country, region) in (
${pairs.join('\n')}
  );

delete from supabase_migrations.schema_migrations where version = '${VERSION}';

notify pgrst, 'reload schema';
`
}

const isMain = import.meta.url === `file://${process.argv[1]}`
if (isMain) {
  const files = {
    [`supabase/migrations/${NAME}.sql`]: migration(),
    [`supabase/rollbacks/${NAME}.rollback.sql`]: rollback(),
  }
  const codes = new Set(ISO.map(([c]) => c))
  if (codes.size !== ISO.length) { console.error('a code appears twice'); process.exit(1) }
  if (process.argv.includes('--check')) {
    let bad = 0
    for (const [p, body] of Object.entries(files)) {
      let now = ''
      try { now = readFileSync(p, 'utf8') } catch { /* absent */ }
      if (now !== body) { console.error(`differs from its generator: ${p}`); bad++ }
    }
    process.exit(bad ? 1 : 0)
  }
  for (const [p, body] of Object.entries(files)) writeFileSync(p, body)
  console.log(`entries ${ISO.length}, borderline ${BORDERLINE.size}, rollback rows ${ISO.length - C_SEED.size}`)
  for (const code of BORDERLINE) {
    const [, name, region] = ISO.find(([c]) => c === code)
    console.log(`BORDERLINE ${code} ${name}: ${region}. ${WHY[code] ?? 'NO REASON RECORDED'}`)
  }
}
