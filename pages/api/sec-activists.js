// pages/api/sec-activists.js — Gros actionnaires qui entrent ou sortent d'une entreprise (SCHEDULE 13D et 13G, SEC EDGAR)
// Usage : /api/sec-activists
// 13D = un investisseur dépasse 5 % et peut vouloir peser (délai : 5 jours ouvrés). 13G = même seuil, version passive.
// Source officielle et gratuite : flux des derniers dépôts de la SEC. Rien n'est inventé.

export const config = { maxDuration: 30 }

const UA = 'MansaTerminal/1.0 (processtradinglife@gmail.com)'

async function get(url) {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), 12000)
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/atom+xml,*/*' }, signal: ctl.signal })
    if (!r.ok) throw new Error('SEC HTTP ' + r.status)
    return await r.text()
  } finally { clearTimeout(t) }
}
const dec = s => String(s || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")

function parse(xml, kind) {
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
    const acc = (link.match(/\/(\d{10}-?\d{2}-?\d{6})/) || link.match(/(\d{18})/) || [link])[0] || link
    const o = out[acc] || (out[acc] = { form: t[1], kind, date: upd.slice(0, 10), company: '', filer: '', link })
    if (/subject/i.test(t[4])) o.company = dec(t[2]); else o.filer = dec(t[2])
  }
  return Object.values(out).filter(o => o.company && o.filer)
}

export default async function handler(req, res) {
  if (req.query.probe) {
    const u = String(req.query.probe)
    if (!/^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/\d+\/\d+\/[\w.-]+$/.test(u)) return res.status(400).json({ ok: false, error: 'url refusée' })
    try { const x = await get(u); return res.status(200).json({ ok: true, len: x.length, head: x.slice(0, Number(req.query.n) || 6000) }) } catch (e) { return res.status(200).json({ ok: false, error: String(e.message || e) }) }
  }
  res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=1800')
  try {
    const base = 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&company=&dateb=&owner=include&start=0&count=60&output=atom&type='
    const r = await Promise.allSettled([get(base + encodeURIComponent('SCHEDULE 13D')), get(base + encodeURIComponent('SCHEDULE 13G'))])
    if (r[0].status === 'rejected' && r[1].status === 'rejected') throw new Error(String(r[0].reason && r[0].reason.message || r[0].reason))
    const d13 = r[0].status === 'fulfilled' ? parse(r[0].value, 'D') : []
    const g13 = r[1].status === 'fulfilled' ? parse(r[1].value, 'G') : []
    res.status(200).json({ ok: true, d: d13.slice(0, 25), g: g13.slice(0, 25), updated: new Date().toISOString() })
  } catch (e) {
    res.status(200).json({ ok: false, error: String(e && e.message || e) })
  }
}
