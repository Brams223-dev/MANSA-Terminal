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

function summarize(raw) {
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

async function getFromBis() {
  const start = new Date(Date.now() - 800 * 86400000).toISOString().slice(0, 10)
  const keys = 'D.' + AREAS.join('+')
  const urls = [
    'https://stats.bis.org/api/v2/data/dataflow/BIS/WS_CBPOL/1.0/' + keys + '?startPeriod=' + start + '&format=csv',
    'https://stats.bis.org/api/v2/data/dataflow/BIS/WS_CBPOL/1.0/' + keys + '?startPeriod=' + start + '&format=csvdata',
    'https://stats.bis.org/api/v1/data/WS_CBPOL/' + keys + '/all?startPeriod=' + start + '&format=csv',
  ]
  let text = '', errs = []
  for (const url of urls) {
    const ctl = new AbortController()
    const t = setTimeout(() => ctl.abort(), 9000)
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; MansaTerminal/1.0)', Accept: 'text/csv,*/*' }, signal: ctl.signal })
      const body = await r.text()
      if (r.ok && body.indexOf('OBS_VALUE') >= 0) { text = body; break }
      errs.push('HTTP ' + r.status + ' ' + body.slice(0, 80).replace(/\s+/g, ' '))
    } catch (e) { errs.push(String(e.message || e)) } finally { clearTimeout(t) }
  }
  if (!text) throw new Error('BIS indisponible : ' + errs.join(' | '))
  return summarize(parseCsv(text))
}


// Secours : FRED (St. Louis Fed), CSV public sans clé
const FRED = { US: 'DFEDTARU', XM: 'ECBDFR' } // seules séries FRED à jour (les séries OECD s'arrêtent en 2023)

async function getFromFred() {
  const start = new Date(Date.now() - 800 * 86400000).toISOString().slice(0, 10)
  const out = {}, errs = []
  await Promise.all(Object.keys(FRED).map(async a => {
    const ctl = new AbortController()
    const t = setTimeout(() => ctl.abort(), 12000)
    try {
      const r = await fetch('https://fred.stlouisfed.org/graph/fredgraph.csv?id=' + FRED[a] + '&cosd=' + start, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; MansaTerminal/1.0)' }, signal: ctl.signal })
      const body = await r.text()
      if (!r.ok) { errs.push(a + ' HTTP ' + r.status); return }
      const rows = body.trim().split(/\r?\n/).slice(1).map(l => l.split(',')).map(c => ({ d: c[0], v: parseFloat(c[1]) })).filter(x => !isNaN(x.v))
      if (rows.length && (Date.now() - new Date(rows[rows.length - 1].d).getTime()) < 20 * 86400000) out[a] = rows
    } catch (e) { errs.push(a + ' ' + (e.message || e)) } finally { clearTimeout(t) }
  }))
  if (!Object.keys(out).length) throw new Error('FRED indisponible : ' + errs.join(' | '))
  return { raw: out, source: 'FRED' }
}

export async function getPolicyRates() {
  let raw, source, bisErr = ''
  try { const r = await getFromBis(); return { ...r, source: 'BIS' } } catch (e) { bisErr = String(e.message || e).slice(0, 160) }
  const f = await getFromFred()
  return { ...summarize(f.raw), source: 'FRED', bisErr }
}
