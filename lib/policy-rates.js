// lib/policy-rates.js — Taux directeurs réels des banques centrales (BIS, Banque des règlements internationaux)
// Source officielle et gratuite : stats.bis.org, jeu « Central bank policy rates » (journalier).
// Rien n'est inventé : si la BIS ne répond pas, l'erreur est renvoyée.

const AREAS = ['US', 'XM', 'GB', 'JP', 'CH', 'AU', 'CA', 'NZ', 'CN']

function parseCsv(text) {
  const lines = text.trim().split(/\r?\n/)
  const head = lines[0].split(',').map(s => s.replace(/"/g, ''))
  const ia = head.indexOf('REF_AREA'), it = head.indexOf('TIME_PERIOD'), iv = head.indexOf('OBS_VALUE')
  if (ia < 0 || it < 0 || iv < 0) throw new Error('format BIS inattendu : ' + head.join('|').slice(0, 120))
  const out = {}
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(',').map(s => s.replace(/"/g, ''))
    const v = parseFloat(c[iv])
    if (isNaN(v)) continue
    ;(out[c[ia]] = out[c[ia]] || []).push({ d: c[it], v })
  }
  return out
}

export async function getPolicyRates() {
  const start = new Date(Date.now() - 800 * 86400000).toISOString().slice(0, 10)
  const url = 'https://stats.bis.org/api/v2/data/dataflow/BIS/WS_CBPOL/1.0/D.' + AREAS.join('+') + '?startPeriod=' + start + '&format=csv'
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), 15000)
  let text
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'MansaTerminal/1.0', Accept: 'text/csv' }, signal: ctl.signal })
    if (!r.ok) throw new Error('BIS HTTP ' + r.status)
    text = await r.text()
  } finally { clearTimeout(t) }
  const raw = parseCsv(text)
  const banks = {}
  let asOf = ''
  Object.keys(raw).forEach(a => {
    const s = raw[a].sort((x, y) => x.d.localeCompare(y.d))
    const last = s[s.length - 1]
    const changes = []
    for (let i = 1; i < s.length; i++) {
      if (Math.abs(s[i].v - s[i - 1].v) > 0.001) changes.push({ date: s[i].d, rate: s[i].v, bp: Math.round((s[i].v - s[i - 1].v) * 100) })
    }
    const yearAgo = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10)
    const ref = s.filter(x => x.d <= yearAgo).pop() || s[0]
    if (last.d > asOf) asOf = last.d
    banks[a] = { rate: last.v, asOf: last.d, prev: changes.length ? changes[changes.length - 1].rate - changes[changes.length - 1].bp / 100 : last.v, lastChange: changes.length ? changes[changes.length - 1] : null, changes: changes.slice(-10).reverse(), net12m: Math.round((last.v - ref.v) * 100) / 100 }
  })
  return { asOf, banks }
}
