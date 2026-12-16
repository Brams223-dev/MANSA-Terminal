// pages/api/inst13f.js — Positions des gros institutionnels (formulaire 13F de la SEC, EDGAR)
// Usage : /api/inst13f?cik=1067983
// Source officielle et gratuite : data.sec.gov / sec.gov/Archives. Publié chaque trimestre (délai légal : 45 jours).
// Le nom de l'institution vient de la SEC elle-même. Rien n'est inventé : en cas d'échec, erreur renvoyée.

export const config = { maxDuration: 30 }

const UA = 'MansaTerminal/1.0 (processtradinglife@gmail.com)'

// Mots-clés cherchés dans le nom de l'émetteur (ETF liés or / dollar / indices / devises / taux)
const TARGETS = [
  ['OR', ['SPDR GOLD', 'ISHARES GOLD', 'SPROTT PHYSICAL GOLD', 'ABRDN PHYSICAL GOLD']],
  ['S&P 500', ['SPDR S&P 500', 'ISHARES CORE S&P 500', 'VANGUARD S&P 500']],
  ['NASDAQ 100', ['INVESCO QQQ', 'POWERSHARES QQQ']],
  ['DOLLAR US', ['INVESCO DB US DOLLAR', 'UUP']],
  ['EURO', ['CURRENCYSHARES EURO', 'INVESCO CURRENCYSHARES EURO']],
  ['YEN', ['CURRENCYSHARES JAPANESE', 'INVESCO CURRENCYSHARES JAPANESE']],
  ['OBLIG. LONGUES', ['ISHARES 20+ YEAR', 'ISHARES 7-10', 'ISHARES 1-3 YEAR']],
]

async function get(url, asJson) {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), 12000)
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' }, signal: ctl.signal })
    if (!r.ok) throw new Error('SEC HTTP ' + r.status + ' (' + url.split('/').slice(-1)[0] + ')')
    return asJson ? await r.json() : await r.text()
  } finally { clearTimeout(t) }
}

const tag = (s, n) => {
  const m = s.match(new RegExp('<(?:\\w+:)?' + n + '>\\s*([\\s\\S]*?)\\s*</(?:\\w+:)?' + n + '>', 'i'))
  return m ? m[1] : ''
}

function parseInfoTable(xml) {
  const out = {}
  const re = /<(?:\w+:)?infoTable>([\s\S]*?)<\/(?:\w+:)?infoTable>/gi
  let m
  while ((m = re.exec(xml))) {
    const b = m[1]
    if (tag(b, 'putCall')) continue // on ne garde que les titres détenus (pas les options)
    const cusip = tag(b, 'cusip')
    let name = tag(b, 'nameOfIssuer').replace(/&amp;/g, '&')
    const cls = tag(b, 'titleOfClass').replace(/&amp;/g, '&')
    if (cls && !/^(COM|COMMON|CL [A-C]|CLASS [A-C]|ORD|SHS|COM.*)$/i.test(cls) && !name.toUpperCase().includes(cls.toUpperCase())) name += ' · ' + cls
    const value = Number(tag(b, 'value')) || 0
    const shares = Number(tag(b, 'sshPrnamt')) || 0
    const k = cusip || name
    if (!out[k]) out[k] = { name, cusip, value: 0, shares: 0 }
    out[k].value += value
    out[k].shares += shares
  }
  return out
}

async function loadFiling(cik, f) {
  const base = `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${f.acc.replace(/-/g, '')}/`
  const idx = await get(base + 'index.json', true)
  const files = (idx.directory && idx.directory.item) || []
  const xmls = files.filter(x => /\.xml$/i.test(x.name) && !/primary_doc/i.test(x.name))
  if (!xmls.length) throw new Error('table des positions introuvable')
  // le plus gros fichier xml = la table des positions
  xmls.sort((a, b) => Number(b.size || 0) - Number(a.size || 0))
  const xml = await get(base + xmls[0].name, false)
  return parseInfoTable(xml)
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Cache-Control', 's-maxage=21600, stale-while-revalidate=3600')
  try {
    // mode vérification : /api/inst13f?names=1067983,1350694 → renvoie seulement les noms officiels SEC
    if (req.query.names) {
      const ids = String(req.query.names).split(',').map(x => x.replace(/\D/g, '')).filter(Boolean).slice(0, 40)
      const out = await Promise.all(ids.map(async id => {
        try {
          const sb = await get(`https://data.sec.gov/submissions/CIK${id.padStart(10, '0')}.json`, true)
          const f = sb.filings.recent
          const i = f.form.indexOf('13F-HR')
          return { cik: id, name: sb.name, last13F: i >= 0 ? f.reportDate[i] : null }
        } catch (e) { return { cik: id, error: e.message } }
      }))
      return res.status(200).json({ ok: true, names: out })
    }
    const cik = String(req.query.cik || '').replace(/\D/g, '')
    if (!cik) return res.status(400).json({ ok: false, error: 'cik manquant' })
    const sub = await get(`https://data.sec.gov/submissions/CIK${cik.padStart(10, '0')}.json`, true)
    const r = sub.filings.recent
    const list = []
    for (let i = 0; i < r.form.length && list.length < 2; i++) {
      if (r.form[i] === '13F-HR') list.push({ acc: r.accessionNumber[i], filed: r.filingDate[i], period: r.reportDate[i] })
    }
    if (!list.length) throw new Error('aucun 13F-HR trouvé')
    const now = await loadFiling(cik, list[0])
    let prev = null
    if (list[1]) { try { prev = await loadFiling(cik, list[1]) } catch (e) { prev = null } }

    const total = Object.values(now).reduce((s, x) => s + x.value, 0)
    const rows = Object.entries(now).map(([k, x]) => {
      const p = prev && prev[k]
      let move = prev ? 'NOUVEAU' : ''
      let pct = null
      if (p && p.shares > 0) {
        pct = Math.round(((x.shares - p.shares) / p.shares) * 1000) / 10
        move = pct > 1 ? 'ACHAT' : pct < -1 ? 'VENTE' : 'STABLE'
      }
      return { name: x.name, value: x.value, shares: x.shares, prevShares: p ? p.shares : null, pct, move }
    }).sort((a, b) => b.value - a.value)

    // positions sorties du portefeuille (présentes avant, absentes maintenant)
    const exits = prev ? Object.entries(prev).filter(([k]) => !now[k]).map(([, x]) => ({ name: x.name, value: x.value }))
      .sort((a, b) => b.value - a.value).slice(0, 5) : []

    const targets = TARGETS.map(([label, keys]) => {
      const hit = rows.filter(x => keys.some(kw => x.name.toUpperCase().includes(kw)))
      if (!hit.length) return null
      const v = hit.reduce((s, x) => s + x.value, 0)
      const sh = hit.reduce((s, x) => s + x.shares, 0)
      const ps = hit.every(x => x.prevShares != null) ? hit.reduce((s, x) => s + x.prevShares, 0) : null
      const pct = ps ? Math.round(((sh - ps) / ps) * 1000) / 10 : null
      return { label, names: hit.map(x => x.name), value: v, shares: sh, pct }
    }).filter(Boolean)

    return res.status(200).json({
      ok: true,
      institution: sub.name,
      cik: cik,
      filed: list[0].filed,
      period: list[0].period,
      prevPeriod: list[1] ? list[1].period : null,
      totalValue: total,
      nbPositions: rows.length,
      top: rows.slice(0, 10),
      exits,
      targets,
      updated: new Date().toISOString(),
    })
  } catch (err) {
    console.error('[INST13F]', err.message)
    return res.status(502).json({ ok: false, error: err.message })
  }
}
