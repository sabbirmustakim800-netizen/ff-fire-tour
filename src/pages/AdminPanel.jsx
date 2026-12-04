import { useEffect, useMemo, useRef, useState } from 'react'
import {
  addDoc, collection, doc, onSnapshot, orderBy, query, runTransaction, serverTimestamp, setDoc, updateDoc,
} from 'firebase/firestore'
import { auth, db } from '../firebase'
import { MAX_ADMINS, normalizeEmail, saveAdminEmails } from '../utils/adminAccess'
import { formatDateTime, formatMoney, parseTime, toDateTimeLocal } from '../utils/helpers'
import {
  autoCancelIfExpired, cancelChallenge, cancelTournamentAndRefund, deleteArenaDeep, hasRoom,
  payKillPrize, payWinPrize, purgeFinishedArena, refundRegistration, settleChallenge,
  settleMatchResults,
} from '../utils/engine'
import { calcRowPayout, matchRegistration, parseResultText } from '../utils/resultParser'
import { GAMES, MAPS, MATCH_TYPES, MODES } from '../utils/constants'
import { errorSound, successSound } from '../utils/sfx'

const ACCESS_KEY = 'fffiretour_admin_access'
const ADMIN_CODE = 'Team1'

const emptyTournament = {
  title: '', game: 'Free Fire', map: 'Bermuda', mode: 'Squad', matchType: 'Custom Room',
  startAt: '', schedule: '', entryFee: '', prizePool: '', perKillPrize: '', winPrize: '', slots: '',
  matchId: '', roomId: '', roomPassword: '', rules: '', status: 'upcoming',
}

const emptySettings = {
  bkashNumber: '', nagadNumber: '', rocketNumber: '',
  downloadAndroid: '', downloadAdmin: '', downloadIos: '', downloadPc: '',
}

/* bKash / Nagad merchant credentials — saved to settings/paymentGateway, which
   only an admin can read (see firestore.rules). */
const emptyGateway = {
  enabled: false,
  bkashEnabled: true, bkashMode: 'sandbox', bkashNumber: '',
  bkashAppKey: '', bkashAppSecret: '', bkashUsername: '', bkashPassword: '',
  nagadEnabled: true, nagadMode: 'sandbox', nagadNumber: '',
  nagadMerchantId: '', nagadMerchantKey: '', nagadPublicKey: '',
}

const TABS = [
  { id: 'dashboard', label: 'ড্যাশবোর্ড', icon: '▦' },
  { id: 'tournaments', label: 'আরেনা', icon: '🎯' },
  { id: 'registrations', label: 'জয়েন', icon: '👥' },
  { id: 'winners', label: 'উইনার', icon: '🏆' },
  { id: 'challenges', label: 'চ্যালেঞ্জ', icon: '⚔️' },
  { id: 'results', label: 'রেজাল্ট', icon: '📋' },
  { id: 'deposits', label: 'ডিপোজিট', icon: '↑' },
  { id: 'withdrawals', label: 'উইথড্র', icon: '↓' },
  { id: 'settings', label: 'সেটিংস', icon: '⚙' },
]

function StatusPill({ status }) {
  const s = (status || '').toLowerCase()
  const label = s === 'approved' ? 'Approved' : s === 'rejected' ? 'Rejected'
    : s === 'refunded' ? 'Refunded' : s === 'cancelled' ? 'Cancelled'
      : s === 'joined' ? 'Joined' : s === 'completed' ? 'Completed' : 'Pending'
  const cls = s === 'approved' || s === 'completed' ? 'upcoming'
    : s === 'rejected' || s === 'cancelled' ? 'closed'
      : s === 'refunded' ? 'refund' : 'live'
  return <span className={`badge ${cls}`}>{label}</span>
}

function Stat({ label, value, hint, tone = '' }) {
  return (
    <div className={`stat ${tone}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {hint && <div className="stat-hint">{hint}</div>}
    </div>
  )
}

function ArenaRow({ t, joined, busy, onEdit, onSaveRoom, onCancel, onDelete }) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState({
    matchId: t.matchId || '', roomId: t.roomId || '', roomPassword: t.roomPassword || '',
  })
  const st = (t.status || '').toLowerCase()
  const slots = Number(t.slots || 0)
  const pct = slots > 0 ? Math.min(100, Math.round((joined / slots) * 100)) : 0

  return (
    <div className="panel arena-panel">
      <div className="panel-head">
        <div style={{ minWidth: 0 }}>
          <div className="panel-title">{t.title}</div>
          <div className="panel-sub">
            {t.game || 'Free Fire'} • {t.map || '—'} • {t.mode || '—'} • {t.startAt ? formatDateTime(t.startAt) : (t.schedule || 'TBA')}
          </div>
        </div>
        <div className="panel-tags">
          <span className={`badge ${st === 'cancelled' ? 'cancelled' : st === 'completed' ? 'closed' : 'upcoming'}`}>{t.status || 'upcoming'}</span>
          {hasRoom(t) ? <span className="badge upcoming">Room সেট</span> : <span className="badge live">Room বাকি</span>}
        </div>
      </div>

      <div className="arena-figures">
        <div><span>এন্ট্রি</span><b>{formatMoney(t.entryFee || 0)}</b></div>
        <div><span>প্রতি কিল</span><b>{formatMoney(t.perKillPrize || 0)}</b></div>
        <div><span>উইনার</span><b>{formatMoney(t.winPrize || 0)}</b></div>
        <div><span>জয়েন</span><b>{joined}{slots ? ` / ${slots}` : ''}</b></div>
      </div>
      {slots > 0 && <div className="slotbar" style={{ marginTop: 8 }}><span style={{ width: `${pct}%` }} /></div>}

      <div className="panel-actions">
        <button className="btn secondary sm" onClick={onEdit} disabled={busy}>এডিট</button>
        <button className="btn secondary sm" onClick={() => setOpen(v => !v)} disabled={busy}>{open ? 'রুম বন্ধ' : 'রুম ইনফো'}</button>
        <button className="btn secondary sm" onClick={onCancel} disabled={busy || st === 'cancelled'}>বাতিল + রিফান্ড</button>
        <button className="btn danger sm" onClick={onDelete} disabled={busy}>ডিলিট</button>
      </div>

      {open && (
        <div className="subpanel">
          <div className="grid3">
            <div className="field"><label>Match ID</label><input className="input" value={draft.matchId} onChange={e => setDraft(d => ({ ...d, matchId: e.target.value }))} placeholder="ম্যাচ আইডি" /></div>
            <div className="field"><label>Room ID</label><input className="input" value={draft.roomId} onChange={e => setDraft(d => ({ ...d, roomId: e.target.value }))} placeholder="রুম আইডি" /></div>
            <div className="field"><label>Room Password</label><input className="input" value={draft.roomPassword} onChange={e => setDraft(d => ({ ...d, roomPassword: e.target.value }))} placeholder="পাসওয়ার্ড" /></div>
          </div>
          <button className="btn sm" disabled={busy} onClick={() => onSaveRoom(t, draft)}>রুম ইনফো সেভ করুন</button>
        </div>
      )}
    </div>
  )
}

function RegCard({ r, tournament, busy, onApprove, onReject, onRefund }) {
  const perKill = Number(tournament?.perKillPrize || 0)
  const [kills, setKills] = useState(r.kills ?? '')
  const k = Math.max(0, Math.floor(Number(kills) || 0))
  const settled = Boolean(r.prizePaid) || Boolean(r.refunded)

  return (
    <div className="panel">
      <div className="panel-head">
        <div style={{ minWidth: 0 }}>
          <div className="panel-title">{r.ffName || r.displayName || 'Player'}</div>
          <div className="panel-sub">{r.tournamentTitle} • UID {r.ffUid} • ফি {formatMoney(r.entryFee)}</div>
        </div>
        <StatusPill status={r.status} />
      </div>

      {r.prizePaid && <div className="notice-prize" style={{ marginTop: 8 }}>{r.kills ?? 0} কিল × {formatMoney(r.perKillPrize ?? perKill)} = <b>{formatMoney(r.prizeAmount || 0)}</b> পেইড</div>}
      {r.refunded && <div className="notice-refund" style={{ marginTop: 8 }}>রিফান্ড: <b>{formatMoney(r.refundAmount || 0)}</b></div>}

      {!settled && (
        <>
          <div className="killrow">
            <label>কিল</label>
            <input className="input" type="number" min="0" value={kills} onChange={e => setKills(e.target.value)} placeholder="0" />
            <div className="killcalc">{perKill > 0 ? <> = <b>{formatMoney(k * perKill)}</b></> : <span className="small">প্রতি কিল প্রাইজ সেট নেই</span>}</div>
          </div>
          <div className="panel-actions">
            <button className="btn sm" disabled={busy} onClick={() => onApprove(r, k)}>Approve &amp; পে</button>
            <button className="btn secondary sm" disabled={busy} onClick={() => onReject(r)}>Reject</button>
            <button className="btn secondary sm" disabled={busy} onClick={() => onRefund(r)}>Refund</button>
          </div>
        </>
      )}
    </div>
  )
}

function WinnerRow({ r, tournament, busy, onPayKills, onPayWinner }) {
  const perKill = Number(tournament?.perKillPrize || 0)
  const winPrize = Number(tournament?.winPrize || 0)
  const [kills, setKills] = useState(r.kills ?? '')
  const k = Math.max(0, Math.floor(Number(kills) || 0))

  return (
    <div className="panel">
      <div className="panel-head">
        <div style={{ minWidth: 0 }}>
          <div className="panel-title">{r.ffName || r.displayName || 'Player'}</div>
          <div className="panel-sub">UID {r.ffUid} • কিল {r.kills ?? 0} • কিল প্রাইজ {formatMoney(r.prizeAmount || 0)} • উইনার {formatMoney(r.winnerPrize || 0)}</div>
        </div>
        <div className="panel-tags">
          {r.isWinner && <span className="badge gold">🏆 {r.winPlace || 'Winner'}</span>}
          {r.prizePaid && <span className="badge upcoming">কিল পেইড</span>}
        </div>
      </div>

      {!r.refunded && (
        <>
          <div className="killrow">
            <label>কিল</label>
            <input className="input" type="number" min="0" value={kills} onChange={e => setKills(e.target.value)} placeholder="0" />
            <div className="killcalc">= <b>{formatMoney(k * perKill)}</b></div>
          </div>
          <div className="panel-actions">
            <button className="btn sm" disabled={busy || r.prizePaid} onClick={() => onPayKills(r, k)}>
              {r.prizePaid ? 'কিল পেইড ✓' : `কিল পে (${formatMoney(k * perKill)})`}
            </button>
            <button className="btn blue sm" disabled={busy || r.winnerPaid || winPrize <= 0} onClick={() => onPayWinner(r)}>
              {r.winnerPaid ? 'বিজয়ী পেইড ✓' : `🏆 বিজয়ী (${formatMoney(winPrize)})`}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

function ResultsTab({ tournaments, regs, busy, onPublish }) {
  const [arenaId, setArenaId] = useState('')
  const [text, setText] = useState('')
  const [rows, setRows] = useState([])
  const [payWinner, setPayWinner] = useState(true)

  const arena = tournaments.find(t => t.id === arenaId) || {}
  const perKill = Number(arena.perKillPrize || 0)
  const winPrize = Number(arena.winPrize || 0)
  const arenaRegs = useMemo(() => regs.filter(r => r.tournamentId === arenaId), [regs, arenaId])

  const preview = useMemo(
    () => rows.map(row => ({ row, reg: matchRegistration(row, arenaRegs) })),
    [rows, arenaRegs],
  )

  const totals = useMemo(() => preview.reduce((acc, p) => {
    const pay = calcRowPayout(p.row, { perKill, winPrize, payWinner })
    return {
      amount: acc.amount + (p.reg ? pay.total : 0),
      matched: acc.matched + (p.reg ? 1 : 0),
    }
  }, { amount: 0, matched: 0 }), [preview, perKill, winPrize, payWinner])

  function parse() {
    setRows(parseResultText(text))
  }

  function publish() {
    if (!arenaId) return
    if (!confirm(`${totals.matched} জনকে মোট ${formatMoney(totals.amount)} পে করবেন? একই রেজাল্ট দুইবার পাবলিশ করলেও ডাবল পেমেন্ট হবে না।`)) return
    onPublish(arena, rows, payWinner)
  }

  return (
    <>
      <div className="panel">
        <div className="panel-head">
          <div>
            <div className="panel-title">রেজাল্ট পেস্ট → অটো কিল পে-আউট</div>
            <div className="panel-sub">গেমের রেজাল্ট স্ক্রিন থেকে টেক্সট কপি করে এখানে পেস্ট করুন</div>
          </div>
          <span className="badge gold">AUTO</span>
        </div>

        <div className="field">
          <label>আরেনা</label>
          <select className="select" value={arenaId} onChange={e => { setArenaId(e.target.value); setRows([]) }}>
            <option value="">— আরেনা বাছুন —</option>
            {tournaments.map(t => (
              <option key={t.id} value={t.id}>{t.title}{t.startAt ? ` • ${formatDateTime(t.startAt)}` : ''}</option>
            ))}
          </select>
        </div>

        <div className="small" style={{ marginBottom: 6 }}>
          প্রতি কিল {formatMoney(perKill)} • উইনার প্রাইজ {formatMoney(winPrize)} • জয়েন {arenaRegs.length} জন
        </div>

        <textarea
          className="result-textarea"
          value={text}
          onChange={e => setText(e.target.value)}
          placeholder={'1. Sabbir 12\n2. Rakib (456789123) - 8 kills\n3. Nayeem | 456789124 | 5'}
        />

        <label className="small" style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '8px 0' }}>
          <input type="checkbox" checked={payWinner} onChange={e => setPayWinner(e.target.checked)} />
          র‍্যাঙ্ক ১ কে উইনার প্রাইজও দিন
        </label>

        <div className="panel-actions">
          <button className="btn sm" type="button" disabled={!text.trim()} onClick={parse}>পার্স করুন</button>
          <button className="btn secondary sm" type="button" disabled={busy || !rows.length} onClick={() => { setText(''); setRows([]) }}>ক্লিয়ার</button>
        </div>
      </div>

      {rows.length > 0 && (
        <div className="panel">
          <div className="panel-head">
            <div className="panel-title">প্রিভিউ</div>
            <span className="badge">{totals.matched} / {rows.length} মিলেছে</span>
          </div>
          <table className="result-table">
            <thead>
              <tr><th>প্লেয়ার</th><th>কিল</th><th>র‍্যাঙ্ক</th><th className="num">পেমেন্ট</th></tr>
            </thead>
            <tbody>
              {preview.map((p, i) => {
                const pay = calcRowPayout(p.row, { perKill, winPrize, payWinner })
                return (
                  <tr key={`${p.row.uid || p.row.name}-${i}`} className={p.reg ? '' : 'unmatched'}>
                    <td>
                      <div style={{ fontWeight: 700 }}>{p.reg?.ffName || p.row.name || '—'}</div>
                      <div className="small">{p.row.uid || p.reg?.ffUid || 'UID নেই'}{p.reg ? '' : ' • মেলেনি'}</div>
                    </td>
                    <td>{p.row.kills}</td>
                    <td>{p.row.rank ?? '—'}</td>
                    <td className="num">{p.reg ? formatMoney(pay.total) : '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>

          <div className="result-total">
            <span>মোট পেমেন্ট</span>
            <span>{formatMoney(totals.amount)}</span>
          </div>

          <button className="btn" type="button" disabled={busy || !totals.matched} onClick={publish}>
            {busy ? 'পে হচ্ছে...' : 'Publish Result & Pay'}
          </button>
          <div className="small" style={{ marginTop: 8 }}>
            প্রতিটি পেমেন্ট payout_{'{'}matchId{'}'}_{'{'}registrationId{'}'} আইডিতে সেভ হয়—তাই ভুলে দুইবার চাপলেও টাকা দুইবার যাবে না।
          </div>
        </div>
      )}
    </>
  )
}

export default function AdminPanel() {
  const [unlocked, setUnlocked] = useState(() => sessionStorage.getItem(ACCESS_KEY) === 'ok')
  const [code, setCode] = useState('')
  const [err, setErr] = useState('')
  const [tab, setTab] = useState('dashboard')
  const [tournaments, setTournaments] = useState([])
  const [regs, setRegs] = useState([])
  const [deposits, setDeposits] = useState([])
  const [withdrawals, setWithdrawals] = useState([])
  const [challenges, setChallenges] = useState([])
  const [form, setForm] = useState(emptyTournament)
  const [settingsForm, setSettingsForm] = useState(emptySettings)
  const [adminForm, setAdminForm] = useState({ ownerEmail: '', secondAdmin: '' })
  const [gatewayForm, setGatewayForm] = useState(emptyGateway)
  const [editingId, setEditingId] = useState(null)
  const [formOpen, setFormOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [arenaId, setArenaId] = useState('')
  const [regFilter, setRegFilter] = useState('all')
  const [regSearch, setRegSearch] = useState('')

  const autoCancelRef = useRef(new Set())
  const tournamentsRef = useRef([])
  tournamentsRef.current = tournaments

  useEffect(() => {
    if (!unlocked) return
    const unsubs = [
      onSnapshot(query(collection(db, 'tournaments'), orderBy('createdAt', 'desc')), s => {
        setTournaments(s.docs.map(d => ({ id: d.id, ...d.data() })))
      }, () => {}),
      onSnapshot(query(collection(db, 'registrations'), orderBy('createdAt', 'desc')), s => {
        setRegs(s.docs.map(d => ({ id: d.id, ...d.data() })))
      }, () => {}),
      onSnapshot(query(collection(db, 'deposits'), orderBy('createdAt', 'desc')), s => {
        setDeposits(s.docs.map(d => ({ id: d.id, ...d.data() })))
      }, () => {}),
      onSnapshot(query(collection(db, 'withdrawals'), orderBy('createdAt', 'desc')), s => {
        setWithdrawals(s.docs.map(d => ({ id: d.id, ...d.data() })))
      }, () => {}),
      onSnapshot(query(collection(db, 'challenges'), orderBy('createdAt', 'desc')), s => {
        setChallenges(s.docs.map(d => ({ id: d.id, ...d.data() })))
      }, () => {}),
      onSnapshot(doc(db, 'settings', 'app'), s => {
        if (!s.exists()) return
        const d = s.data()
        setSettingsForm({
          bkashNumber: d.bkashNumber || '', nagadNumber: d.nagadNumber || '', rocketNumber: d.rocketNumber || '',
          downloadAndroid: d.downloadAndroid || '', downloadAdmin: d.downloadAdmin || '',
          downloadIos: d.downloadIos || '', downloadPc: d.downloadPc || '',
        })
      }, () => {}),
      onSnapshot(doc(db, 'config', 'adminOwner'), s => {
        if (!s.exists()) return
        const d = s.data()
        const emails = Array.isArray(d.adminEmails) && d.adminEmails.length
          ? d.adminEmails
          : [d.email].filter(Boolean)
        setAdminForm({
          ownerEmail: d.email || '',
          secondAdmin: emails.find(e => normalizeEmail(e) !== normalizeEmail(d.email)) || '',
        })
      }, () => {}),
      onSnapshot(doc(db, 'settings', 'paymentGateway'), s => {
        if (!s.exists()) return
        setGatewayForm(f => ({ ...f, ...s.data() }))
      }, () => {}),
    ]
    return () => unsubs.forEach(u => u())
  }, [unlocked])

  /* auto-cancel arenas whose start passed without room info */
  useEffect(() => {
    if (!unlocked) return
    let stopped = false
    async function sweep() {
      for (const t of tournamentsRef.current) {
        if (stopped) return
        if (!t.startAt) continue
        const st = (t.status || '').toLowerCase()
        if (st === 'cancelled' || st === 'completed') continue
        if (hasRoom(t)) continue
        if (Date.now() < parseTime(t.startAt)) continue
        if (autoCancelRef.current.has(t.id)) continue
        autoCancelRef.current.add(t.id)
        const res = await autoCancelIfExpired(t).catch(() => false)
        if (res) setNotice(`“${t.title}” বাতিল হয়েছে—${res.refunded} জনকে এন্ট্রি ফি ফেরত দেওয়া হয়েছে।`)
        else autoCancelRef.current.delete(t.id)
      }
    }
    sweep()
    const id = setInterval(sweep, 15000)
    return () => { stopped = true; clearInterval(id) }
  }, [unlocked, tournaments])

  /* finished + settled arenas are removed 24h after the start time */
  useEffect(() => {
    if (!unlocked) return
    let stopped = false
    async function purge() {
      for (const t of tournamentsRef.current) {
        if (stopped) return
        const done = await purgeFinishedArena(t).catch(() => false)
        if (done) setNotice(`পুরনো আরেনা “${t.title}” অটো ডিলিট হয়েছে (রেজিস্ট্রেশনসহ)।`)
      }
    }
    const id = setInterval(purge, 60000)
    purge()
    return () => { stopped = true; clearInterval(id) }
  }, [unlocked])

  const tById = useMemo(() => {
    const m = {}
    tournaments.forEach(t => { m[t.id] = t })
    return m
  }, [tournaments])

  const joinedBy = useMemo(() => {
    const m = {}
    regs.forEach(r => {
      if (!r.tournamentId) return
      if (['refunded', 'rejected', 'cancelled'].includes(r.status)) return
      m[r.tournamentId] = (m[r.tournamentId] || 0) + 1
    })
    return m
  }, [regs])

  const pendingRegs = useMemo(() => regs.filter(r => !r.prizePaid && !r.refunded && r.status !== 'rejected').length, [regs])
  const pendingDeposits = useMemo(() => deposits.filter(d => (d.status || '') === 'pending'), [deposits])
  const pendingWithdrawals = useMemo(() => withdrawals.filter(w => (w.status || '') === 'pending'), [withdrawals])
  const liveChallenges = useMemo(() => challenges.filter(c => c.status !== 'finished' && c.status !== 'cancelled'), [challenges])
  const liveArenas = useMemo(() => tournaments.filter(t => (t.status || '') !== 'cancelled' && (t.status || '') !== 'completed'), [tournaments])
  const totalPayout = useMemo(() => regs.reduce((sum, r) => sum + Number(r.prizeAmount || 0) + Number(r.winnerPrize || 0), 0), [regs])

  const filteredRegs = useMemo(() => {
    const q = regSearch.trim().toLowerCase()
    return regs.filter(r => {
      if (regFilter === 'unpaid' && (r.prizePaid || r.refunded || r.status === 'rejected')) return false
      if (regFilter === 'paid' && !r.prizePaid) return false
      if (regFilter === 'refunded' && !r.refunded) return false
      if (regFilter === 'winner' && !r.isWinner) return false
      if (!q) return true
      return [r.ffName, r.displayName, r.ffUid, r.tournamentTitle, r.userId].join(' ').toLowerCase().includes(q)
    })
  }, [regs, regFilter, regSearch])

  function tryUnlock(e) {
    e.preventDefault()
    if (code === ADMIN_CODE) {
      sessionStorage.setItem(ACCESS_KEY, 'ok')
      setUnlocked(true)
      setErr('')
    } else {
      setErr('ভুল কোড। আবার চেষ্টা করুন।')
    }
  }

  function editTournament(t) {
    setEditingId(t.id)
    setForm({
      title: t.title || '', game: t.game || 'Free Fire', map: t.map || 'Bermuda',
      mode: t.mode || 'Squad', matchType: t.matchType || 'Custom Room',
      startAt: toDateTimeLocal(t.startAt), schedule: t.schedule || '',
      entryFee: t.entryFee ?? '', prizePool: t.prizePool ?? '', perKillPrize: t.perKillPrize ?? '',
      winPrize: t.winPrize ?? '', slots: t.slots || '', matchId: t.matchId || '',
      roomId: t.roomId || '', roomPassword: t.roomPassword || '', rules: t.rules || '',
      status: t.status || 'upcoming',
    })
    setFormOpen(true)
    setTab('tournaments')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function saveTournament(e) {
    e.preventDefault()
    setBusy(true); setNotice('')
    try {
      const payload = {
        title: form.title.trim(), game: form.game, map: form.map, mode: form.mode, matchType: form.matchType,
        startAt: form.startAt ? new Date(form.startAt).toISOString() : '',
        schedule: form.schedule,
        entryFee: form.entryFee === '' ? 0 : Number(form.entryFee),
        prizePool: form.prizePool === '' ? 0 : Number(form.prizePool),
        perKillPrize: form.perKillPrize === '' ? 0 : Number(form.perKillPrize),
        winPrize: form.winPrize === '' ? 0 : Number(form.winPrize),
        slots: form.slots, matchId: form.matchId.trim(), roomId: form.roomId.trim(),
        roomPassword: form.roomPassword.trim(), rules: form.rules, status: form.status,
        updatedAt: serverTimestamp(),
      }
      if (editingId) {
        await updateDoc(doc(db, 'tournaments', editingId), payload)
        setNotice('আরেনা আপডেট হয়েছে।')
      } else {
        await addDoc(collection(db, 'tournaments'), { ...payload, createdAt: serverTimestamp() })
        setNotice('নতুন আরেনা তৈরি হয়েছে—রুম আইডি/পাসওয়ার্ড পরে সেট করতে পারবেন।')
      }
      successSound()
      setForm(emptyTournament)
      setEditingId(null)
      setFormOpen(false)
    } catch (e2) {
      errorSound()
      setNotice('সমস্যা: ' + (e2?.message || 'unknown'))
    } finally { setBusy(false) }
  }

  async function saveRoom(t, draft) {
    setBusy(true); setNotice('')
    try {
      await updateDoc(doc(db, 'tournaments', t.id), {
        roomId: (draft.roomId || '').trim(), roomPassword: (draft.roomPassword || '').trim(),
        matchId: (draft.matchId || '').trim(), updatedAt: serverTimestamp(),
      })
      successSound()
      setNotice(draft.roomId && draft.roomPassword
        ? `রুম ইনফো সেভ হয়েছে—${t.title} এর প্লেয়াররা এখন রুম আইডি দেখতে পাবে।`
        : `${t.title} আপডেট হয়েছে।`)
    } catch (e2) {
      errorSound()
      setNotice('সমস্যা: ' + (e2?.message || 'unknown'))
    } finally { setBusy(false) }
  }

  async function removeTournament(t) {
    if (!confirm(`“${t.title}” এবং এর সব জয়েন ডিলিট করবেন? এটা ফেরানো যাবে না।`)) return
    setBusy(true); setNotice('')
    try {
      await deleteArenaDeep(t)
      setNotice(`“${t.title}” ও তার রেজিস্ট্রেশন ডিলিট হয়েছে।`)
    } catch (e2) {
      setNotice('সমস্যা: ' + (e2?.message || 'unknown'))
    } finally { setBusy(false) }
  }

  async function cancelTournament(t) {
    if (!confirm(`“${t.title}” বাতিল করে সবাইর এন্ট্রি ফি ফেরত দেবেন?`)) return
    setBusy(true); setNotice('')
    try {
      const res = await cancelTournamentAndRefund(t, 'অ্যাডমিন ম্যানুয়ালি বাতিল করেছেন', { force: true })
      successSound()
      setNotice(res ? `ম্যাচ বাতিল—${res.refunded} জনকে রিফান্ড দেওয়া হয়েছে।` : 'এই আরেনা আগেই বাতিল হয়েছে।')
    } catch (e2) {
      setNotice('সমস্যা: ' + (e2?.message || 'unknown'))
    } finally { setBusy(false) }
  }

  async function saveSettings(e) {
    e.preventDefault()
    setBusy(true); setNotice('')
    try {
      await setDoc(doc(db, 'settings', 'app'), { ...settingsForm, updatedAt: serverTimestamp() }, { merge: true })
      successSound()
      setNotice('সেটিংস সেভ হয়েছে—পেমেন্ট নম্বর ও ডাউনলোড লিংক এখন সব ইউজার দেখতে পাবে।')
    } catch (e2) {
      setNotice('সমস্যা: ' + (e2?.message || 'unknown'))
    } finally { setBusy(false) }
  }

  async function saveAdmins(e) {
    e.preventDefault()
    const second = normalizeEmail(adminForm.secondAdmin)
    if (second && !second.includes('@')) { setNotice('সমস্যা: দ্বিতীয় অ্যাডমিনের ইমেইল ঠিক নয়।'); return }
    setBusy(true); setNotice('')
    try {
      const list = await saveAdminEmails(second ? [second] : [], {
        email: adminForm.ownerEmail || auth.currentUser?.email,
      })
      successSound()
      setNotice(second
        ? `দ্বিতীয় অ্যাডমিন সেভ হয়েছে—এখন ${second} এই ইমেইল দিয়ে প্যানেলে ঢুকতে পারবে।`
        : 'দ্বিতীয় অ্যাডমিন সরানো হয়েছে—এখন শুধু মালিক ইমেইল দিয়ে ঢোকা যাবে।')
      setAdminForm(f => ({ ...f, secondAdmin: list[1] || '' }))
    } catch (e2) {
      errorSound()
      setNotice(e2?.message === 'TOO_MANY_ADMINS'
        ? `সমস্যা: সর্বোচ্চ ${MAX_ADMINS} জন অ্যাডমিন রাখা যাবে।`
        : 'সমস্যা: ' + (e2?.message || 'unknown'))
    } finally { setBusy(false) }
  }

  async function saveGateway(e) {
    e.preventDefault()
    setBusy(true); setNotice('')
    try {
      await setDoc(doc(db, 'settings', 'paymentGateway'), {
        ...gatewayForm,
        updatedAt: serverTimestamp(),
      }, { merge: true })
      /* the deposit screen only shows the wallet numbers, never the API keys */
      await setDoc(doc(db, 'settings', 'app'), {
        bkashNumber: gatewayForm.bkashNumber,
        nagadNumber: gatewayForm.nagadNumber,
        updatedAt: serverTimestamp(),
      }, { merge: true })
      successSound()
      setNotice('পেমেন্ট গেটওয়ে সেটআপ সেভ হয়েছে।')
    } catch (e2) {
      errorSound()
      setNotice('সমস্যা: ' + (e2?.message || 'unknown'))
    } finally { setBusy(false) }
  }

  async function approveRegistration(r, kills) {
    const t = tById[r.tournamentId] || {}
    const perKill = Number(t.perKillPrize || 0)
    setBusy(true); setNotice('')
    try {
      const amount = await payKillPrize(r, kills, perKill)
      successSound()
      setNotice(amount > 0
        ? `${r.ffName || 'প্লেয়ার'}-কে ${kills} কিল অনুযায়ী ${formatMoney(amount)} পে করা হয়েছে।`
        : 'অ্যাপ্রুভ হয়েছে—তবে প্রতি কিল প্রাইজ সেট না থাকায় কোনো টাকা যায়নি।')
    } catch (e2) {
      const m = e2?.message
      errorSound()
      setNotice(m === 'ALREADY_PAID' ? 'এই প্লেয়ারকে আগেই প্রাইজ পে করা হয়েছে।'
        : m === 'REFUNDED' ? 'এই রেজিস্ট্রেশন রিফান্ড হয়ে গেছে।'
          : 'সমস্যা: ' + (m || 'unknown'))
    } finally { setBusy(false) }
  }

  async function rejectRegistration(r) {
    setBusy(true); setNotice('')
    try {
      await updateDoc(doc(db, 'registrations', r.id), {
        status: 'rejected', adminNote: 'অ্যাডমিন রিজেক্ট করেছেন।', reviewedAt: serverTimestamp(),
      })
      setNotice('রেজিস্ট্রেশন রিজেক্ট হয়েছে।')
    } catch (e2) {
      setNotice('সমস্যা: ' + (e2?.message || 'unknown'))
    } finally { setBusy(false) }
  }

  async function refundRegistrationRow(r) {
    if (!confirm(`${r.ffName || 'প্লেয়ার'}-এর এন্ট্রি ফি ফেরত দেবেন?`)) return
    setBusy(true); setNotice('')
    try {
      const done = await refundRegistration(r.id)
      successSound()
      setNotice(done ? `${formatMoney(r.entryFee)} রিফান্ড হয়েছে।` : 'এই রেজিস্ট্রেশন আগেই রিফান্ড হয়েছে।')
    } catch (e2) {
      setNotice('সমস্যা: ' + (e2?.message || 'unknown'))
    } finally { setBusy(false) }
  }

  async function approveDeposit(d) {
    if ((d.status || '') !== 'pending') return
    setNotice('')
    try {
      await runTransaction(db, async (tx) => {
        const ref = doc(db, 'deposits', d.id)
        const snap = await tx.get(ref)
        if ((snap.data()?.status || '') !== 'pending') throw new Error('ALREADY_REVIEWED')
        const userRef = doc(db, 'users', d.userId)
        const userSnap = await tx.get(userRef)
        const bal = Number(userSnap.data()?.balance || 0)
        tx.set(userRef, { balance: bal + Number(d.amount || 0), updatedAt: serverTimestamp() }, { merge: true })
        tx.update(ref, { status: 'approved', adminNote: 'পেমেন্ট যাচাই করে ব্যালেন্স যোগ করা হয়েছে।', reviewedAt: serverTimestamp() })
      })
      successSound()
      setNotice(`${d.userName || 'ইউজার'}-এর ব্যালেন্সে ${formatMoney(d.amount)} যোগ হয়েছে।`)
    } catch (e2) {
      errorSound()
      setNotice('সমস্যা: ' + (e2?.message || 'unknown'))
    } finally { setBusy(false) }
  }

  async function rejectDeposit(d) {
    await updateDoc(doc(db, 'deposits', d.id), { status: 'rejected', adminNote: 'পেমেন্ট তথ্য মিলেনি/যাচাই ব্যর্থ।', reviewedAt: serverTimestamp() })
  }

  async function approveWithdraw(w) {
    if ((w.status || '') !== 'pending') return
    setNotice('')
    try {
      await runTransaction(db, async (tx) => {
        const ref = doc(db, 'withdrawals', w.id)
        const snap = await tx.get(ref)
        const d = snap.data()
        if ((d?.status || '') !== 'pending') throw new Error('ALREADY_REVIEWED')
        if (!d.held) {
          const userRef = doc(db, 'users', d.userId)
          const userSnap = await tx.get(userRef)
          const bal = Number(userSnap.data()?.balance || 0)
          if (bal < Number(d.amount || 0)) throw new Error('INSUFFICIENT_BALANCE')
          tx.set(userRef, { balance: bal - Number(d.amount || 0), updatedAt: serverTimestamp() }, { merge: true })
        }
        tx.update(ref, { status: 'approved', adminNote: 'পেমেন্ট পাঠিয়ে অ্যাপ্রুভ করা হয়েছে।', reviewedAt: serverTimestamp() })
      })
      successSound()
      setNotice(`${formatMoney(w.amount)} উইথড্র অ্যাপ্রুভ হয়েছে।`)
    } catch (e2) {
      errorSound()
      setNotice(e2?.message === 'INSUFFICIENT_BALANCE'
        ? 'ইউজারের ব্যালেন্স যথেষ্ট নয়—উইথড্র অ্যাপ্রুভ করা যায়নি।'
        : 'সমস্যা: ' + (e2?.message || 'unknown'))
    }
  }

  async function rejectWithdraw(w) {
    setNotice('')
    try {
      await runTransaction(db, async (tx) => {
        const ref = doc(db, 'withdrawals', w.id)
        const snap = await tx.get(ref)
        const d = snap.data()
        if (!d || (d.status || '') === 'rejected') return
        if (d.held && !d.refunded) {
          const userRef = doc(db, 'users', d.userId)
          const userSnap = await tx.get(userRef)
          const bal = Number(userSnap.data()?.balance || 0)
          tx.set(userRef, { balance: bal + Number(d.amount || 0), updatedAt: serverTimestamp() }, { merge: true })
        }
        tx.update(ref, {
          status: 'rejected',
          refunded: Boolean(d.held),
          adminNote: d.held ? 'রিকোয়েস্ট বাতিল—হোল্ড করা টাকা ওয়ালেটে ফেরত দেওয়া হয়েছে।' : 'রিকোয়েস্ট বাতিল করা হয়েছে।',
          reviewedAt: serverTimestamp(),
        })
      })
      setNotice(w.held ? `${formatMoney(w.amount)} ইউজারের ওয়ালেটে ফেরত দেওয়া হয়েছে।` : 'রিকোয়েস্ট বাতিল হয়েছে।')
    } catch (e2) {
      setNotice('সমস্যা: ' + (e2?.message || 'unknown'))
    }
  }

  async function payArenaKills(r, kills) {
    const t = tById[r.tournamentId] || {}
    setBusy(true); setNotice('')
    try {
      const amount = await payKillPrize(r, kills, Number(t.perKillPrize || 0))
      successSound()
      setNotice(`${r.ffName || 'প্লেয়ার'}-কে ${kills} কিল × ${formatMoney(t.perKillPrize || 0)} = ${formatMoney(amount)} পে করা হয়েছে।`)
    } catch (e2) {
      errorSound()
      setNotice(e2?.message === 'ALREADY_PAID' ? 'এই প্লেয়ারকে আগেই পে করা হয়েছে।' : 'সমস্যা: ' + (e2?.message || 'unknown'))
    } finally { setBusy(false) }
  }

  async function payArenaWinner(r) {
    const t = tById[r.tournamentId] || {}
    setBusy(true); setNotice('')
    try {
      const amount = await payWinPrize(r, Number(t.winPrize || 0), 'Winner')
      successSound()
      setNotice(`🏆 ${r.ffName || 'প্লেয়ার'}-কে বিজয়ী প্রাইজ ${formatMoney(amount)} পে করা হয়েছে।`)
    } catch (e2) {
      errorSound()
      setNotice(e2?.message === 'ALREADY_PAID' ? 'এই প্লেয়ারকে আগেই বিজয়ী প্রাইজ পে করা হয়েছে।' : 'সমস্যা: ' + (e2?.message || 'unknown'))
    } finally { setBusy(false) }
  }

  async function payAllKills(list) {
    const t = tById[arenaId] || {}
    setBusy(true); setNotice('')
    let total = 0, count = 0
    for (const r of list) {
      if (r.prizePaid || r.refunded) continue
      try {
        total += await payKillPrize(r, r.kills ?? 0, Number(t.perKillPrize || 0))
        count += 1
      } catch { /* skip settled rows */ }
    }
    setBusy(false)
    successSound()
    setNotice(`${count} জনকে মোট ${formatMoney(total)} কিল-প্রাইজ পে করা হয়েছে।`)
  }

  async function declareChallengeWinner(ch, winnerId) {
    setBusy(true); setNotice('')
    try {
      const prize = await settleChallenge(ch, winnerId)
      successSound()
      setNotice(`চ্যালেঞ্জ শেষ—বিজয়ীকে ${formatMoney(prize)} পে করা হয়েছে।`)
    } catch (e2) {
      setNotice('সমস্যা: ' + (e2?.message || 'unknown'))
    } finally { setBusy(false) }
  }

  async function publishResults(arena, rows, payWinner) {
    if (!arena?.id) return
    setBusy(true); setNotice('')
    try {
      const res = await settleMatchResults({
        tournament: arena,
        rows,
        regs: regs.filter(r => r.tournamentId === arena.id),
        payWinner,
      })
      successSound()
      const parts = [`${res.paid} জনকে মোট ${formatMoney(res.total)} পে হয়েছে`]
      if (res.skipped) parts.push(`${res.skipped} জন আগেই পেইড/স্কিপ`)
      if (res.unmatched) parts.push(`${res.unmatched} লাইন মেলেনি`)
      setNotice('রেজাল্ট পাবলিশ — ' + parts.join(' • '))
    } catch (e2) {
      errorSound()
      setNotice('সমস্যা: ' + (e2?.message || 'unknown'))
    } finally { setBusy(false) }
  }

  async function dropChallenge(ch) {
    if (!confirm('চ্যালেঞ্জ বাতিল করে স্টেক ফেরত দেবেন?')) return
    setBusy(true); setNotice('')
    try {
      await cancelChallenge(ch, 'অ্যাডমিন বাতিল করেছেন')
      setNotice('চ্যালেঞ্জ বাতিল—স্টেক ফেরত দেওয়া হয়েছে।')
    } catch (e2) {
      setNotice('সমস্যা: ' + (e2?.message || 'unknown'))
    } finally { setBusy(false) }
  }

  if (!unlocked) {
    return (
      <div className="app admin-app">
        <header className="header">
          <div className="brand">
            <img className="logo-img" src="/logo.png" alt="FF Fire Tour" />
            <div><h1>Admin Access</h1><p>FF Fire Tour Control</p></div>
          </div>
        </header>
        <main className="content">
          <div className="card">
            <div style={{ fontWeight: 700, marginBottom: 6 }}>সিক্রেট অ্যাডমিন প্যানেল</div>
            <div className="muted" style={{ marginBottom: 12 }}>প্রবেশ করতে অ্যাক্সেস কোড দিন।</div>
            <form onSubmit={tryUnlock}>
              <input className="input" type="password" value={code} onChange={e => setCode(e.target.value)} placeholder="Access Code" />
              <button className="btn" type="submit">প্রবেশ করুন</button>
            </form>
            {err && <div className="error">{err}</div>}
          </div>
        </main>
      </div>
    )
  }

  const winnersArena = tById[arenaId] || {}

  return (
    <div className="app admin-app">
      <header className="header admin-header">
        <div className="brand">
          <img className="logo-img" src="/logo.png" alt="FF Fire Tour" />
          <div style={{ flex: 1 }}>
            <h1>কন্ট্রোল প্যানেল</h1>
            <p>আরেনা • ওয়ালেট • রিওয়ার্ড</p>
          </div>
          <button className="sound-chip" title="লক করুন" onClick={() => { sessionStorage.removeItem(ACCESS_KEY); window.location.reload() }}>🔒</button>
        </div>
        <nav className="admin-nav">
          {TABS.map(t => {
            const count = t.id === 'deposits' ? pendingDeposits.length
              : t.id === 'withdrawals' ? pendingWithdrawals.length
                : t.id === 'registrations' ? pendingRegs
                  : t.id === 'challenges' ? liveChallenges.length : 0
            return (
              <button key={t.id} className={`admin-tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
                <span>{t.icon}</span>{t.label}{count > 0 ? <b className="tab-count">{count}</b> : null}
              </button>
            )
          })}
        </nav>
      </header>

      <main className="content">
        {notice && (
          <div className={/সমস্যা|যায়নি|নেই|ভুল/.test(notice) ? 'error card' : 'success card'} style={{ marginBottom: 12 }}>{notice}</div>
        )}

        {tab === 'dashboard' && (
          <>
            <div className="stat-grid">
              <Stat label="লাইভ আরেনা" value={liveArenas.length} hint={`মোট ${tournaments.length}`} />
              <Stat label="মোট জয়েন" value={regs.length} hint={`${pendingRegs} জন বাকি`} tone="blue" />
              <Stat label="পেন্ডিং ডিপোজিট" value={pendingDeposits.length} hint={formatMoney(pendingDeposits.reduce((s, d) => s + Number(d.amount || 0), 0))} tone="gold" />
              <Stat label="পেন্ডিং উইথড্র" value={pendingWithdrawals.length} hint={formatMoney(pendingWithdrawals.reduce((s, w) => s + Number(w.amount || 0), 0))} tone="ember" />
            </div>

            <div className="panel">
              <div className="panel-head">
                <div className="panel-title">দ্রুত কাজ</div>
              </div>
              <div className="panel-actions">
                <button className="btn sm" onClick={() => { setFormOpen(true); setEditingId(null); setForm(emptyTournament); setTab('tournaments') }}>+ নতুন আরেনা</button>
                <button className="btn secondary sm" onClick={() => setTab('winners')}>🏆 উইনার লিস্ট</button>
                <button className="btn secondary sm" onClick={() => setTab('deposits')}>ডিপোজিট দেখুন</button>
                <button className="btn secondary sm" onClick={() => setTab('withdrawals')}>উইথড্র দেখুন</button>
              </div>
            </div>

            <div className="panel">
              <div className="panel-head">
                <div className="panel-title">সাম্প্রতিক জয়েন</div>
                <span className="badge">{regs.length}</span>
              </div>
              {regs.slice(0, 6).map(r => (
                <div key={r.id} className="line-row">
                  <span className="line-name">{r.ffName || r.displayName || 'Player'}</span>
                  <span className="line-meta">{r.tournamentTitle}</span>
                  <StatusPill status={r.status} />
                </div>
              ))}
              {regs.length === 0 && <div className="empty">এখনো কোনো জয়েন নেই।</div>}
            </div>

            <div className="panel">
              <div className="panel-head">
                <div className="panel-title">মোট প্রাইজ দেওয়া হয়েছে</div>
                <span className="badge gold">{formatMoney(totalPayout)}</span>
              </div>
              <div className="small">কিল-প্রাইজ ও উইনার-প্রাইজ মিলিয়ে। পুরনো আরেনা ২৪ ঘণ্টা পর অটো ডিলিট হয়।</div>
            </div>
          </>
        )}

        {tab === 'tournaments' && (
          <>
            <div className="panel">
              <div className="panel-head" style={{ cursor: 'pointer' }} onClick={() => setFormOpen(o => !o)}>
                <div>
                  <div className="panel-title">{editingId ? 'আরেনা এডিট করুন' : 'নতুন আরেনা তৈরি করুন'}</div>
                  <div className="panel-sub">গেম, ম্যাপ, ফি, কিল ও উইনার প্রাইজ এক জায়গায়</div>
                </div>
                <span className="badge">{formOpen ? '−' : '+'}</span>
              </div>

              {formOpen && (
                <form onSubmit={saveTournament} style={{ marginTop: 10 }}>
                  <div className="field"><label>আরেনার নাম</label><input className="input" required value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} placeholder="যেমন: FF Fire Tour Friday Squad" /></div>

                  <div className="form-section">ম্যাচ সেটআপ</div>
                  <div className="grid2">
                    <div className="field"><label>গেম</label>
                      <select className="select" value={form.game} onChange={e => setForm(f => ({ ...f, game: e.target.value }))}>
                        {GAMES.map(g => <option key={g}>{g}</option>)}
                      </select>
                    </div>
                    <div className="field"><label>ম্যাপ</label>
                      <select className="select" value={form.map} onChange={e => setForm(f => ({ ...f, map: e.target.value }))}>
                        {MAPS.map(m => <option key={m}>{m}</option>)}
                      </select>
                    </div>
                    <div className="field"><label>মোড</label>
                      <select className="select" value={form.mode} onChange={e => setForm(f => ({ ...f, mode: e.target.value }))}>
                        {MODES.map(m => <option key={m}>{m}</option>)}
                      </select>
                    </div>
                    <div className="field"><label>ম্যাচ টাইপ</label>
                      <select className="select" value={form.matchType} onChange={e => setForm(f => ({ ...f, matchType: e.target.value }))}>
                        {MATCH_TYPES.map(m => <option key={m}>{m}</option>)}
                      </select>
                    </div>
                    <div className="field"><label>শুরুর সময়</label><input className="input" type="datetime-local" value={form.startAt} onChange={e => setForm(f => ({ ...f, startAt: e.target.value }))} /></div>
                    <div className="field"><label>স্ট্যাটাস</label>
                      <select className="select" value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value }))}>
                        {['upcoming', 'live', 'closed', 'completed', 'cancelled'].map(s => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </div>
                  </div>

                  <div className="form-section">প্রাইজ ও স্লট</div>
                  <div className="grid2">
                    <div className="field"><label>এন্ট্রি ফি (৳)</label><input className="input" type="number" value={form.entryFee} onChange={e => setForm(f => ({ ...f, entryFee: e.target.value }))} placeholder="50" /></div>
                    <div className="field"><label>স্লট</label><input className="input" value={form.slots} onChange={e => setForm(f => ({ ...f, slots: e.target.value }))} placeholder="48" /></div>
                    <div className="field"><label>প্রতি কিল প্রাইজ (৳)</label><input className="input" type="number" value={form.perKillPrize} onChange={e => setForm(f => ({ ...f, perKillPrize: e.target.value }))} placeholder="20" /></div>
                    <div className="field"><label>উইনার প্রাইজ — নির্দিষ্ট (৳)</label><input className="input" type="number" value={form.winPrize} onChange={e => setForm(f => ({ ...f, winPrize: e.target.value }))} placeholder="500" /></div>
                    <div className="field"><label>প্রাইজ পুল (৳)</label><input className="input" type="number" value={form.prizePool} onChange={e => setForm(f => ({ ...f, prizePool: e.target.value }))} placeholder="500" /></div>
                    <div className="field"><label>সময় লেখা (ঐচ্ছিক)</label><input className="input" value={form.schedule} onChange={e => setForm(f => ({ ...f, schedule: e.target.value }))} placeholder="আজ রাত 9:00 PM" /></div>
                  </div>

                  <div className="form-section">রুম ইনফো (পরে সেট করলেও চলবে)</div>
                  <div className="grid3">
                    <div className="field"><label>Match ID</label><input className="input" value={form.matchId} onChange={e => setForm(f => ({ ...f, matchId: e.target.value }))} /></div>
                    <div className="field"><label>Room ID</label><input className="input" value={form.roomId} onChange={e => setForm(f => ({ ...f, roomId: e.target.value }))} /></div>
                    <div className="field"><label>Room Password</label><input className="input" value={form.roomPassword} onChange={e => setForm(f => ({ ...f, roomPassword: e.target.value }))} /></div>
                  </div>
                  <div className="small" style={{ marginTop: -4, marginBottom: 8 }}>
                    শুরুর সময়ের মধ্যে রুম আইডি ও পাসওয়ার্ড না দিলে আরেনা অটো বাতিল হয়ে সবার এন্ট্রি ফি ফেরত যাবে।
                  </div>

                  <div className="field"><label>নিয়ম / নোট</label><input className="input" value={form.rules} onChange={e => setForm(f => ({ ...f, rules: e.target.value }))} placeholder="যেমন: শুধু মোবাইল, ইমুলেটর নিষিদ্ধ" /></div>

                  <div className="panel-actions">
                    <button className="btn" type="submit" disabled={busy}>{busy ? 'সেভ হচ্ছে...' : editingId ? 'আপডেট করুন' : 'আরেনা তৈরি করুন'}</button>
                    <button type="button" className="btn secondary" onClick={() => { setFormOpen(false); setEditingId(null); setForm(emptyTournament) }}>বাতিল</button>
                  </div>
                </form>
              )}
            </div>

            <div className="section-head">
              <h3 className="section-title" style={{ margin: 0 }}>সব আরেনা</h3>
              <span className="badge">{tournaments.length}</span>
            </div>
            {tournaments.length === 0 && <div className="card empty">এখনো কোনো আরেনা নেই। উপরে “+ নতুন আরেনা” চাপুন।</div>}
            {tournaments.map(t => (
              <ArenaRow
                key={t.id}
                t={t}
                joined={joinedBy[t.id] || 0}
                busy={busy}
                onEdit={() => editTournament(t)}
                onSaveRoom={saveRoom}
                onCancel={() => cancelTournament(t)}
                onDelete={() => removeTournament(t)}
              />
            ))}
          </>
        )}

        {tab === 'registrations' && (
          <>
            <div className="section-head">
              <h3 className="section-title" style={{ margin: 0 }}>জয়েন করা প্লেয়ার</h3>
              <span className="badge">{filteredRegs.length} / {regs.length}</span>
            </div>
            <div className="panel">
              <input className="search" value={regSearch} onChange={e => setRegSearch(e.target.value)} placeholder="নাম, FF UID বা আরেনা দিয়ে খুঁজুন..." />
              <div className="chip-row">
                {[['all', 'সব'], ['unpaid', 'বাকি'], ['paid', 'পেইড'], ['winner', 'বিজয়ী'], ['refunded', 'রিফান্ড']].map(([id, label]) => (
                  <button key={id} className={`chip ${regFilter === id ? 'active' : ''}`} onClick={() => setRegFilter(id)}>{label}</button>
                ))}
              </div>
              <div className="small">কিল লিখে Approve চাপলে কিল × প্রতি-কিল প্রাইজ ওয়ালেটে যোগ হবে।</div>
            </div>

            {filteredRegs.length === 0 && <div className="card empty">কোনো রেজিস্ট্রেশন পাওয়া যায়নি।</div>}
            {filteredRegs.map(r => (
              <RegCard
                key={r.id}
                r={r}
                tournament={tById[r.tournamentId]}
                busy={busy}
                onApprove={approveRegistration}
                onReject={rejectRegistration}
                onRefund={refundRegistrationRow}
              />
            ))}
          </>
        )}

        {tab === 'winners' && (
          <>
            <div className="panel">
              <div className="panel-head"><div className="panel-title">আরেনা উইনার লিস্ট</div></div>
              <div className="panel-sub" style={{ marginBottom: 8 }}>
                আরেনা বাছুন—সেই আরেনায় জয়েন করা সব প্লেয়ার, তাদের কিল ও রেওয়ার্ড এখানেই। দুই রেওয়ার্ড: প্রতি কিল প্রাইজ + নির্দিষ্ট উইনার প্রাইজ।
              </div>
              <select className="select" value={arenaId} onChange={e => setArenaId(e.target.value)}>
                <option value="">— আরেনা বাছুন —</option>
                {tournaments.map(t => (
                  <option key={t.id} value={t.id}>{t.title}{t.startAt ? ` • ${formatDateTime(t.startAt)}` : ''}</option>
                ))}
              </select>
            </div>

            {arenaId && (() => {
              const list = regs.filter(r => r.tournamentId === arenaId)
              return (
                <>
                  <div className="panel">
                    <div className="panel-head">
                      <div className="panel-title">{winnersArena.title}</div>
                      <span className="badge gold">{list.length} জন</span>
                    </div>
                    <div className="arena-figures">
                      <div><span>প্রতি কিল</span><b>{formatMoney(winnersArena.perKillPrize || 0)}</b></div>
                      <div><span>উইনার প্রাইজ</span><b>{formatMoney(winnersArena.winPrize || 0)}</b></div>
                      <div><span>পেইড</span><b>{list.filter(r => r.prizePaid || r.winnerPaid).length}</b></div>
                    </div>
                    <button className="btn sm" disabled={busy || list.length === 0} onClick={() => payAllKills(list)}>সব কিল পে করুন (Auto Settle)</button>
                  </div>
                  {list.length === 0 && <div className="card empty">এই আরেনায় এখনো কেউ জয়েন করেনি।</div>}
                  {list.map(r => (
                    <WinnerRow key={r.id} r={r} tournament={winnersArena} busy={busy} onPayKills={payArenaKills} onPayWinner={payArenaWinner} />
                  ))}
                </>
              )
            })()}
          </>
        )}

        {tab === 'challenges' && (
          <>
            <div className="section-head">
              <h3 className="section-title" style={{ margin: 0 }}>ইউজার চ্যালেঞ্জ</h3>
              <span className="badge">{challenges.length}</span>
            </div>
            <div className="small" style={{ marginBottom: 10 }}>
              দুজন প্লেয়ার স্টেক রেখে চ্যালেঞ্জ করেছে—রেজাল্ট দেখে বিজয়ী ঘোষণা করলে পুরো পট তার ওয়ালেটে যাবে।
            </div>
            {challenges.length === 0 && <div className="card empty">এখনো কোনো চ্যালেঞ্জ নেই।</div>}
            {challenges.map(c => (
              <div className="panel" key={c.id}>
                <div className="panel-head">
                  <div style={{ minWidth: 0 }}>
                    <div className="panel-title">{c.creatorName} {c.opponentName ? `vs ${c.opponentName}` : '• অপেক্ষায়'}</div>
                    <div className="panel-sub">স্টেক {formatMoney(c.stake)} • পট {formatMoney(c.escrow || Number(c.stake || 0) * 2)} • {c.mode}</div>
                  </div>
                  <span className={`badge ${c.status === 'finished' ? 'upcoming' : c.status === 'cancelled' ? 'closed' : 'live'}`}>{c.status}</span>
                </div>
                {c.status === 'matched' && (
                  <div className="panel-actions">
                    <button className="btn sm" disabled={busy} onClick={() => declareChallengeWinner(c, c.creatorId)}>{c.creatorName} জিতেছে</button>
                    <button className="btn blue sm" disabled={busy} onClick={() => declareChallengeWinner(c, c.opponentId)}>{c.opponentName} জিতেছে</button>
                  </div>
                )}
                {(c.status === 'open' || c.status === 'matched') && (
                  <button className="btn secondary sm" disabled={busy} onClick={() => dropChallenge(c)}>বাতিল + স্টেক ফেরত</button>
                )}
                {c.status === 'finished' && (
                  <div className="notice-prize" style={{ marginTop: 8 }}>
                    বিজয়ী: <b>{c.winnerId === c.creatorId ? c.creatorName : c.opponentName}</b> • প্রাইজ <b>{formatMoney(c.prize || 0)}</b>
                  </div>
                )}
              </div>
            ))}
          </>
        )}

        {tab === 'results' && (
          <ResultsTab tournaments={tournaments} regs={regs} busy={busy} onPublish={publishResults} />
        )}

        {tab === 'deposits' && (
          <>
            <div className="section-head">
              <h3 className="section-title" style={{ margin: 0 }}>ডিপোজিট রিকোয়েস্ট</h3>
              <span className="badge">{pendingDeposits.length} pending</span>
            </div>
            {deposits.length === 0 && <div className="card empty">কোনো ডিপোজিট রিকোয়েস্ট নেই।</div>}
            {deposits.map(d => (
              <div className="panel" key={d.id}>
                <div className="panel-head">
                  <div>
                    <div className="panel-title">{formatMoney(d.amount)} • {d.method}</div>
                    <div className="panel-sub">{d.userName} • FF UID {d.ffUid || '-'}</div>
                  </div>
                  <StatusPill status={d.status} />
                </div>
                <div className="kv"><span>Sender</span><b>{d.senderNumber}</b></div>
                <div className="kv"><span>TrxID</span><b>{d.trxId}</b></div>
                <div className="panel-actions">
                  <button className="btn sm" disabled={(d.status || '') !== 'pending'} onClick={() => approveDeposit(d)}>Approve &amp; যোগ</button>
                  <button className="btn secondary sm" disabled={(d.status || '') !== 'pending'} onClick={() => rejectDeposit(d)}>Reject</button>
                </div>
              </div>
            ))}
          </>
        )}

        {tab === 'withdrawals' && (
          <>
            <div className="section-head">
              <h3 className="section-title" style={{ margin: 0 }}>উইথড্র রিকোয়েস্ট</h3>
              <span className="badge">{pendingWithdrawals.length} pending</span>
            </div>
            <div className="small" style={{ marginBottom: 10 }}>
              টাকা রিকোয়েস্টের সময়ই হোল্ড হয় (ব্যালেন্স থেকে কাটা থাকে)। Reject করলে অটো ফেরত যাবে।
            </div>
            {withdrawals.length === 0 && <div className="card empty">কোনো উইথড্র রিকোয়েস্ট নেই।</div>}
            {withdrawals.map(w => (
              <div className="panel" key={w.id}>
                <div className="panel-head">
                  <div>
                    <div className="panel-title">{formatMoney(w.amount)} • {w.method} ({w.accountType})</div>
                    <div className="panel-sub">{w.userName} • FF UID {w.ffUid || '-'}</div>
                  </div>
                  <StatusPill status={w.status} />
                </div>
                <div className="kv"><span>অ্যাকাউন্ট</span><b>{w.accountNumber}</b></div>
                <div className="kv"><span>ব্যালেন্স</span><b>{w.held ? 'হোল্ড করা হয়েছে ✓' : 'এখনো কাটা হয়নি'}</b></div>
                <div className="panel-actions">
                  <button className="btn sm" disabled={(w.status || '') !== 'pending'} onClick={() => approveWithdraw(w)}>Approve</button>
                  <button className="btn secondary sm" disabled={(w.status || '') !== 'pending'} onClick={() => rejectWithdraw(w)}>Reject + ফেরত</button>
                </div>
              </div>
            ))}
          </>
        )}

        {tab === 'settings' && (
          <>
            <div className="panel">
              <div className="panel-head"><div className="panel-title">পেমেন্ট নম্বর (স্থায়ী)</div></div>
              <div className="panel-sub" style={{ marginBottom: 8 }}>একবার সেট করলে সব ইউজার ডিপোজিট স্ক্রিনে দেখবে।</div>
              <form onSubmit={saveSettings}>
                <div className="grid3">
                  <div className="field"><label>bKash</label><input className="input" value={settingsForm.bkashNumber} onChange={e => setSettingsForm(f => ({ ...f, bkashNumber: e.target.value }))} placeholder="01XXXXXXXXX" /></div>
                  <div className="field"><label>Nagad</label><input className="input" value={settingsForm.nagadNumber} onChange={e => setSettingsForm(f => ({ ...f, nagadNumber: e.target.value }))} placeholder="01XXXXXXXXX" /></div>
                  <div className="field"><label>Rocket</label><input className="input" value={settingsForm.rocketNumber} onChange={e => setSettingsForm(f => ({ ...f, rocketNumber: e.target.value }))} placeholder="01XXXXXXXXX" /></div>
                </div>

                <div className="form-section">অ্যাপ ডাউনলোড লিংক</div>
                <div className="field"><label>Android APK (ইউজার)</label><input className="input" value={settingsForm.downloadAndroid} onChange={e => setSettingsForm(f => ({ ...f, downloadAndroid: e.target.value }))} placeholder="/downloads/ff-fire-tour.apk" /></div>
                <div className="field"><label>Admin APK</label><input className="input" value={settingsForm.downloadAdmin} onChange={e => setSettingsForm(f => ({ ...f, downloadAdmin: e.target.value }))} placeholder="/downloads/ff-fire-tour-admin.apk" /></div>
                <div className="grid2">
                  <div className="field"><label>iOS লিংক</label><input className="input" value={settingsForm.downloadIos} onChange={e => setSettingsForm(f => ({ ...f, downloadIos: e.target.value }))} /></div>
                  <div className="field"><label>PC লিংক</label><input className="input" value={settingsForm.downloadPc} onChange={e => setSettingsForm(f => ({ ...f, downloadPc: e.target.value }))} /></div>
                </div>
                <button className="btn" type="submit" disabled={busy}>{busy ? 'সেভ হচ্ছে...' : 'সেটিংস সেভ করুন'}</button>
              </form>
            </div>

            <div className="panel">
              <div className="panel-head">
                <div>
                  <div className="panel-title">অ্যাডমিন — দুইটি স্লট</div>
                  <div className="panel-sub">মালিক ইমেইল + আরেকজন অ্যাডমিন</div>
                </div>
                <span className="badge">{adminForm.secondAdmin ? '২ জন' : '১ জন'}</span>
              </div>
              <form onSubmit={saveAdmins}>
                <div className="field">
                  <label>মালিক ইমেইল (পরিবর্তন করা যাবে না)</label>
                  <input className="input" value={adminForm.ownerEmail} readOnly placeholder="owner@email.com" />
                </div>
                <div className="field">
                  <label>দ্বিতীয় অ্যাডমিন ইমেইল</label>
                  <input
                    className="input" type="email" value={adminForm.secondAdmin}
                    onChange={e => setAdminForm(f => ({ ...f, secondAdmin: e.target.value }))}
                    placeholder="admin2@email.com" autoCapitalize="none"
                  />
                </div>
                <div className="small" style={{ marginBottom: 8 }}>
                  দ্বিতীয় অ্যাডমিন এই ইমেইল দিয়ে Google বা পাসওয়ার্ড লগইন করলেই প্যানেলে ঢুকতে পারবে।
                  ইমেইল খালি রেখে সেভ করলে দ্বিতীয় অ্যাডমিন সরানো হবে। সর্বোচ্চ {MAX_ADMINS} জন।
                </div>
                <button className="btn" type="submit" disabled={busy}>{busy ? 'সেভ হচ্ছে...' : 'অ্যাডমিন সেভ করুন'}</button>
              </form>
            </div>

            <div className="panel">
              <div className="panel-head">
                <div>
                  <div className="panel-title">পেমেন্ট গেটওয়ে — bKash / Nagad API</div>
                  <div className="panel-sub">মার্চেন্ট কী ও অ্যাকাউন্ট সেটআপ</div>
                </div>
                <span className={`badge ${gatewayForm.enabled ? 'upcoming' : ''}`}>{gatewayForm.enabled ? 'Active' : 'Off'}</span>
              </div>
              <form onSubmit={saveGateway}>
                <label className="small" style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                  <input
                    type="checkbox" checked={Boolean(gatewayForm.enabled)}
                    onChange={e => setGatewayForm(f => ({ ...f, enabled: e.target.checked }))}
                  />
                  অটো পেমেন্ট গেটওয়ে চালু রাখুন (বন্ধ থাকলে ম্যানুয়াল ডিপোজিট চলবে)
                </label>

                <div className="form-section">bKash</div>
                <label className="small" style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <input
                    type="checkbox" checked={Boolean(gatewayForm.bkashEnabled)}
                    onChange={e => setGatewayForm(f => ({ ...f, bkashEnabled: e.target.checked }))}
                  />
                  bKash চালু
                </label>
                <div className="grid2">
                  <div className="field">
                    <label>মোড</label>
                    <select className="select" value={gatewayForm.bkashMode} onChange={e => setGatewayForm(f => ({ ...f, bkashMode: e.target.value }))}>
                      <option value="sandbox">Sandbox (টেস্ট)</option>
                      <option value="live">Live (আসল পেমেন্ট)</option>
                    </select>
                  </div>
                  <div className="field"><label>মার্চেন্ট নম্বর</label><input className="input" value={gatewayForm.bkashNumber} onChange={e => setGatewayForm(f => ({ ...f, bkashNumber: e.target.value }))} placeholder="01XXXXXXXXX" /></div>
                  <div className="field"><label>App Key</label><input className="input" value={gatewayForm.bkashAppKey} onChange={e => setGatewayForm(f => ({ ...f, bkashAppKey: e.target.value }))} placeholder="bKash app key" autoComplete="off" /></div>
                  <div className="field"><label>App Secret</label><input className="input" value={gatewayForm.bkashAppSecret} onChange={e => setGatewayForm(f => ({ ...f, bkashAppSecret: e.target.value }))} placeholder="bKash app secret" autoComplete="off" /></div>
                  <div className="field"><label>API Username</label><input className="input" value={gatewayForm.bkashUsername} onChange={e => setGatewayForm(f => ({ ...f, bkashUsername: e.target.value }))} placeholder="bKash username" autoComplete="off" /></div>
                  <div className="field"><label>API Password</label><input className="input" type="password" value={gatewayForm.bkashPassword} onChange={e => setGatewayForm(f => ({ ...f, bkashPassword: e.target.value }))} placeholder="bKash password" autoComplete="new-password" /></div>
                </div>

                <div className="form-section">Nagad</div>
                <label className="small" style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <input
                    type="checkbox" checked={Boolean(gatewayForm.nagadEnabled)}
                    onChange={e => setGatewayForm(f => ({ ...f, nagadEnabled: e.target.checked }))}
                  />
                  Nagad চালু
                </label>
                <div className="grid2">
                  <div className="field">
                    <label>মোড</label>
                    <select className="select" value={gatewayForm.nagadMode} onChange={e => setGatewayForm(f => ({ ...f, nagadMode: e.target.value }))}>
                      <option value="sandbox">Sandbox (টেস্ট)</option>
                      <option value="live">Live (আসল পেমেন্ট)</option>
                    </select>
                  </div>
                  <div className="field"><label>মার্চেন্ট নম্বর</label><input className="input" value={gatewayForm.nagadNumber} onChange={e => setGatewayForm(f => ({ ...f, nagadNumber: e.target.value }))} placeholder="01XXXXXXXXX" /></div>
                  <div className="field"><label>Merchant ID</label><input className="input" value={gatewayForm.nagadMerchantId} onChange={e => setGatewayForm(f => ({ ...f, nagadMerchantId: e.target.value }))} placeholder="Nagad merchant ID" autoComplete="off" /></div>
                  <div className="field"><label>Merchant Key</label><input className="input" value={gatewayForm.nagadMerchantKey} onChange={e => setGatewayForm(f => ({ ...f, nagadMerchantKey: e.target.value }))} placeholder="Nagad merchant key" autoComplete="off" /></div>
                  <div className="field"><label>Public Key (PG)</label><input className="input" value={gatewayForm.nagadPublicKey} onChange={e => setGatewayForm(f => ({ ...f, nagadPublicKey: e.target.value }))} placeholder="Nagad public key" autoComplete="off" /></div>
                </div>

                <div className="small" style={{ marginBottom: 8 }}>
                  এই কী-গুলো শুধু অ্যাডমিন পড়তে পারে (Firestore rules-এ বন্ধ)। ডিপোজিট স্ক্রিনে শুধু
                  মার্চেন্ট নম্বর দেখানো হবে। লাইভ পেমেন্ট কল সার্ভার থেকে হওয়ার কথা, তাই একই কী
                  Render → Environment-এ যোগ করতে হবে—তবেই অটো ডিপোজিট যাচাই চালু হবে।
                </div>
                <button className="btn" type="submit" disabled={busy}>{busy ? 'সেভ হচ্ছে...' : 'গেটওয়ে সেটআপ সেভ করুন'}</button>
              </form>
            </div>

            <div className="panel">
              <div className="panel-head"><div className="panel-title">অ্যাডমিন অ্যাপ</div></div>
              <div className="panel-sub" style={{ marginBottom: 8 }}>শুধু অ্যাডমিনের জন্য আলাদা APK — খুললেই সরাসরি এই কন্ট্রোল প্যানেল।</div>
              <a className="btn sm" style={{ display: 'block', textAlign: 'center', textDecoration: 'none' }} href={settingsForm.downloadAdmin || '/downloads/ff-fire-tour-admin.apk'} target="_blank" rel="noreferrer">Admin APK ডাউনলোড</a>
              <a className="btn secondary sm" style={{ display: 'block', textAlign: 'center', textDecoration: 'none' }} href={settingsForm.downloadAndroid || '/downloads/ff-fire-tour.apk'} target="_blank" rel="noreferrer">ইউজার APK ডাউনলোড</a>
            </div>
          </>
        )}
      </main>
    </div>
  )
}
