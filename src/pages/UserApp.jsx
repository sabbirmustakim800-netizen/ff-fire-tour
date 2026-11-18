import { useEffect, useMemo, useRef, useState } from 'react'
import {
  addDoc, collection, doc, onSnapshot, orderBy, query, runTransaction, serverTimestamp, setDoc, where,
} from 'firebase/firestore'
import { onAuthStateChanged, signInAnonymously, updateProfile } from 'firebase/auth'
import { auth, db } from '../firebase'
import {
  countdownLabel, formatDateTime, formatMoney, normStatus, parseTime, regStatusLabel,
} from '../utils/helpers'
import { autoCancelIfExpired, hasRoom } from '../utils/engine'

const TABS = [
  { id: 'home', label: 'টুর্নামেন্ট' },
  { id: 'wallet', label: 'ওয়ালেট' },
  { id: 'my', label: 'আমার ম্যাচ' },
  { id: 'download', label: 'ডাউনলোড' },
  { id: 'profile', label: 'প্রোফাইল' },
]

const METHODS = ['bKash', 'Nagad', 'Rocket']
const ACCOUNT_TYPES = ['Personal', 'Agent', 'Merchant']

const APK_URL = '/downloads/ff-fire-tour.apk'
const RELEASES_URL = 'https://github.com/sabbirmustakim800-netizen/ff-fire-tour/releases'

const emptyProfile = { displayName: '', ffName: '', ffUid: '', phone: '' }

function Badge({ status }) {
  const s = normStatus(status)
  if (s === 'live') return <span className="badge live">LIVE</span>
  if (s === 'cancelled') return <span className="badge cancelled">CANCELLED</span>
  if (s === 'closed' || s === 'completed') return <span className="badge closed">CLOSED</span>
  return <span className="badge upcoming">UPCOMING</span>
}

function StatusPill({ status }) {
  const s = (status || '').toLowerCase()
  const label = regStatusLabel(status)
  const cls = s === 'approved' ? 'upcoming'
    : s === 'rejected' || s === 'cancelled' ? 'closed'
      : s === 'refunded' ? 'refund'
        : s === 'pending' ? 'live' : ''
  return <span className={`badge ${cls}`}>{label}</span>
}

function Countdown({ startAt, status }) {
  const [, tick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => tick(n => n + 1), 1000)
    return () => clearInterval(id)
  }, [])

  const s = normStatus(status)
  if (s === 'cancelled') return <div className="countdown off">ম্যাচ বাতিল</div>
  const start = parseTime(startAt)
  if (!start) return <div className="countdown off">শুরুর সময় এখনো সেট হয়নি</div>

  const diff = start - Date.now()
  if (diff <= 0) return <div className="countdown off">শুরুর সময় হয়ে গেছে</div>

  const d = Math.floor(diff / 86400000)
  const h = Math.floor((diff % 86400000) / 3600000)
  const m = Math.floor((diff % 3600000) / 60000)
  const sec = Math.floor((diff % 60000) / 1000)
  return (
    <div className="countdown">
      <div className="cd-label">ম্যাচ শুরু হতে বাকি</div>
      <div className="cd-row">
        {d > 0 && <b>{d}<span>দিন</span></b>}
        <b>{String(h).padStart(2, '0')}<span>ঘণ্টা</span></b>
        <b>{String(m).padStart(2, '0')}<span>মিনিট</span></b>
        <b>{String(sec).padStart(2, '0')}<span>সেকেন্ড</span></b>
      </div>
    </div>
  )
}

export default function UserApp() {
  const [tab, setTab] = useState('home')
  const [uid, setUid] = useState('')
  const [profile, setProfile] = useState(emptyProfile)
  const [balance, setBalance] = useState(0)
  const [tournaments, setTournaments] = useState([])
  const [regs, setRegs] = useState([])
  const [deposits, setDeposits] = useState([])
  const [withdrawals, setWithdrawals] = useState([])
  const [settings, setSettings] = useState({})
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [profileMsg, setProfileMsg] = useState('')

  const [depositForm, setDepositForm] = useState({ amount: '', method: 'bKash', senderNumber: '', trxId: '' })
  const [withdrawForm, setWithdrawForm] = useState({ amount: '', method: 'bKash', accountType: 'Personal', accountNumber: '' })

  const autoCancelRef = useRef(new Set())
  const tournamentsRef = useRef([])
  tournamentsRef.current = tournaments

  /* ---------- identity (anonymous auth, device-id fallback) ---------- */
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      if (!u) {
        try { await signInAnonymously(auth) } catch { /* anonymous auth off: device id fallback */ }
        if (!auth.currentUser) {
          let id = localStorage.getItem('fffiretour_device_id')
          if (!id) {
            id = 'device-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36)
            localStorage.setItem('fffiretour_device_id', id)
          }
          setUid(id)
        }
        return
      }
      setUid(u.uid)
    })
    return () => unsub()
  }, [])

  /* ---------- live user doc (profile + wallet balance) ---------- */
  useEffect(() => {
    if (!uid) return
    const ref = doc(db, 'users', uid)
    return onSnapshot(ref, (snap) => {
      if (!snap.exists()) {
        setDoc(ref, { ...emptyProfile, balance: 0, createdAt: serverTimestamp() }, { merge: true }).catch(() => {})
        return
      }
      const d = snap.data()
      setProfile({
        displayName: d.displayName || '',
        ffName: d.ffName || '',
        ffUid: d.ffUid || '',
        phone: d.phone || '',
      })
      setBalance(Number(d.balance || 0))
    }, () => {})
  }, [uid])

  /* ---------- public tournaments ---------- */
  useEffect(() => {
    const q = query(collection(db, 'tournaments'), orderBy('createdAt', 'desc'))
    return onSnapshot(q, (snap) => {
      setTournaments(snap.docs.map(d => ({ id: d.id, ...d.data() })))
      setLoading(false)
    }, () => setLoading(false))
  }, [])

  /* ---------- admin payment/download settings (persistent) ---------- */
  useEffect(() => {
    return onSnapshot(doc(db, 'settings', 'app'), (snap) => setSettings(snap.exists() ? snap.data() : {}), () => {})
  }, [])

  /* ---------- my registrations / deposits / withdrawals ---------- */
  useEffect(() => {
    if (!uid) return
    const rq = query(collection(db, 'registrations'), where('userId', '==', uid))
    const dq = query(collection(db, 'deposits'), where('userId', '==', uid))
    const wq = query(collection(db, 'withdrawals'), where('userId', '==', uid))
    const u1 = onSnapshot(rq, (s) => setRegs(s.docs.map(d => ({ id: d.id, ...d.data() }))), () => {})
    const u2 = onSnapshot(dq, (s) => setDeposits(s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => sortTime(b) - sortTime(a))), () => {})
    const u3 = onSnapshot(wq, (s) => setWithdrawals(s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => sortTime(b) - sortTime(a))), () => {})
    return () => { u1(); u2(); u3() }
  }, [uid])

  /* ---------- auto-cancel campaigns whose room was never set ---------- */
  useEffect(() => {
    let stopped = false
    async function sweep() {
      for (const t of tournamentsRef.current) {
        if (stopped) return
        if (!t.startAt) continue
        const st = normStatus(t.status)
        if (st === 'cancelled' || st === 'completed') continue
        if (hasRoom(t)) continue
        if (Date.now() < parseTime(t.startAt)) continue
        if (autoCancelRef.current.has(t.id)) continue
        autoCancelRef.current.add(t.id)
        const res = await autoCancelIfExpired(t).catch(() => false)
        if (!res) autoCancelRef.current.delete(t.id)
      }
    }
    sweep()
    const id = setInterval(sweep, 15000)
    return () => { stopped = true; clearInterval(id) }
  }, [tournaments])

  const tById = useMemo(() => {
    const m = {}
    tournaments.forEach(t => { m[t.id] = t })
    return m
  }, [tournaments])

  const regByTournament = useMemo(() => {
    const m = {}
    regs.forEach(r => { m[r.tournamentId] = r })
    return m
  }, [regs])

  /* ---------- actions ---------- */
  async function saveProfile(e) {
    e.preventDefault()
    if (!uid) return
    setProfileMsg('')
    try {
      await setDoc(doc(db, 'users', uid), { ...profile, updatedAt: serverTimestamp() }, { merge: true })
      if (profile.displayName && auth.currentUser) {
        await updateProfile(auth.currentUser, { displayName: profile.displayName }).catch(() => {})
      }
      setProfileMsg('প্রোফাইল সেভ হয়েছে।')
    } catch (err) {
      setProfileMsg('সেভ করা যায়নি: ' + (err?.message || 'unknown error'))
    }
  }

  function openJoin(t) {
    setMsg('')
    if (!profile.ffName || !profile.ffUid) {
      setTab('profile')
      setMsg('জয়েন করতে আগে আপনার Free Fire নাম ও UID দিন।')
      return
    }
    setSelected(t)
  }

  async function confirmJoin() {
    if (!uid || !selected) return
    const fee = Number(selected.entryFee || 0)
    setBusy(true)
    setMsg('')
    try {
      const payload = {
        tournamentId: selected.id,
        tournamentTitle: selected.title || 'Tournament',
        game: selected.game || 'Free Fire',
        map: selected.map || 'Bermuda',
        userId: uid,
        displayName: profile.displayName || profile.ffName,
        ffName: profile.ffName,
        ffUid: profile.ffUid,
        phone: profile.phone || '',
        entryFee: fee,
        status: 'joined',
        refunded: false,
        prizePaid: false,
        updatedAt: serverTimestamp(),
      }
      if (fee > 0) {
        const userRef = doc(db, 'users', uid)
        const regRef = doc(collection(db, 'registrations'))
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(userRef)
          const bal = Number(snap.data()?.balance || 0)
          if (bal < fee) throw new Error('INSUFFICIENT_BALANCE')
          tx.update(userRef, { balance: bal - fee })
          tx.set(regRef, { ...payload, createdAt: serverTimestamp() })
        })
      } else {
        await addDoc(collection(db, 'registrations'), { ...payload, createdAt: serverTimestamp() })
      }
      setSelected(null)
      setTab('my')
      setMsg(fee > 0
        ? `ওয়ালেট থেকে ${formatMoney(fee)} কেটে নেওয়া হয়েছে। রুম আইডি ও পাসওয়ার্ড অ্যাডমিন শুরুর আগে সেট করবেন।`
        : 'আপনি সফলভাবে জয়েন করেছেন!')
    } catch (err) {
      if (err?.message === 'INSUFFICIENT_BALANCE') setMsg('ব্যালেন্স যথেষ্ট নয়। ওয়ালেটে ডিপোজিট করুন।')
      else setMsg('জয়েন করা যায়নি: ' + (err?.message || 'unknown error'))
    } finally {
      setBusy(false)
    }
  }

  async function submitDeposit(e) {
    e.preventDefault()
    const amount = Number(depositForm.amount || 0)
    if (!uid) return
    if (!amount || amount < 1) { setMsg('সঠিক পরিমাণ লিখুন।'); return }
    if (!depositForm.senderNumber.trim() || !depositForm.trxId.trim()) {
      setMsg('যে নম্বর থেকে পাঠিয়েছেন এবং TrxID দিন।')
      return
    }
    setBusy(true)
    setMsg('')
    try {
      await addDoc(collection(db, 'deposits'), {
        userId: uid,
        userName: profile.displayName || profile.ffName || 'Player',
        ffUid: profile.ffUid || '',
        amount,
        method: depositForm.method,
        senderNumber: depositForm.senderNumber.trim(),
        trxId: depositForm.trxId.trim(),
        status: 'pending',
        createdAt: serverTimestamp(),
      })
      setDepositForm({ amount: '', method: depositForm.method, senderNumber: '', trxId: '' })
      setMsg('ডিপোজিট রিকোয়েস্ট জমা হয়েছে। অ্যাডমিন যাচাই করে ব্যালেন্স যোগ করবেন।')
    } catch (err) {
      setMsg('ডিপোজিট জমা দেওয়া যায়নি: ' + (err?.message || 'unknown error'))
    } finally {
      setBusy(false)
    }
  }

  async function submitWithdraw(e) {
    e.preventDefault()
    const amount = Number(withdrawForm.amount || 0)
    if (!uid) return
    if (!amount || amount < 1) { setMsg('সঠিক পরিমাণ লিখুন।'); return }
    if (amount > balance) { setMsg('ব্যালেন্সের চেয়ে বেশি উইথড্র করা যাবে না।'); return }
    if (!withdrawForm.accountNumber.trim()) { setMsg('অ্যাকাউন্ট নম্বর দিন।'); return }
    setBusy(true)
    setMsg('')
    try {
      await addDoc(collection(db, 'withdrawals'), {
        userId: uid,
        userName: profile.displayName || profile.ffName || 'Player',
        ffUid: profile.ffUid || '',
        amount,
        method: withdrawForm.method,
        accountType: withdrawForm.accountType,
        accountNumber: withdrawForm.accountNumber.trim(),
        status: 'pending',
        createdAt: serverTimestamp(),
      })
      setWithdrawForm({ amount: '', method: withdrawForm.method, accountType: withdrawForm.accountType, accountNumber: '' })
      setMsg('উইথড্র রিকোয়েস্ট জমা হয়েছে। অ্যাডমিন ম্যানুয়ালি পেমেন্ট পাঠাবেন।')
    } catch (err) {
      setMsg('উইথড্র জমা দেওয়া যায়নি: ' + (err?.message || 'unknown error'))
    } finally {
      setBusy(false)
    }
  }

  const pendingDeposits = deposits.filter(d => (d.status || '') === 'pending').length
  const pendingWithdrawals = withdrawals.filter(w => (w.status || '') === 'pending').length

  return (
    <div className="app">
      <header className="header">
        <div className="brand">
          <img className="logo-img" src="/logo.svg" alt="FF Fire Tour logo" />
          <div style={{ flex: 1 }}>
            <h1>FF Fire Tour</h1>
            <p>Free Fire টুর্নামেন্ট প্ল্যাটফর্ম</p>
          </div>
          <button className="wallet-chip" onClick={() => setTab('wallet')}>
            {formatMoney(balance)}
          </button>
        </div>
      </header>

      <main className="content">
        {msg && tab !== 'profile' && (
          <div className={/সফল|জমা হয়েছে|কেটে|নেওয়া হয়েছে|সেভ হয়েছে/.test(msg) ? 'success card' : 'error card'} style={{ marginBottom: 12 }}>{msg}</div>
        )}

        {tab === 'home' && (
          <>
            <div className="hero">
              <h2>Free Fire ম্যাচে জয়েন করুন</h2>
              <div className="muted">ক্যাম্পেইন তৈরি হয় আগে, রুম আইডি ও পাসওয়ার্ড আসে ম্যাচের আগে। প্রতি কিলে প্রাইজ, ওয়ালেটে ডিপোজিট—সব এক অ্যাপে।</div>
              <span className="pill">Firebase Connected • Mobile Ready</span>
            </div>
            <h3 className="section-title">সব টুর্নামেন্ট</h3>
            {loading && <div className="empty">লোড হচ্ছে...</div>}
            {!loading && tournaments.length === 0 && <div className="card empty">এখনো কোনো টুর্নামেন্ট নেই।</div>}
            {tournaments.map(t => {
              const reg = regByTournament[t.id]
              const st = normStatus(t.status)
              const closed = st === 'closed' || st === 'completed' || st === 'cancelled'
                || parseTime(t.startAt) > 0 && Date.now() > parseTime(t.startAt)
              const fee = Number(t.entryFee || 0)
              const perKill = Number(t.perKillPrize || 0)
              return (
                <div className="card" key={t.id}>
                  <div className="row">
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 16 }}>{t.title || 'Untitled Tournament'}</div>
                      <div className="muted">{t.game || 'Free Fire'} • {t.map || 'Bermuda'} • {t.mode || 'Squad'}</div>
                    </div>
                    <Badge status={t.status} />
                  </div>

                  <Countdown startAt={t.startAt} status={t.status} />
                  {t.startAt && <div className="small">শুরুর সময়: {formatDateTime(t.startAt)}</div>}

                  <div className="meta">
                    <div>এন্ট্রি ফি<strong>{fee > 0 ? formatMoney(fee) : 'Free'}</strong></div>
                    <div>প্রতি কিল প্রাইজ<strong>{perKill > 0 ? formatMoney(perKill) : 'TBA'}</strong></div>
                    <div>প্রাইজ পুল<strong>{formatMoney(t.prizePool)}</strong></div>
                    <div>স্লট<strong>{t.slots || '—'}</strong></div>
                  </div>

                  {t.rules && <div className="small" style={{ marginTop: 10 }}>নিয়ম: {t.rules}</div>}

                  {st === 'cancelled' && (
                    <div className="notice-cancel" style={{ marginTop: 10 }}>
                      ম্যাচ বাতিল হয়েছে। {reg?.refunded && Number(reg.refundAmount || 0) > 0
                        ? <>এন্ট্রি ফি <b>{formatMoney(reg.refundAmount)}</b> ওয়ালেটে ফেরত দেওয়া হয়েছে।</>
                        : 'এন্ট্রি ফি ফেরত দেওয়া হচ্ছে।'}
                    </div>
                  )}

                  {reg && (
                    <div style={{ marginTop: 10 }} className="row">
                      <div><StatusPill status={reg.status} /></div>
                      <div className="small">{regStatusLabel(reg.status)}</div>
                    </div>
                  )}

                  <button
                    className="btn"
                    disabled={closed || busy}
                    onClick={() => (reg ? setTab('my') : openJoin(t))}
                  >
                    {reg ? 'আমার ম্যাচ দেখুন' : closed ? 'জয়েন বন্ধ' : (fee > 0 ? `জয়েন করুন (${formatMoney(fee)})` : 'ফ্রি জয়েন করুন')}
                  </button>
                </div>
              )
            })}
          </>
        )}

        {tab === 'wallet' && (
          <>
            <div className="hero">
              <div className="muted">ওয়ালেট ব্যালেন্স</div>
              <h2 style={{ margin: '2px 0 0' }}>{formatMoney(balance)}</h2>
              <div className="small" style={{ marginTop: 6 }}>
                ডিপোজিট অ্যাডমিন অ্যাপ্রুভ করলে ব্যালেন্স যোগ হয়; টুর্নামেন্টে জয়েন করলে এন্ট্রি ফি এখান থেকে কাটা যায়।
              </div>
            </div>

            <div className="card">
              <div style={{ fontWeight: 700, marginBottom: 8 }}>টাকা ডিপোজিট করুন (bKash / Nagad / Rocket)</div>
              <div className="meta" style={{ marginTop: 0 }}>
                <div>bKash<strong>{settings.bkashNumber || 'শীঘ্রই'}</strong></div>
                <div>Nagad<strong>{settings.nagadNumber || 'শীঘ্রই'}</strong></div>
                <div>Rocket<strong>{settings.rocketNumber || 'শীঘ্রই'}</strong></div>
                <div>মেথড<strong>Send Money</strong></div>
              </div>
              <form onSubmit={submitDeposit} style={{ marginTop: 12 }}>
                <div className="field"><label>পরিমাণ (৳)</label><input className="input" type="number" min="1" value={depositForm.amount} onChange={e => setDepositForm(f => ({ ...f, amount: e.target.value }))} placeholder="যেমন 100" /></div>
                <div className="field">
                  <label>পেমেন্ট মেথড</label>
                  <select className="select" value={depositForm.method} onChange={e => setDepositForm(f => ({ ...f, method: e.target.value }))}>
                    {METHODS.map(m => <option key={m}>{m}</option>)}
                  </select>
                </div>
                <div className="field"><label>যে নম্বর থেকে পাঠিয়েছেন</label><input className="input" value={depositForm.senderNumber} onChange={e => setDepositForm(f => ({ ...f, senderNumber: e.target.value }))} placeholder="01XXXXXXXXX" /></div>
                <div className="field"><label>Transaction ID (TrxID)</label><input className="input" value={depositForm.trxId} onChange={e => setDepositForm(f => ({ ...f, trxId: e.target.value }))} placeholder="TrxID" /></div>
                <button className="btn" type="submit" disabled={busy}>{busy ? 'জমা হচ্ছে...' : 'ডিপোজিট রিকোয়েস্ট পাঠান'}</button>
              </form>
            </div>

            <div className="card">
              <div style={{ fontWeight: 700, marginBottom: 8 }}>টাকা উইথড্র করুন</div>
              <form onSubmit={submitWithdraw}>
                <div className="field"><label>পরিমাণ (৳)</label><input className="input" type="number" min="1" value={withdrawForm.amount} onChange={e => setWithdrawForm(f => ({ ...f, amount: e.target.value }))} placeholder="যেমন 200" /></div>
                <div className="field">
                  <label>পেমেন্ট মেথড</label>
                  <select className="select" value={withdrawForm.method} onChange={e => setWithdrawForm(f => ({ ...f, method: e.target.value }))}>
                    {METHODS.map(m => <option key={m}>{m}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>অ্যাকাউন্টের ধরন</label>
                  <select className="select" value={withdrawForm.accountType} onChange={e => setWithdrawForm(f => ({ ...f, accountType: e.target.value }))}>
                    {ACCOUNT_TYPES.map(m => <option key={m}>{m}</option>)}
                  </select>
                </div>
                <div className="field"><label>অ্যাকাউন্ট নম্বর</label><input className="input" value={withdrawForm.accountNumber} onChange={e => setWithdrawForm(f => ({ ...f, accountNumber: e.target.value }))} placeholder="01XXXXXXXXX" /></div>
                <button className="btn secondary" type="submit" disabled={busy}>{busy ? 'পাঠানো হচ্ছে...' : 'উইথড্র রিকোয়েস্ট পাঠান'}</button>
              </form>
              <div className="small" style={{ marginTop: 8 }}>অ্যাডমিন ম্যানুয়ালি পেমেন্ট পাঠিয়ে অ্যাপ্রুভ করবেন।</div>
            </div>

            <h3 className="section-title">ডিপোজিট হিস্ট্রি {pendingDeposits > 0 && <span className="badge live">{pendingDeposits} pending</span>}</h3>
            {deposits.length === 0 && <div className="card empty">কোনো ডিপোজিট নেই।</div>}
            {deposits.map(d => (
              <div className="card" key={d.id}>
                <div className="row">
                  <div style={{ fontWeight: 700 }}>{formatMoney(d.amount)} • {d.method}</div>
                  <StatusPill status={d.status} />
                </div>
                <div className="small" style={{ marginTop: 4 }}>Sender: {d.senderNumber} • TrxID: {d.trxId}</div>
                {d.adminNote && <div className="small">নোট: {d.adminNote}</div>}
              </div>
            ))}

            <h3 className="section-title">উইথড্র হিস্ট্রি {pendingWithdrawals > 0 && <span className="badge live">{pendingWithdrawals} pending</span>}</h3>
            {withdrawals.length === 0 && <div className="card empty">কোনো উইথড্র রিকোয়েস্ট নেই।</div>}
            {withdrawals.map(w => (
              <div className="card" key={w.id}>
                <div className="row">
                  <div style={{ fontWeight: 700 }}>{formatMoney(w.amount)} • {w.method} ({w.accountType})</div>
                  <StatusPill status={w.status} />
                </div>
                <div className="small" style={{ marginTop: 4 }}>অ্যাকাউন্ট: {w.accountNumber}</div>
                {w.adminNote && <div className="small">নোট: {w.adminNote}</div>}
              </div>
            ))}
          </>
        )}

        {tab === 'my' && (
          <>
            <h3 className="section-title">আমার ম্যাচ</h3>
            {regs.length === 0 && <div className="card empty">আপনি এখনো কোনো টুর্নামেন্টে জয়েন করেননি।</div>}
            {regs.map(r => {
              const t = tById[r.tournamentId] || {}
              const st = normStatus(t.status)
              const cancelled = st === 'cancelled' || (r.status || '') === 'refunded'
              const roomReady = hasRoom(t)
              return (
                <div className="card" key={r.id}>
                  <div className="row">
                    <div style={{ fontWeight: 700 }}>{r.tournamentTitle || r.tournamentId}</div>
                    <StatusPill status={r.status} />
                  </div>
                  <div className="muted" style={{ marginTop: 6 }}>FF: {r.ffName} • UID: {r.ffUid}</div>
                  <div className="small" style={{ marginTop: 4 }}>{t.game || r.game || 'Free Fire'} • {t.map || r.map || 'Bermuda'} • {t.mode || 'Squad'}</div>
                  {Number(r.entryFee || 0) > 0 && <div className="small" style={{ marginTop: 4 }}>এন্ট্রি ফি: {formatMoney(r.entryFee)} ওয়ালেট থেকে কাটা হয়েছে</div>}

                  {!cancelled && <Countdown startAt={t.startAt} status={t.status} />}

                  <div className="roombox">
                    <div style={{ fontWeight: 700, fontSize: 13 }}>ম্যাচ ইনফো</div>
                    <div className="small">ম্যাচ আইডি: <b>{t.matchId || 'শীঘ্রই'}</b></div>
                    {cancelled ? (
                      <div className="small">ম্যাচ বাতিল হয়েছে—রুম আইডি প্রযোজ্য নয়।</div>
                    ) : roomReady ? (
                      <>
                        <div className="small">রুম আইডি: <b>{t.roomId}</b></div>
                        <div className="small">রুম পাসওয়ার্ড: <b>{t.roomPassword}</b></div>
                      </>
                    ) : (
                      <div className="small">রুম আইডি ও পাসওয়ার্ড ম্যাচ শুরুর আগে এখানে দেখা যাবে।</div>
                    )}
                    <div className="small">শুরুর সময়: {t.startAt ? formatDateTime(t.startAt) : (t.schedule || 'TBA')}</div>
                  </div>

                  {!cancelled && !roomReady && t.startAt && (
                    <div className="small" style={{ marginTop: 8 }}>
                      শুরুর সময়ের মধ্যে অ্যাডমিন রুম আইডি/পাসওয়ার্ড সেট না করলে ম্যাচ স্বয়ংক্রিয়ভাবে বাতিল হবে এবং আপনার এন্ট্রি ফি ফেরত যাবে।
                    </div>
                  )}

                  {r.refunded && Number(r.refundAmount || 0) > 0 && (
                    <div className="notice-refund" style={{ marginTop: 8 }}>
                      রিফান্ড: <b>{formatMoney(r.refundAmount)}</b> ওয়ালেটে ফেরত দেওয়া হয়েছে।
                    </div>
                  )}

                  {r.prizePaid && (
                    <div className="notice-prize" style={{ marginTop: 8 }}>
                      কিল: <b>{r.kills ?? 0}</b> • প্রাইজ: <b>{formatMoney(r.prizeAmount || 0)}</b> (ওয়ালেটে যোগ হয়েছে)
                    </div>
                  )}

                  {r.adminNote && <div className="small" style={{ marginTop: 6 }}>নোট: {r.adminNote}</div>}
                </div>
              )
            })}
          </>
        )}

        {tab === 'download' && (
          <>
            <h3 className="section-title">অ্যাপ ডাউনলোড</h3>
            <div className="card">
              <div className="muted" style={{ marginBottom: 10 }}>FF Fire Tour অ্যাপ ইনস্টল করে আরও দ্রুত জয়েন করুন।</div>
              <a className="btn" style={{ display: 'block', textAlign: 'center', textDecoration: 'none' }} href={settings.downloadAndroid || APK_URL} target="_blank" rel="noreferrer">Android APK ডাউনলোড (v1.1)</a>
              <a className="btn secondary" style={{ display: 'block', textAlign: 'center', textDecoration: 'none', marginTop: 8 }} href={settings.downloadIos || RELEASES_URL} target="_blank" rel="noreferrer">iOS অ্যাপ ডাউনলোড</a>
              <a className="btn secondary" style={{ display: 'block', textAlign: 'center', textDecoration: 'none', marginTop: 8 }} href={settings.downloadPc || RELEASES_URL} target="_blank" rel="noreferrer">PC Version ডাউনলোড</a>
              {!settings.downloadAndroid && (
                <div className="small" style={{ marginTop: 10 }}>অ্যাডমিন প্যানেল → সেটিংস থেকে আসল APK/iOS/PC লিংক বসিয়ে দিলে সবাই এখান থেকে নামাতে পারবে।</div>
              )}
            </div>
          </>
        )}

        {tab === 'profile' && (
          <>
            <h3 className="section-title">প্লেয়ার প্রোফাইল</h3>
            <div className="card">
              <form onSubmit={saveProfile}>
                <div className="field"><label>আপনার নাম</label><input className="input" value={profile.displayName} onChange={e => setProfile(p => ({ ...p, displayName: e.target.value }))} placeholder="আপনার নাম" /></div>
                <div className="field"><label>মোবাইল নম্বর</label><input className="input" value={profile.phone} onChange={e => setProfile(p => ({ ...p, phone: e.target.value }))} placeholder="01XXXXXXXXX" /></div>
                <div className="field"><label>Free Fire ইন-গেম নাম</label><input className="input" value={profile.ffName} onChange={e => setProfile(p => ({ ...p, ffName: e.target.value }))} placeholder="FF নাম" /></div>
                <div className="field"><label>Free Fire UID</label><input className="input" value={profile.ffUid} onChange={e => setProfile(p => ({ ...p, ffUid: e.target.value }))} placeholder="FF UID" /></div>
                <button className="btn" type="submit">প্রোফাইল সেভ করুন</button>
              </form>
              {profileMsg && <div className={/সফল|সেভ হয়েছে/.test(profileMsg) ? 'success' : 'error'}>{profileMsg}</div>}
              <div className="small" style={{ marginTop: 12 }}>User ID: {uid || '...'} • ব্যালেন্স: {formatMoney(balance)}</div>
            </div>
          </>
        )}
      </main>

      {selected && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 30, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }} onClick={() => !busy && setSelected(null)}>
          <div className="card" style={{ width: '100%', maxWidth: 480, margin: 0, borderBottomLeftRadius: 0, borderBottomRightRadius: 0, maxHeight: '88vh', overflow: 'auto' }} onClick={e => e.stopPropagation()}>
            <div className="row">
              <div style={{ fontWeight: 700, fontSize: 17 }}>{selected.title}</div>
              <button className="btn secondary" style={{ width: 'auto', marginTop: 0, padding: '8px 12px' }} onClick={() => setSelected(null)}>বন্ধ</button>
            </div>
            <div className="muted" style={{ marginTop: 4 }}>
              {selected.game || 'Free Fire'} • {selected.map || 'Bermuda'} • {selected.mode || 'Squad'}
            </div>
            <div className="muted">শুরু: {selected.startAt ? formatDateTime(selected.startAt) : (selected.schedule || 'TBA')}</div>
            <div className="meta">
              <div>আপনার ব্যালেন্স<strong>{formatMoney(balance)}</strong></div>
              <div>কাটা হবে<strong>{Number(selected.entryFee || 0) > 0 ? formatMoney(selected.entryFee) : 'ফ্রি'}</strong></div>
              <div>প্রতি কিল প্রাইজ<strong>{Number(selected.perKillPrize || 0) > 0 ? formatMoney(selected.perKillPrize) : 'TBA'}</strong></div>
              <div>লাগবে<strong>FF নাম ও UID</strong></div>
            </div>
            <div className="small" style={{ marginTop: 8 }}>
              রুম আইডি ও পাসওয়ার্ড অ্যাডমিন ম্যাচ শুরুর আগে সেট করবেন; সময়মতো সেট না হলে ম্যাচ বাতিল হয়ে এন্ট্রি ফি ফেরত যাবে।
            </div>
            <button className="btn" disabled={busy} onClick={confirmJoin}>{busy ? 'প্রসেস হচ্ছে...' : 'কনফার্ম জয়েন'}</button>
            {Number(selected.entryFee || 0) > balance && Number(selected.entryFee || 0) > 0 && (
              <button className="btn secondary" onClick={() => { setSelected(null); setTab('wallet') }}>ওয়ালেটে ডিপোজিট করুন</button>
            )}
          </div>
        </div>
      )}

      <nav className="nav">
        {TABS.map(t => (
          <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>{t.label}</button>
        ))}
      </nav>
    </div>
  )
}

function sortTime(v) {
  const t = v?.createdAt
  if (!t) return 0
  if (typeof t.toMillis === 'function') return t.toMillis()
  if (t.seconds) return t.seconds * 1000
  return 0
}
