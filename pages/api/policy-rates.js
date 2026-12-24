// pages/api/policy-rates.js — Taux directeurs réels (BIS). Usage : /api/policy-rates
import { getPolicyRates } from '../../lib/policy-rates'

export const config = { maxDuration: 30 }

export default async function handler(req, res) {
  try {
    const d = await getPolicyRates()
    res.setHeader('Cache-Control', 's-maxage=21600, stale-while-revalidate=43200')
    res.status(200).json({ ok: true, source: 'BIS', ...d, updated: new Date().toISOString() })
  } catch (e) {
    res.status(200).json({ ok: false, error: String(e && e.message || e) })
  }
}
