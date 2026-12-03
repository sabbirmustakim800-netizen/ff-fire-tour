/** Clipboard helper with an old-browser fallback. Resolves true on success. */
export async function copyText(text) {
  const value = String(text ?? '')
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value)
      return true
    }
  } catch { /* fall through to the textarea trick */ }
  try {
    const el = document.createElement('textarea')
    el.value = value
    el.setAttribute('readonly', '')
    el.style.position = 'fixed'
    el.style.opacity = '0'
    document.body.appendChild(el)
    el.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(el)
    return ok
  } catch {
    return false
  }
}

export function formatMoney(v) {
  if (v === null || v === undefined || v === '') return 'TBA'
  const n = Number(v)
  if (Number.isFinite(n)) return `${n}৳`
  return String(v)
}

export function normStatus(s) {
  return (s || 'upcoming').toString().toLowerCase()
}

export function regStatusLabel(s) {
  const v = (s || '').toLowerCase()
  if (v === 'approved') return 'Approved'
  if (v === 'rejected') return 'Rejected'
  if (v === 'pending') return 'Pending'
  if (v === 'cancelled') return 'Cancelled'
  if (v === 'refunded') return 'Refunded'
  if (v === 'completed') return 'Prize Paid'
  return 'Joined'
}

/** Firestore Timestamp / ISO string / number -> epoch ms (0 when missing). */
export function parseTime(v) {
  if (!v) return 0
  if (typeof v === 'number') return v
  if (typeof v?.toMillis === 'function') return v.toMillis()
  if (typeof v?.seconds === 'number') return v.seconds * 1000
  const ms = Date.parse(v)
  return Number.isFinite(ms) ? ms : 0
}

export function formatDateTime(v) {
  const ms = parseTime(v)
  if (!ms) return typeof v === 'string' && v ? v : 'TBA'
  const d = new Date(ms)
  return d.toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true,
  })
}

/** "2d 04h 11m 09s" style label used for compact list rows. */
export function countdownLabel(startAt, now = Date.now()) {
  const start = parseTime(startAt)
  if (!start) return ''
  const diff = start - now
  if (diff <= 0) return 'শুরু হয়েছে'
  const d = Math.floor(diff / 86400000)
  const h = Math.floor((diff % 86400000) / 3600000)
  const m = Math.floor((diff % 3600000) / 60000)
  const s = Math.floor((diff % 60000) / 1000)
  return `${d > 0 ? `${d}d ` : ''}${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`
}

/** ISO string -> value accepted by <input type="datetime-local">. */
export function toDateTimeLocal(v) {
  const ms = parseTime(v)
  if (!ms) return ''
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000)
  return d.toISOString().slice(0, 16)
}
