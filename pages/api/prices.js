// pages/api/prices.js — Prix réels (TwelveData /quote en lot) pour le ticker et le scanner FX
// Un seul appel amont partagé par tous les visiteurs (cache CDN). Aucune valeur inventée.
// Durée du cache : variable PRICES_TTL (secondes, défaut 300). Plan gratuit TwelveData : 8 crédits/min, 800/jour.

const SYMBOLS = ['EUR/USD', 'GBP/USD', 'USD/JPY', 'XAU/USD', 'AUD/USD', 'USD/CHF', 'NZD/USD', 'USD/CAD']

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  const ttl = Math.max(30, parseInt(process.env.PRICES_TTL || '300', 10) || 300)
  res.setHeader('Cache-Control', `s-maxage=${ttl}, stale-while-revalidate=${ttl * 2}`)
  const key = process.env.TWELVE_DATA_KEY
  if (!key) return res.status(500).json({ ok: false, error: 'TWELVE_DATA_KEY manquante' })
  try {
    const url = `https://api.twelvedata.com/quote?symbol=${encodeURIComponent(SYMBOLS.join(','))}&apikey=${key}`
    const r = await fetch(url, { signal: AbortSignal.timeout(12000) })
    const j = await r.json()
    const rows = j && j.symbol ? { [j.symbol]: j } : j
    const prices = {}
    for (const s of SYMBOLS) {
      const q = rows && rows[s]
      if (!q || q.code || q.status === 'error') continue
      const price = parseFloat(q.close)
      if (!isFinite(price)) continue
      prices[s] = {
        price,
        chg: parseFloat(q.percent_change) || 0,
        open: q.is_market_open === true,
        t: q.timestamp ? q.timestamp * 1000 : null,
      }
    }
    if (!Object.keys(prices).length) {
      return res.status(502).json({ ok: false, error: (j && j.message) || 'Aucun prix reçu' })
    }
    return res.status(200).json({ ok: true, prices, updated: new Date().toISOString() })
  } catch (e) {
    return res.status(502).json({ ok: false, error: e.message })
  }
}
