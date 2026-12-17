// pages/api/sec-activists.js — Gros actionnaires qui entrent ou sortent d'une entreprise (SCHEDULE 13D et 13G, SEC EDGAR)
// Usage : /api/sec-activists
// 13D = un investisseur dépasse 5 % et peut vouloir peser (délai : 5 jours ouvrés). 13G = même seuil, version passive.
// Source officielle et gratuite : flux des derniers dépôts de la SEC + document officiel de chaque dépôt (pourcentage détenu).
// Le sens (hausse / baisse) = comparaison avec le dépôt précédent du même investisseur sur la même société. Rien n'est inventé.

export const config = { maxDuration: 30 }

const UA = 'MansaTerminal/1.0 (processtradinglife@gmail.com)'
const BIG = ['MILLENNIUM', 'CITADEL', 'BLACKROCK', 'VANGUARD', 'JPMORGAN', 'GOLDMAN', 'MORGAN STANLEY', 'ELLIOTT', 'ICAHN', 'PERSHING', 'THIRD POINT', 'SOROS', 'BERKSHIRE', 'SHAW', 'TWO SIGMA', 'POINT72', 'BRIDGEWATER', 'RENAISSANCE', 'TIGER GLOBAL', 'COATUE', 'VIKING', 'AQR', 'UBS', 'BARCLAYS', 'DEUTSCHE', 'BNP', 'FIDELITY', 'STATE STREET', 'NORGES', 'DRUCKENMILLER', 'DUQUESNE', 'APPALOOSA', 'JANE STREET', 'SUSQUEHANNA', 'BANK OF AMERICA', 'CITIGROUP', 'WELLS FARGO', 'SABA', 'STARBOARD', 'TRIAN', 'VALUEACT', 'ENGINE CAPITAL']

async function get(url, json) {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), 10000)
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' }, signal: ctl.signal })
    if (!r.ok) throw new Error('SEC HTTP ' + r.status)
    return json ? await r.json() : await r.text()
  } finally { clearTimeout(t) }
}
const dec = s => String(s || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
const tag = (s, n) => { const m = String(s).match(new RegExp('<' + n + '>\\s*([\\s\\S]*?)\\s*</' + n + '>', 'i')); return m ? m[1] : '' }
const tagAll = (s, n) => { const o = [], re = new RegExp('<' + n + '>\\s*([\\s\\S]*?)\\s*</' + n + '>', 'gi'); let m; while ((m = re.exec(s))) o.push(m[1]); return o }

function parseAtom(xml, kind) {
  const out = {}
  const re = /<entry>([\s\S]*?)<\/entry>/gi
  let m
  while ((m = re.exec(xml))) {
    const e = m[1]
    const title = dec((e.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1])
    const link = (e.match(/<link[^>]*href="([^"]+)"/i) || [])[1] || ''
    const upd = (e.match(/<updated>([\s\S]*?)<\/updated>/i) || [])[1] || ''
    const t = title.match(/^(.*?) - (.*) \((\d{10})\) \((Subject|Filed by)\)/i)
    if (!t) continue
    const acc = (link.match(/(\d{18})/) || [link])[0] || link
    const o = out[acc] || (out[acc] = { form: t[1], kind, date: upd.slice(0, 10), company: '', filer: '', link })
    if (/subject/i.test(t[4])) o.company = dec(t[2]); else o.filer = dec(t[2])
  }
  return Object.values(out).filter(o => o.company && o.filer)
}

function parseDoc(xml) {
  const pcts = tagAll(xml, 'percentOfClass').concat(tagAll(xml, 'classPercent')).map(parseFloat).filter(x => !isNaN(x))
  const shs = tagAll(xml, 'aggregateAmountOwned').concat(tagAll(xml, 'reportingPersonBeneficiallyOwnedAggregateNumberOfShares')).map(parseFloat).filter(x => !isNaN(x))
  const ic = tag(tag(xml, 'issuerInfo') || xml, 'issuerCIK') || tag(xml, 'issuerCik')
  return {
    issuerCik: ic ? String(parseInt(ic, 10)) : '',
    issuerName: dec(tag(tag(xml, 'issuerInfo'), 'issuerName') || tag(xml, 'issuerName')),
    filerCik: String(parseInt(tag(tag(xml, 'filerCredentials'), 'cik') || '0', 10) || ''),
    pct: pcts.length ? Math.max(...pcts) : null,
    shares: shs.length ? Math.max(...shs) : null,
  }
}

let TICKERS = null
async function tickers() {
  if (TICKERS) return TICKERS
  const j = await get('https://www.sec.gov/files/company_tickers.json', true)
  const m = {}
  Object.values(j).forEach(x => { if (!m[x.cik_str]) m[x.cik_str] = x.ticker })
  return (TICKERS = m)
}

async function enrich(row, tk) {
  const mm = row.link.match(/\/data\/(\d+)\/(\d{18})\//)
  if (!mm) return row
  const accNow = mm[2]
  try {
    const cur = parseDoc(await get('https://www.sec.gov/Archives/edgar/data/' + mm[1] + '/' + accNow + '/primary_doc.xml'))
    row.pct = cur.pct; row.shares = cur.shares
    if (cur.issuerName) row.company = cur.issuerName
    if (cur.issuerCik) { row.ticker = tk[cur.issuerCik] || ''; }
    row.amend = /\/A\b/.test(row.form)
    if (row.amend && cur.filerCik && cur.issuerCik) {
      const sub = await get('https://data.sec.gov/submissions/CIK' + cur.filerCik.padStart(10, '0') + '.json', true)
      const r = sub.filings && sub.filings.recent
      if (r) {
        let tried = 0
        for (let i = 0; i < r.form.length && tried < 6; i++) {
          if (!/^SCHEDULE 13[DG]/.test(r.form[i])) continue
          const acc = r.accessionNumber[i].replace(/-/g, '')
          if (acc === accNow || r.filingDate[i] > row.date) continue
          tried++
          try {
            const pv = parseDoc(await get('https://www.sec.gov/Archives/edgar/data/' + cur.filerCik + '/' + acc + '/primary_doc.xml'))
            if (pv.issuerCik === cur.issuerCik) { row.prevPct = pv.pct; row.prevShares = pv.shares; break }
          } catch (e) { /* dépôt précédent illisible : on passe au suivant */ }
        }
      }
    }
  } catch (e) { /* ligne gardée sans détail */ }
  return row
}

async function pool(items, n, fn) {
  let i = 0
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; await fn(items[k]) } }))
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=1800')
  try {
    const base = 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&company=&dateb=&owner=include&start=0&count=60&output=atom&type='
    const r = await Promise.allSettled([get(base + encodeURIComponent('SCHEDULE 13D')), get(base + encodeURIComponent('SCHEDULE 13G'))])
    if (r[0].status === 'rejected' && r[1].status === 'rejected') throw new Error(String(r[0].reason && r[0].reason.message || r[0].reason))
    const d13 = r[0].status === 'fulfilled' ? parseAtom(r[0].value, 'D') : []
    const g13 = r[1].status === 'fulfilled' ? parseAtom(r[1].value, 'G') : []
    const all = d13.slice(0, 25).concat(g13.slice(0, 25)).map(o => { const up = o.filer.toUpperCase(); o.big = BIG.some(k => up.includes(k)); return o })
    all.sort((a, b) => (b.big ? 1 : 0) - (a.big ? 1 : 0) || b.date.localeCompare(a.date))
    const rows = all.slice(0, 16)
    let tk = {}
    try { tk = await tickers() } catch (e) { /* sans symbole boursier */ }
    await pool(rows, 4, row => enrich(row, tk))
    res.status(200).json({ ok: true, rows, updated: new Date().toISOString() })
  } catch (e) {
    res.status(200).json({ ok: false, error: String(e && e.message || e) })
  }
}
