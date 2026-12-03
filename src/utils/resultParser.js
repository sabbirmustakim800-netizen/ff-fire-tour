/**
 * Result text parser.
 *
 * Admin can paste any of these shapes (one player per line) and the panel
 * builds a preview table before paying:
 *
 *   1. Sabbir 12
 *   #2 Rakib (456789123) - 8 kills
 *   Sabbir | 456789123 | 12 | 1
 *   Sabbir\t12
 *   123456789  Sabbir  7 kills
 */
const UID_RE = /\b(\d{6,12})\b/

function cleanLine(line) {
  return line
    .replace(/[\u200b-\u200f\u202a-\u202e]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function parseResultText(text) {
  const rows = []
  const lines = String(text || '').split(/\r?\n/)

  for (const raw of lines) {
    const line = cleanLine(raw)
    if (!line) continue
    if (/^(serial|rank|player|name|uid|kills?)\b/i.test(line) && !/\d/.test(line)) continue

    const cells = line.split(/\s*[|,\t;]\s*/).map(s => s.trim()).filter(Boolean)
    const head = cells.length > 1 ? cells : [line]

    let rank = null
    let uid = ''
    let kills = null

    // rank: leading "1." "#2" "01 -" or a lone first cell
    const rankMatch = line.match(/^#?\s*(\d{1,3})\s*[.)\-:|]/)
    if (rankMatch) rank = Number(rankMatch[1])
    else if (head.length > 2 && /^\d{1,3}$/.test(head[0])) rank = Number(head[0])

    // explicit kills
    const killMatch = line.match(/(\d{1,3})\s*(?:kill|kills|কিল)/i)
    if (killMatch) kills = Number(killMatch[1])

    // uid: standalone 6-12 digit number
    const uidMatch = line.match(UID_RE)
    if (uidMatch) uid = uidMatch[1]

    if (kills === null) {
      // trailing numbers, last one that is not the uid / rank
      const nums = [...line.matchAll(/\b(\d{1,3})\b/g)].map(m => Number(m[1]))
      const usable = nums.filter(n => String(n) !== uid && n !== rank)
      if (usable.length) kills = usable[usable.length - 1]
    }

    // name: strip rank prefix, numbers, uid and kill labels
    let name = line
      .replace(/^#?\s*\d{1,3}\s*[.)\-:|]\s*/, '')
      .replace(/\b\d{6,12}\b/g, ' ')
      .replace(/(\d{1,3})\s*(?:kill|kills|কিল)/gi, ' ')
      .replace(/\b\d{1,3}\b/g, ' ')
      .replace(/[|,\t;:\-–—]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()

    if (!name && cells.length) name = cleanLine(cells.find(c => /[a-z\u0980-\u09FF]/i.test(c)) || '')
    if (!name && !uid) continue

    rows.push({
      name,
      uid,
      kills: Math.max(0, Math.floor(kills || 0)),
      rank: rank && rank > 0 ? rank : null,
      raw: line,
    })
  }

  return rows
}

const norm = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9\u0980-\u09FF]/g, '')
const digits = (v) => String(v || '').replace(/\D/g, '')

/** Finds the registration row for a parsed result row (UID first, then name). */
export function matchRegistration(row, regs = []) {
  if (row.uid) {
    const byUid = regs.find(r => digits(r.ffUid) === row.uid)
    if (byUid) return byUid
  }
  const name = norm(row.name)
  if (!name) return null
  return regs.find(r => norm(r.ffName) === name)
    || regs.find(r => norm(r.ffName).includes(name) || name.includes(norm(r.ffName)))
    || null
}

/** kills × perKill + winner bonus for rank 1. */
export function calcRowPayout(row, { perKill = 0, winPrize = 0, payWinner = true, rankBonuses = null } = {}) {
  const killAmount = Math.max(0, Math.floor(Number(row.kills) || 0)) * Math.max(0, Number(perKill) || 0)
  let bonus = 0
  if (rankBonuses && row.rank && Number(rankBonuses[String(row.rank)])) bonus = Number(rankBonuses[String(row.rank)])
  else if (payWinner && row.rank === 1) bonus = Math.max(0, Number(winPrize) || 0)
  return { killAmount, bonus, total: killAmount + bonus }
}
