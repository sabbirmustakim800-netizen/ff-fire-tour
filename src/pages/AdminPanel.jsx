import { useEffect, useMemo, useRef, useState } from 'react'
import {
  addDoc, collection, deleteDoc, doc, onSnapshot, orderBy, query, runTransaction, serverTimestamp, setDoc, updateDoc,
} from 'firebase/firestore'
import { db } from '../firebase'
import { formatDateTime, formatMoney, parseTime, regStatusLabel, toDateTimeLocal } from '../utils/helpers'
import {
  autoCancelIfExpired, cancelChallenge, cancelTournamentAndRefund, hasRoom, payKillPrize,
  payWinPrize, purgeFinishedArena, refundRegistration, settleChallenge,
} from '../utils/engine'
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

const TABS = [
  { id: 'tournaments', label: 'টুর্নামেন্ট' },
  { id: 'registrations', label: 'রেজিস্ট্রেশন' },
  { id: 'winners', label: 'আরেনা উইনার' },
  { id: 'challenges', label: 'চ্যালেঞ্জ' },
  { id: 'deposits', label: 'ডিপোজিট' },
  { id: 'withdrawals', label: 'উইথড্র' },
  { id: 'settings', label: 'সেটিংস' },
]

function StatusPill({ status }) {
  const s = (status || '').toLowerCase()
  const label = s === 'approved' ? 'Approved' : s === 'rejected' ? 'Rejected'
    : s === 'refunded' ? 'Refunded' : s === 'cancelled' ? 'Cancelled'
      : s === 'joined' ? 'Joined' : 'Pending'
  const cls = s === 'approved' ? 'upcoming' : s === 'rejected' || s === 'cancelled' ? 'closed'
    : s === 'refunded' ? 'refund' : 'live'
  return <span className={`badge ${cls}`}>{label}</span>
}

function WinnerRow({ r, tournament, busy, onPayKills, onPayWinner }) {
  const perKill = Number(tournament?.perKillPrize || 0)
  const winPrize = Number(tournament?.winPrize || 0)
  const [kills, setKills] = useState(r.kills ?? '')
  const k = Math.max(0, Math.floor(Number(kills) || 0))

  return (
    <div className="card">
      <div className="row">
        <div style={{ fontWeight: 700 }}>{r.ffName || r.displayName || 'Player'}</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {r.isWinner && <span className="badge gold">🏆 {r.winPlace || 'Winner'}</span>}
          {r.prizePaid && <span className="badge upcoming">কিল পেইড</span>}
        </div>
      </div>
      <div className="small" style={{ marginTop: 4 }}>UID: {r.ffUid} • ফি: {formatMoney(r.entryFee)}</div>
      <div className="small">
        কিল: <b>{r.kills ?? 0}</b> • কিল প্রাইজ: {formatMoney(r.prizeAmount || 0)} • উইনার প্রাইজ: {formatMoney(r.winnerPrize || 0)}
      </div>

      {!r.refunded && (
        <>
          <div className="killrow">
            <label>কিল</label>
            <input className="input" type="number" min="0" value={kills} onChange={e => setKills(e.target.value)} placeholder="0" />
            <div className="killcalc">= <b>{formatMoney(k * perKill)}</b></div>
          </div>
          <div className="row" style={{ gap: 8, marginTop: 10 }}>
            <button className="btn" style={{ marginTop: 0 }} disabled={busy || r.prizePaid} onClick={() => onPayKills(r, k)}>
              {r.prizePaid ? 'কিল পেইড ✓' : `কিল পে (${formatMoney(k * perKill)})`}
            </button>
            <button className="btn blue" style={{ marginTop: 0 }} disabled={busy || r.winnerPaid || winPrize <= 0} onClick={() => onPayWinner(r)}>
              {r.winnerPaid ? 'বিজয়ী পেইড ✓' : `🏆 বিজয়ী (${formatMoney(winPrize)})`}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

function RegRow({ r, tournament, busy, onApprove, onReject, onRefund }) {
  const perKill = Number(tournament?.perKillPrize || 0)
  const [kills, setKills] = useState(r.kills ?? '')
  const k = Math.max(0, Math.floor(Number(kills) || 0))
  const amount = k * perKill
  const settled = Boolean(r.prizePaid) || Boolean(r.refunded)

  return (
    <div className="card">
      <div className="row">
        <div style={{ fontWeight: 700 }}>{r.tournamentTitle || r.tournamentId}</div>
        <StatusPill status={r.status} />
      </div>
      <div className="small" style={{ marginTop: 6 }}>প্লেয়ার: {r.displayName || r.ffName} • FF: {r.ffName} • UID: {r.ffUid}</div>
      <div className="small" style={{ marginTop: 4 }}>
        এন্ট্রি ফি: {formatMoney(r.entryFee)} • স্ট্যাটাস: {regStatusLabel(r.status)}
        {tournament?.map ? ` • ${tournament.game || 'Free Fire'} / ${tournament.map}` : ''}
      </div>
      <div className="small" style={{ marginTop: 4 }}>User: {r.userId}</div>

      {r.prizePaid && (
        <div className="notice-prize" style={{ marginTop: 8 }}>
          {r.kills ?? 0} কিল × {formatMoney(r.perKillPrize ?? perKill)} = <b>{formatMoney(r.prizeAmount || 0)}</b> পে হয়েছে
        </div>
      )}
      {r.refunded && (
        <div className="notice-refund" style={{ marginTop: 8 }}>রিফান্ড হয়েছে: <b>{formatMoney(r.refundAmount || 0)}</b></div>
      )}

      {!settled && (
        <>
          <div className="killrow">
            <label>কয়টা কিল?</label>
            <input
              className="input"
              type="number"
              min="0"
              value={kills}
              onChange={e => setKills(e.target.value)}
              placeholder="0"
            />
            <div className="killcalc">
              {perKill > 0 ? <>= <b>{formatMoney(amount)}</b></> : <span className="small">প্রতি কিল প্রাইজ সেট নেই</span>}
            </div>
          </div>
          <div className="row" style={{ gap: 8, marginTop: 10 }}>
            <button className="btn" style={{ marginTop: 0 }} disabled={busy} onClick={() => onApprove(r, k)}>
              {busy ? '...' : perKill > 0 ? `Approve & ${formatMoney(amount)} পে` : 'Approve'}
            </button>
            <button className="btn secondary" style={{ marginTop: 0 }} disabled={busy} onClick={() => onReject(r)}>Reject</button>
            <button className="btn secondary" style={{ marginTop: 0 }} disabled={busy} onClick={() => onRefund(r)}>Refund</button>
          </div>
        </>
      )}
    </div>
  )
}

export default function AdminPanel() {
  const [unlocked, setUnlocked] = useState(() => sessionStorage.getItem(ACCESS_KEY) === 'ok')
  const [code, setCode] = useState('')
  const [err, setErr] = useState('')
  const [tab, setTab] = useState('tournaments')
  const [tournaments, setTournaments] = useState([])
  const [regs, setRegs] = useState([])
  const [deposits, setDeposits] = useState([])
  const [withdrawals, setWithdrawals] = useState([])
  const [form, setForm] = useState(emptyTournament)
  const [settingsForm, setSettingsForm] = useState(emptySettings)
  const [editingId, setEditingId] = useState(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [roomDraft, setRoomDraft] = useState({})
  const [challenges, setChallenges] = useState([])
  const [arenaId, setArenaId] = useState('')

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
        if (s.exists()) {
          const d = s.data()
          setSettingsForm({
            bkashNumber: d.bkashNumber || '',
            nagadNumber: d.nagadNumber || '',
            rocketNumber: d.rocketNumber || '',
            downloadAndroid: d.downloadAndroid || '',
            downloadAdmin: d.downloadAdmin || '',
            downloadIos: d.downloadIos || '',
            downloadPc: d.downloadPc || '',
          })
        }
      }, () => {}),
    ]
    return () => unsubs.forEach(u => u())
  }, [unlocked])

  /* auto-cancel campaigns whose start passed without room info */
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

  const tById = useMemo(() => {
    const m = {}
    tournaments.forEach(t => { m[t.id] = t })
    return m
  }, [tournaments])

  /* finished arenas disappear automatically 24h after their start time */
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

  const pendingRegs = useMemo(() => regs.filter(r => !r.prizePaid && !r.refunded).length, [regs])
  const liveChallenges = useMemo(() => challenges.filter(c => c.status !== 'finished' && c.status !== 'cancelled'), [challenges])
  const pendingDeposits = useMemo(() => deposits.filter(r => (r.status || '') === 'pending').length, [deposits])
  const pendingWithdrawals = useMemo(() => withdrawals.filter(r => (r.status || '') === 'pending').length, [withdrawals])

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
      title: t.title || '',
      game: t.game || 'Free Fire',
      map: t.map || 'Bermuda',
      mode: t.mode || 'Squad',
      matchType: t.matchType || 'Custom Room',
      startAt: toDateTimeLocal(t.startAt),
      schedule: t.schedule || '',
      entryFee: t.entryFee ?? '',
      prizePool: t.prizePool ?? '',
      perKillPrize: t.perKillPrize ?? '',
      winPrize: t.winPrize ?? '',
      slots: t.slots || '',
      matchId: t.matchId || '',
      roomId: t.roomId || '',
      roomPassword: t.roomPassword || '',
      rules: t.rules || '',
      status: t.status || 'upcoming',
    })
    setTab('tournaments')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function saveTournament(e) {
    e.preventDefault()
    setBusy(true); setNotice('')
    try {
      const payload = {
        title: form.title.trim(),
        game: form.game,
        map: form.map,
        mode: form.mode,
        matchType: form.matchType,
        startAt: form.startAt ? new Date(form.startAt).toISOString() : '',
        schedule: form.schedule,
        entryFee: form.entryFee === '' ? 0 : Number(form.entryFee),
        prizePool: form.prizePool === '' ? 0 : Number(form.prizePool),
        perKillPrize: form.perKillPrize === '' ? 0 : Number(form.perKillPrize),
        winPrize: form.winPrize === '' ? 0 : Number(form.winPrize),
        slots: form.slots,
        matchId: form.matchId.trim(),
        roomId: form.roomId.trim(),
        roomPassword: form.roomPassword.trim(),
        rules: form.rules,
        status: form.status,
        updatedAt: serverTimestamp(),
      }
      if (editingId) {
        await updateDoc(doc(db, 'tournaments', editingId), payload)
        setNotice('টুর্নামেন্ট আপডেট হয়েছে।')
      } else {
        await addDoc(collection(db, 'tournaments'), { ...payload, createdAt: serverTimestamp() })
        setNotice('নতুন ক্যাম্পেইন তৈরি হয়েছে—রুম আইডি/পাসওয়ার্ড পরে সেট করতে পারবেন।')
      }
      setForm(emptyTournament)
      setEditingId(null)
    } catch (e2) {
      setNotice('সমস্যা: ' + (e2?.message || 'unknown'))
    } finally { setBusy(false) }
  }

  async function saveRoom(t) {
    const d = roomDraft[t.id] || {}
    const roomId = (d.roomId ?? t.roomId ?? '').trim()
    const roomPassword = (d.roomPassword ?? t.roomPassword ?? '').trim()
    const matchId = (d.matchId ?? t.matchId ?? '').trim()
    setBusy(true); setNotice('')
    try {
      await updateDoc(doc(db, 'tournaments', t.id), {
        roomId, roomPassword, matchId, updatedAt: serverTimestamp(),
      })
      setNotice(roomId && roomPassword
        ? `রুম ইনফো সেভ হয়েছে—${t.title} এর প্লেয়াররা এখন রুম আইডি দেখতে পাবে।`
        : `${t.title} আপডেট হয়েছে।`)
      setRoomDraft(prev => ({ ...prev, [t.id]: undefined }))
    } catch (e2) {
      setNotice('সমস্যা: ' + (e2?.message || 'unknown'))
    } finally { setBusy(false) }
  }

  async function removeTournament(id) {
    if (!confirm('এই টুর্নামেন্ট ডিলিট করবেন?')) return
    await deleteDoc(doc(db, 'tournaments', id))
  }

  async function cancelTournament(t) {
    if (!confirm(`“${t.title}” বাতিল করে সবাইর এন্ট্রি ফি ফেরত দেবেন?`)) return
    setBusy(true); setNotice('')
    try {
      const res = await cancelTournamentAndRefund(t, 'অ্যাডমিন ম্যানুয়ালি বাতিল করেছেন', { force: true })
      setNotice(res ? `ম্যাচ বাতিল—${res.refunded} জনকে রিফান্ড দেওয়া হয়েছে।` : 'এই টুর্নামেন্ট আগেই বাতিল হয়েছে।')
    } catch (e2) {
      setNotice('সমস্যা: ' + (e2?.message || 'unknown'))
    } finally { setBusy(false) }
  }

  async function saveSettings(e) {
    e.preventDefault()
    setBusy(true); setNotice('')
    try {
      await setDoc(doc(db, 'settings', 'app'), { ...settingsForm, updatedAt: serverTimestamp() }, { merge: true })
      setNotice('সেটিংস সেভ হয়েছে—পেমেন্ট নম্বর ও ডাউনলোড লিংক এখন সব ইউজার দেখতে পাবে।')
    } catch (e2) {
      setNotice('সমস্যা: ' + (e2?.message || 'unknown'))
    } finally { setBusy(false) }
  }

  async function approveRegistration(r, kills) {
    const t = tById[r.tournamentId] || {}
    const perKill = Number(t.perKillPrize || 0)
    setBusy(true); setNotice('')
    try {
      const amount = await payKillPrize(r, kills, perKill)
      setNotice(amount > 0
        ? `${r.ffName || 'প্লেয়ার'}-কে ${kills} কিল অনুযায়ী ${formatMoney(amount)} পে করা হয়েছে।`
        : 'অ্যাপ্রুভ হয়েছে (প্রতি কিল প্রাইজ সেট করা নেই, তাই কোনো পেমেন্ট হয়নি)।')
    } catch (e2) {
      const m = e2?.message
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
        tx.update(userRef, { balance: bal + Number(d.amount || 0) })
        tx.update(ref, { status: 'approved', adminNote: 'পেমেন্ট যাচাই করে ব্যালেন্স যোগ করা হয়েছে।', reviewedAt: serverTimestamp() })
      })
      setNotice(`${d.userName || 'ইউজার'}-এর ব্যালেন্সে ${formatMoney(d.amount)} যোগ হয়েছে।`)
    } catch (e2) {
      setNotice('সমস্যা: ' + (e2?.message || 'unknown'))
    }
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
          /* older requests were created before the hold — deduct now */
          const userRef = doc(db, 'users', d.userId)
          const userSnap = await tx.get(userRef)
          const bal = Number(userSnap.data()?.balance || 0)
          if (bal < Number(d.amount || 0)) throw new Error('INSUFFICIENT_BALANCE')
          tx.update(userRef, { balance: bal - Number(d.amount || 0), updatedAt: serverTimestamp() })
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
      setNotice(`${r.ffName || 'প্লেয়ার'}-কে ${kills} কিল × ${formatMoney(t.perKillPrize || 0)} = ${formatMoney(amount)} পে করা হয়েছে।`)
    } catch (e2) {
      const m = e2?.message
      setNotice(m === 'ALREADY_PAID' ? 'এই প্লেয়ারকে আগেই পে করা হয়েছে।'
        : m === 'REFUNDED' ? 'এই রেজিস্ট্রেশন রিফান্ড হয়ে গেছে।'
          : 'সমস্যা: ' + (m || 'unknown'))
    } finally { setBusy(false) }
  }

  async function payArenaWinner(r) {
    const t = tById[r.tournamentId] || {}
    setBusy(true); setNotice('')
    try {
      const amount = await payWinPrize(r, Number(t.winPrize || 0), 'Winner')
      setNotice(`🏆 ${r.ffName || 'প্লেয়ার'}-কে বিজয়ী প্রাইজ ${formatMoney(amount)} পে করা হয়েছে।`)
    } catch (e2) {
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
    setNotice(`${count} জনকে মোট ${formatMoney(total)} কিল-প্রাইজ পে করা হয়েছে।`)
  }

  async function declareChallengeWinner(ch, winnerId) {
    setBusy(true); setNotice('')
    try {
      const prize = await settleChallenge(ch, winnerId)
      setNotice(`চ্যালেঞ্জ শেষ—বিজয়ীকে ${formatMoney(prize)} পে করা হয়েছে।`)
    } catch (e2) {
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
      <div className="app">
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
              <input className="input" value={code} onChange={e => setCode(e.target.value)} placeholder="Access Code" />
              <button className="btn" type="submit">প্রবেশ করুন</button>
            </form>
            {err && <div className="error">{err}</div>}
          </div>
        </main>
      </div>
    )
  }

  return (
    <div className="app" style={{ maxWidth: 720 }}>
      <header className="header">
        <div className="brand">
          <img className="logo-img" src="/logo.png" alt="FF Fire Tour" />
          <div><h1>Admin Panel</h1><p>FF Fire Tour • টুর্নামেন্ট, ওয়ালেট ও পেমেন্ট</p></div>
        </div>
        <div className="tabs">
          {TABS.map(t => (
            <button key={t.id} className={`tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
              {t.label}
              {t.id === 'registrations' && pendingRegs > 0 ? ` (${pendingRegs})` : ''}
              {t.id === 'deposits' && pendingDeposits > 0 ? ` (${pendingDeposits})` : ''}
              {t.id === 'withdrawals' && pendingWithdrawals > 0 ? ` (${pendingWithdrawals})` : ''}
              {t.id === 'challenges' && liveChallenges.length > 0 ? ` (${liveChallenges.length})` : ''}
            </button>
          ))}
        </div>
      </header>

      <main className="content">
        {notice && <div className={/সমস্যা|যায়নি|নেই/.test(notice) ? 'error card' : 'success card'} style={{ marginBottom: 12 }}>{notice}</div>}

        {tab === 'tournaments' && (
          <>
            <div className="card">
              <div style={{ fontWeight: 700, marginBottom: 8 }}>{editingId ? 'টুর্নামেন্ট এডিট করুন' : 'নতুন ক্যাম্পেইন তৈরি করুন'}</div>
              <form onSubmit={saveTournament}>
                <div className="field"><label>টুর্নামেন্ট নাম</label><input className="input" required value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} placeholder="যেমন: FF Fire Tour Friday Squad" /></div>

                <div className="meta" style={{ marginTop: 0 }}>
                  <div className="field">
                    <label>গেম</label>
                    <select className="select" value={form.game} onChange={e => setForm(f => ({ ...f, game: e.target.value }))}>
                      {GAMES.map(g => <option key={g} value={g}>{g}</option>)}
                    </select>
                  </div>
                  <div className="field">
                    <label>ম্যাপ</label>
                    <select className="select" value={form.map} onChange={e => setForm(f => ({ ...f, map: e.target.value }))}>
                      {MAPS.map(m => <option key={m} value={m}>{m}</option>)}
                    </select>
                  </div>
                  <div className="field">
                    <label>মোড</label>
                    <select className="select" value={form.mode} onChange={e => setForm(f => ({ ...f, mode: e.target.value }))}>
                      {MODES.map(m => <option key={m} value={m}>{m}</option>)}
                    </select>
                  </div>
                  <div className="field">
                    <label>ম্যাচ টাইপ</label>
                    <select className="select" value={form.matchType} onChange={e => setForm(f => ({ ...f, matchType: e.target.value }))}>
                      {MATCH_TYPES.map(m => <option key={m} value={m}>{m}</option>)}
                    </select>
                  </div>
                  <div className="field"><label>শুরুর সময় (countdown)</label><input className="input" type="datetime-local" value={form.startAt} onChange={e => setForm(f => ({ ...f, startAt: e.target.value }))} /></div>
                  <div className="field"><label>সময় লেখা (ঐচ্ছিক)</label><input className="input" value={form.schedule} onChange={e => setForm(f => ({ ...f, schedule: e.target.value }))} placeholder="আজ রাত 9:00 PM" /></div>
                  <div className="field"><label>স্ট্যাটাস</label>
                    <select className="select" value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value }))}>
                      <option value="upcoming">upcoming</option>
                      <option value="live">live</option>
                      <option value="closed">closed</option>
                      <option value="completed">completed</option>
                      <option value="cancelled">cancelled</option>
                    </select>
                  </div>
                  <div className="field"><label>স্লট</label><input className="input" value={form.slots} onChange={e => setForm(f => ({ ...f, slots: e.target.value }))} placeholder="48" /></div>
                  <div className="field"><label>এন্ট্রি ফি (৳)</label><input className="input" type="number" value={form.entryFee} onChange={e => setForm(f => ({ ...f, entryFee: e.target.value }))} /></div>
                  <div className="field"><label>প্রতি কিল প্রাইজ (৳)</label><input className="input" type="number" value={form.perKillPrize} onChange={e => setForm(f => ({ ...f, perKillPrize: e.target.value }))} placeholder="20" /></div>
                  <div className="field"><label>প্রাইজ পুল (৳)</label><input className="input" type="number" value={form.prizePool} onChange={e => setForm(f => ({ ...f, prizePool: e.target.value }))} /></div>
                  <div className="field"><label>উইনার প্রাইজ — নির্দিষ্ট (৳)</label><input className="input" type="number" value={form.winPrize} onChange={e => setForm(f => ({ ...f, winPrize: e.target.value }))} placeholder="যেমন 500" /></div>
                </div>

                <div className="field"><label>নিয়ম/নোট</label><input className="input" value={form.rules} onChange={e => setForm(f => ({ ...f, rules: e.target.value }))} /></div>

                <div className="roombox">
                  <div style={{ fontWeight: 700, fontSize: 13 }}>রুম ইনফো — পরে সেট করলেও চলবে</div>
                  <div className="small" style={{ marginBottom: 6 }}>শুরুর সময়ের মধ্যে রুম আইডি ও পাসওয়ার্ড না দিলে ক্যাম্পেইন অটো বাতিল হবে এবং সবার এন্ট্রি ফি ফেরত যাবে।</div>
                  <div className="field"><label>Match ID</label><input className="input" value={form.matchId} onChange={e => setForm(f => ({ ...f, matchId: e.target.value }))} placeholder="ম্যাচ আইডি" /></div>
                  <div className="field"><label>Room ID</label><input className="input" value={form.roomId} onChange={e => setForm(f => ({ ...f, roomId: e.target.value }))} /></div>
                  <div className="field"><label>Room Password</label><input className="input" value={form.roomPassword} onChange={e => setForm(f => ({ ...f, roomPassword: e.target.value }))} /></div>
                </div>

                <div className="row" style={{ gap: 8 }}>
                  <button className="btn" type="submit" disabled={busy}>{busy ? 'সেভ হচ্ছে...' : (editingId ? 'আপডেট করুন' : 'ক্যাম্পেইন তৈরি করুন')}</button>
                  {editingId && <button type="button" className="btn secondary" onClick={() => { setEditingId(null); setForm(emptyTournament) }}>বাতিল</button>}
                </div>
              </form>
            </div>

            <h3 className="section-title">সব ক্যাম্পেইন ({tournaments.length})</h3>
            {tournaments.map(t => {
              const draft = roomDraft[t.id] || { roomId: t.roomId || '', roomPassword: t.roomPassword || '', matchId: t.matchId || '' }
              const st = (t.status || '').toLowerCase()
              return (
                <div className="card" key={t.id}>
                  <div className="row">
                    <div>
                      <div style={{ fontWeight: 700 }}>{t.title}</div>
                      <div className="muted">{t.game || 'Free Fire'} • {t.map || '—'} • {t.mode || '—'}</div>
                      <div className="muted">
                        {t.startAt ? formatDateTime(t.startAt) : (t.schedule || 'TBA')} • Fee: {formatMoney(t.entryFee)}
                        {' '}• প্রতি কিল: {Number(t.perKillPrize || 0) > 0 ? formatMoney(t.perKillPrize) : '—'}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <span className="badge">{t.status || 'upcoming'}</span>
                      <div style={{ marginTop: 6 }}>{hasRoom(t) ? <span className="badge upcoming">Room সেট</span> : <span className="badge live">Room বাকি</span>}</div>
                    </div>
                  </div>

                  <div className="roombox" style={{ marginTop: 10 }}>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>রুম ইনফো আপডেট</div>
                    <div className="field"><label>Match ID</label><input className="input" value={draft.matchId || ''} onChange={e => setRoomDraft(p => ({ ...p, [t.id]: { ...draft, matchId: e.target.value } }))} /></div>
                    <div className="field"><label>Room ID</label><input className="input" value={draft.roomId || ''} onChange={e => setRoomDraft(p => ({ ...p, [t.id]: { ...draft, roomId: e.target.value } }))} /></div>
                    <div className="field"><label>Room Password</label><input className="input" value={draft.roomPassword || ''} onChange={e => setRoomDraft(p => ({ ...p, [t.id]: { ...draft, roomPassword: e.target.value } }))} /></div>
                    <button className="btn" type="button" disabled={busy} onClick={() => saveRoom(t)}>রুম ইনফো সেভ করুন</button>
                  </div>

                  <div className="row" style={{ gap: 8, marginTop: 10 }}>
                    <button className="btn secondary" style={{ marginTop: 0 }} onClick={() => editTournament(t)}>এডিট</button>
                    <button className="btn secondary" style={{ marginTop: 0 }} disabled={busy || st === 'cancelled'} onClick={() => cancelTournament(t)}>বাতিল + রিফান্ড</button>
                    <button className="btn secondary" style={{ marginTop: 0 }} onClick={() => removeTournament(t.id)}>ডিলিট</button>
                  </div>
                </div>
              )
            })}
          </>
        )}

        {tab === 'registrations' && (
          <>
            <h3 className="section-title">রেজিস্ট্রেশন ({regs.length})</h3>
            <div className="small" style={{ marginBottom: 10 }}>প্রতিটি প্লেয়ারের কিল সংখ্যা লিখে Approve চাপলে কিল × প্রতি কিল প্রাইজ ওয়ালেটে যোগ হবে।</div>
            {regs.length === 0 && <div className="card empty">এখনো কোনো রেজিস্ট্রেশন নেই।</div>}
            {regs.map(r => (
              <RegRow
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
            <h3 className="section-title">আরেনা উইনার লিস্ট</h3>
            <div className="card">
              <div className="small" style={{ marginBottom: 8 }}>
                আরেনা বেছে নিন—সেই আরেনায় জয়েন করা সব প্লেয়ার, তাদের কিল ও রেওয়ার্ড এখানেই। দুটো রেওয়ার্ড সিস্টেম: প্রতি কিল প্রাইজ ও নির্দিষ্ট উইনার প্রাইজ।
              </div>
              <select className="select" value={arenaId} onChange={e => setArenaId(e.target.value)}>
                <option value="">— আরেনা বাছুন —</option>
                {tournaments.map(t => (
                  <option key={t.id} value={t.id}>{t.title}{t.startAt ? ` • ${formatDateTime(t.startAt)}` : ''}</option>
                ))}
              </select>
            </div>

            {arenaId && (() => {
              const t = tById[arenaId] || {}
              const list = regs.filter(r => r.tournamentId === arenaId)
              return (
                <>
                  <div className="card">
                    <div className="row">
                      <div style={{ fontWeight: 800 }}>{t.title}</div>
                      <span className="badge gold">{list.length} জন জয়েন</span>
                    </div>
                    <div className="small" style={{ marginTop: 6 }}>
                      প্রতি কিল: {formatMoney(t.perKillPrize || 0)} • উইনার প্রাইজ: {formatMoney(t.winPrize || 0)}
                    </div>
                    <button className="btn" disabled={busy || list.length === 0} onClick={() => payAllKills(list)}>
                      সব কিল পে করুন (Auto Settle)
                    </button>
                  </div>
                  {list.length === 0 && <div className="card empty">এই আরেনায় এখনো কেউ জয়েন করেনি।</div>}
                  {list.map(r => (
                    <WinnerRow
                      key={r.id}
                      r={r}
                      tournament={t}
                      busy={busy}
                      onPayKills={payArenaKills}
                      onPayWinner={payArenaWinner}
                    />
                  ))}
                </>
              )
            })()}
          </>
        )}

        {tab === 'challenges' && (
          <>
            <h3 className="section-title">ইউজার চ্যালেঞ্জ ({challenges.length})</h3>
            <div className="small" style={{ marginBottom: 10 }}>
              দুজন প্লেয়ার স্টেক রেখে চ্যালেঞ্জ করেছে—রেজাল্ট দেখে বিজয়ী ঘোষণা করলে পুরো পট তার ওয়ালেটে যাবে।
            </div>
            {challenges.length === 0 && <div className="card empty">এখনো কোনো চ্যালেঞ্জ নেই।</div>}
            {challenges.map(c => (
              <div className="card" key={c.id}>
                <div className="row">
                  <div style={{ fontWeight: 700 }}>{c.creatorName} {c.opponentName ? `vs ${c.opponentName}` : '• প্রতিপক্ষের অপেক্ষায়'}</div>
                  <span className={`badge ${c.status === 'finished' ? 'upcoming' : c.status === 'cancelled' ? 'closed' : 'live'}`}>{c.status}</span>
                </div>
                <div className="small" style={{ marginTop: 4 }}>
                  স্টেক: {formatMoney(c.stake)} • পট: {formatMoney(c.escrow || Number(c.stake || 0) * 2)} • {c.mode}
                </div>
                {c.status === 'matched' && (
                  <div className="row" style={{ gap: 8, marginTop: 10 }}>
                    <button className="btn" style={{ marginTop: 0 }} disabled={busy} onClick={() => declareChallengeWinner(c, c.creatorId)}>
                      {c.creatorName} জিতেছে
                    </button>
                    <button className="btn blue" style={{ marginTop: 0 }} disabled={busy} onClick={() => declareChallengeWinner(c, c.opponentId)}>
                      {c.opponentName} জিতেছে
                    </button>
                  </div>
                )}
                {(c.status === 'open' || c.status === 'matched') && (
                  <button className="btn secondary" disabled={busy} onClick={() => dropChallenge(c)}>বাতিল + স্টেক ফেরত</button>
                )}
                {c.status === 'finished' && (
                  <div className="notice-prize" style={{ marginTop: 8 }}>
                    বিজয়ী: <b>{c.winnerId === c.creatorId ? c.creatorName : c.opponentName}</b> • প্রাইজ: <b>{formatMoney(c.prize || 0)}</b>
                  </div>
                )}
              </div>
            ))}
          </>
        )}

        {tab === 'deposits' && (
          <>
            <h3 className="section-title">ডিপোজিট রিকোয়েস্ট ({deposits.length})</h3>
            {deposits.length === 0 && <div className="card empty">কোনো ডিপোজিট রিকোয়েস্ট নেই।</div>}
            {deposits.map(d => (
              <div className="card" key={d.id}>
                <div className="row"><div style={{ fontWeight: 700 }}>{formatMoney(d.amount)} • {d.method}</div><StatusPill status={d.status} /></div>
                <div className="small" style={{ marginTop: 6 }}>প্লেয়ার: {d.userName} • FF UID: {d.ffUid || '-'}</div>
                <div className="small">Sender: <b>{d.senderNumber}</b> • TrxID: <b>{d.trxId}</b></div>
                <div className="small">User: {d.userId}</div>
                <div className="row" style={{ gap: 8, marginTop: 10 }}>
                  <button className="btn" style={{ marginTop: 0 }} disabled={(d.status || '') !== 'pending'} onClick={() => approveDeposit(d)}>Approve & ব্যালেন্স যোগ</button>
                  <button className="btn secondary" style={{ marginTop: 0 }} disabled={(d.status || '') !== 'pending'} onClick={() => rejectDeposit(d)}>Reject</button>
                </div>
              </div>
            ))}
          </>
        )}

        {tab === 'withdrawals' && (
          <>
            <h3 className="section-title">উইথড্র রিকোয়েস্ট ({withdrawals.length})</h3>
            {withdrawals.length === 0 && <div className="card empty">কোনো উইথড্র রিকোয়েস্ট নেই।</div>}
            {withdrawals.map(w => (
              <div className="card" key={w.id}>
                <div className="row"><div style={{ fontWeight: 700 }}>{formatMoney(w.amount)} • {w.method} • {w.accountType}</div><StatusPill status={w.status} /></div>
                <div className="small" style={{ marginTop: 6 }}>প্লেয়ার: {w.userName} • FF UID: {w.ffUid || '-'}</div>
                <div className="small">অ্যাকাউন্ট নম্বর: <b>{w.accountNumber}</b></div>
                <div className="small">User: {w.userId}</div>
                <div className="row" style={{ gap: 8, marginTop: 10 }}>
                  <button className="btn" style={{ marginTop: 0 }} disabled={(w.status || '') !== 'pending'} onClick={() => approveWithdraw(w)}>Approve (ব্যালেন্স কাটুন)</button>
                  <button className="btn secondary" style={{ marginTop: 0 }} disabled={(w.status || '') !== 'pending'} onClick={() => rejectWithdraw(w)}>Reject</button>
                </div>
              </div>
            ))}
          </>
        )}

        {tab === 'settings' && (
          <div className="card">
            <div style={{ fontWeight: 700, marginBottom: 4 }}>পেমেন্ট নম্বর (স্থায়ী)</div>
            <div className="small" style={{ marginBottom: 10 }}>একবার সেট করলে সব টুর্নামেন্ট/সব ইউজারের জন্য থাকবে—প্রতিবার নতুন করে দিতে হবে না।</div>
            <form onSubmit={saveSettings}>
              <div className="field"><label>bKash Personal Number</label><input className="input" value={settingsForm.bkashNumber} onChange={e => setSettingsForm(f => ({ ...f, bkashNumber: e.target.value }))} placeholder="01XXXXXXXXX" /></div>
              <div className="field"><label>Nagad Personal Number</label><input className="input" value={settingsForm.nagadNumber} onChange={e => setSettingsForm(f => ({ ...f, nagadNumber: e.target.value }))} placeholder="01XXXXXXXXX" /></div>
              <div className="field"><label>Rocket Personal Number</label><input className="input" value={settingsForm.rocketNumber} onChange={e => setSettingsForm(f => ({ ...f, rocketNumber: e.target.value }))} placeholder="01XXXXXXXXX" /></div>
              <div style={{ fontWeight: 700, margin: '12px 0 4px' }}>অ্যাপ ডাউনলোড লিংক</div>
              <div className="field"><label>Android APK লিংক (ইউজার)</label><input className="input" value={settingsForm.downloadAndroid} onChange={e => setSettingsForm(f => ({ ...f, downloadAndroid: e.target.value }))} placeholder="https://...apk" /></div>
              <div className="field"><label>Admin APK লিংক</label><input className="input" value={settingsForm.downloadAdmin} onChange={e => setSettingsForm(f => ({ ...f, downloadAdmin: e.target.value }))} placeholder="https://...admin.apk" /></div>
              <div className="field"><label>iOS লিংক</label><input className="input" value={settingsForm.downloadIos} onChange={e => setSettingsForm(f => ({ ...f, downloadIos: e.target.value }))} placeholder="https://..." /></div>
              <div className="field"><label>PC লিংক</label><input className="input" value={settingsForm.downloadPc} onChange={e => setSettingsForm(f => ({ ...f, downloadPc: e.target.value }))} placeholder="https://..." /></div>
              <button className="btn" type="submit" disabled={busy}>{busy ? 'সেভ হচ্ছে...' : 'সেটিংস সেভ করুন'}</button>
            </form>

            <div className="roombox" style={{ marginTop: 14 }}>
              <div style={{ fontWeight: 700, fontSize: 13 }}>অ্যাডমিন অ্যাপ ডাউনলোড</div>
              <div className="small" style={{ marginBottom: 8 }}>শুধু অ্যাডমিনের জন্য আলাদা APK — খুললেই সরাসরি এই কন্ট্রোল প্যানেল আসবে।</div>
              <a className="btn" style={{ display: 'block', textAlign: 'center', textDecoration: 'none' }} href={settingsForm.downloadAdmin || '/downloads/ff-fire-tour-admin.apk'} target="_blank" rel="noreferrer">Admin APK ডাউনলোড</a>
              <a className="btn secondary" style={{ display: 'block', textAlign: 'center', textDecoration: 'none', marginTop: 8 }} href={settingsForm.downloadAndroid || '/downloads/ff-fire-tour.apk'} target="_blank" rel="noreferrer">ইউজার APK ডাউনলোড</a>
            </div>
          </div>
        )}
      </main>
    </div>
  )
}
