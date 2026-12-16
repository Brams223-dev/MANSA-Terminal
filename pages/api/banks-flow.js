// pages/api/banks-flow.js — Positions des « Dealers » (desks des banques) — CFTC Traders in Financial Futures
// Source : Socrata publicreporting.cftc.gov (TFF, futures seuls). Gratuit, sans clé.
// Positions mesurées le mardi, publiées le vendredi 15h30 (heure de New York).
// Aucune donnée inventée : en cas d'échec de la source, la route renvoie une erreur.

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=600')
  try {
    const data = await fetchBanks()
    return res.status(200).json({ ok: true, data, updated: new Date().toISOString() })
  } catch (err) {
    console.error('[BANKS-FLOW]', err.message)
    return res.status(502).json({ ok: false, error: err.message })
  }
}

// préfixes des contrats CME → code devise
const PREFIX = [
  ['EURO FX - CHICAGO', 'EUR'],
  ['BRITISH POUND STERLING - CHICAGO', 'GBP'],
  ['BRITISH POUND - CHICAGO', 'GBP'],
  ['JAPANESE YEN - CHICAGO', 'JPY'],
  ['SWISS FRANC - CHICAGO', 'CHF'],
  ['CANADIAN DOLLAR - CHICAGO', 'CAD'],
  ['AUSTRALIAN DOLLAR - CHICAGO', 'AUD'],
  ['NEW ZEALAND DOLLAR - CHICAGO', 'NZD'],
  ['NZ DOLLAR - CHICAGO', 'NZD'],
  ['U.S. DOLLAR INDEX - ICE', 'USD'],
  ['USD INDEX - ICE', 'USD'],
  ['DOLLAR INDEX - ICE', 'USD'],
]
const DATASETS = ['gpe5-46if', 'yw9f-hn96'] // TFF futures seuls, puis futures + options

async function fetchBanks() {
  const like = PREFIX.map(([p]) => `market_and_exchange_names like '${p}%'`).join(' OR ')
  let rows = null, lastErr = ''
  for (const id of DATASETS) {
    const url = `https://publicreporting.cftc.gov/resource/${id}.json` +
      `?$where=${encodeURIComponent(like)}` +
      `&$order=report_date_as_yyyy_mm_dd DESC&$limit=400`
    try {
      const r = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) })
      if (!r.ok) { lastErr = `CFTC HTTP ${r.status}`; continue }
      const j = await r.json()
      if (Array.isArray(j) && j.length) { rows = j; break }
    } catch (e) { lastErr = e.message }
  }
  if (!rows) throw new Error(lastErr || 'Aucune donnée CFTC')

  const n = v => parseInt(v || 0, 10) || 0
  const byCur = {}
  for (const r of rows) {
    const hit = PREFIX.find(([p]) => String(r.market_and_exchange_names || '').startsWith(p))
    if (!hit) continue
    const c = hit[1]
    byCur[c] = byCur[c] || []
    if (byCur[c].length >= 8) continue
    const date = String(r.report_date_as_yyyy_mm_dd || '').slice(0, 10)
    if (byCur[c].some(w => w.date === date)) continue
    byCur[c].push({
      date,
      dealerLong: n(r.dealer_positions_long_all),
      dealerShort: n(r.dealer_positions_short_all),
      dealerChgLong: n(r.change_in_dealer_long_all),
      dealerChgShort: n(r.change_in_dealer_short_all),
      amNet: n(r.asset_mgr_positions_long) - n(r.asset_mgr_positions_short),
      lmNet: n(r.lev_money_positions_long) - n(r.lev_money_positions_short),
      oi: n(r.open_interest_all),
    })
  }
  const out = {}
  for (const [c, weeks] of Object.entries(byCur)) {
    weeks.sort((a, b) => (a.date < b.date ? 1 : -1))
    out[c] = weeks.map(w => ({
      date: w.date,
      dealerNet: w.dealerLong - w.dealerShort,
      dealerLong: w.dealerLong,
      dealerShort: w.dealerShort,
      dealerChange: w.dealerChgLong - w.dealerChgShort,
      amNet: w.amNet,
      lmNet: w.lmNet,
      oi: w.oi,
    }))
  }
  if (!Object.keys(out).length) throw new Error('Aucune devise reconnue dans la réponse CFTC')
  return out
}
