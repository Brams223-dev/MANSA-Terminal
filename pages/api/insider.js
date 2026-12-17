// pages/api/insider.js — Achats / ventes des dirigeants (formulaire 4 de la SEC, EDGAR)
// Usage : /api/insider?tk=NVDA
// Source officielle et gratuite. Délai légal : 2 jours ouvrés. Rien n'est inventé : en cas d'échec, erreur renvoyée.

export const config = { maxDuration: 30 }

const UA = 'MansaTerminal/1.0 (processtradinglife@gmail.com)'
const CIK = {
  NVDA: 1045810, AAPL: 320193, MSFT: 789019, AMZN: 1018724, GOOGL: 1652044, META: 1326801,
  TSLA: 1318605, AVGO: 1730168, MU: 723125, AMD: 2488, NFLX: 1065280, ORCL: 1341439,
  JPM: 19617, GS: 886982, V: 1403161, LLY: 59478, WMT: 104169, XOM: 34088,
}

async function get(url, asJson) {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), 12000)
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' }, signal: ctl.signal })
    if (!r.ok) throw new Error('SEC HTTP ' + r.status)
    return asJson ? await r.json() : await r.text()
  } finally { clearTimeout(t) }
}
const tag = (s, n) => {
  const m = s.match(new RegExp('<' + n + '>\\s*([\\s\\S]*?)\\s*</' + n + '>', 'i'))
  return m ? m[1] : ''
}
const val = (s, n) => { const b = tag(s, n); return b ? tag(b, 'value') || b : '' }

function parseForm4(xml) {
  const who = tag(tag(xml, 'reportingOwnerId'), 'rptOwnerName') || '?'
  const rel = tag(xml, 'reportingOwnerRelationship')
  let role = tag(rel, 'officerTitle')
  if (!role) role = /<isDirector>\s*(1|true)/i.test(rel) ? 'Administrateur' : (/<isTenPercentOwner>\s*(1|true)/i.test(rel) ? 'Actionnaire +10 %' : '')
  const out = []
  const re = /<nonDerivativeTransaction>([\s\S]*?)<\/nonDerivativeTransaction>/gi
  let m
  while ((m = re.exec(xml))) {
    const b = m[1]
    const code = tag(tag(b, 'transactionCoding'), 'transactionCode')
    if (code !== 'P' && code !== 'S') continue
    const sh = parseFloat(val(tag(b, 'transactionAmounts'), 'transactionShares')) || 0
    const px = parseFloat(val(tag(b, 'transactionAmounts'), 'transactionPricePerShare')) || 0
    out.push({ date: val(b, 'transactionDate').slice(0, 10), who, role, code, shares: Math.round(sh), price: px, value: Math.round(sh * px) })
  }
  return out
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 's-maxage=1800, stale-while-revalidate=3600')
  const tk = String(req.query.tk || '').toUpperCase()
  const cik = CIK[tk]
  if (!cik) return res.status(400).json({ ok: false, error: 'ticker inconnu', tickers: Object.keys(CIK) })
  try {
    const sub = await get('https://data.sec.gov/submissions/CIK' + String(cik).padStart(10, '0') + '.json', true)
    const rec = sub.filings && sub.filings.recent
    if (!rec) throw new Error('pas de dépôts')
    const limit = new Date(Date.now() - 45 * 86400000).toISOString().slice(0, 10)
    const docs = []
    for (let i = 0; i < rec.form.length && docs.length < 10; i++) {
      if (rec.form[i] === '4' && rec.filingDate[i] >= limit) docs.push({ acc: rec.accessionNumber[i].replace(/-/g, ''), doc: String(rec.primaryDocument[i]).split('/').pop(), filed: rec.filingDate[i] })
    }
    const tx = []
    await Promise.all(docs.map(async d => {
      try {
        const xml = await get('https://www.sec.gov/Archives/edgar/data/' + cik + '/' + d.acc + '/' + d.doc, false)
        parseForm4(xml).forEach(t => tx.push({ ...t, filed: d.filed }))
      } catch (e) { /* un dépôt illisible n'empêche pas les autres */ }
    }))
    tx.sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    res.status(200).json({ ok: true, ticker: tk, company: sub.name, nbForms: docs.length, tx: tx.slice(0, 20), updated: new Date().toISOString() })
  } catch (e) {
    res.status(200).json({ ok: false, error: String(e && e.message || e) })
  }
}
