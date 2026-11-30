import { createUserClient } from '../supabase.js'
import { readCountryRegions } from '../lib/country-regions.js'

// ── GET /api/country-regions (TIDY_1 CR1, John 2026-11-26) ────────────────
//
// The country list both Country comboboxes on the Opportunity Reference tab
// offer, each with the region it sets (CR2). Read as the signed-in user:
// RLS lets any authenticated user read the table (migration 20261126000003).
// Through the one reader the PATCH refusal uses, so the screen offers exactly
// the list the server accepts.
export default async function countryRegionsRoutes(app, opts = {}) {
  const dbFor = opts.dbFor ?? createUserClient
  app.get('/country-regions', async (request, reply) => {
    try {
      return await readCountryRegions(dbFor(request.jwt))
    } catch (err) {
      request.log.error({ err }, 'country regions: read failed')
      return reply.code(500).send({ error: err.message })
    }
  })
}
