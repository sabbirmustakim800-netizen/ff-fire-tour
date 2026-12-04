import { useEffect, useMemo, useRef, useState } from 'react'
import {
  addDoc, collection, doc, limit, onSnapshot, orderBy, query, runTransaction, serverTimestamp, setDoc, where,
} from 'firebase/firestore'
import { db } from '../firebase'
import { clearSession } from '../utils/auth'
import {
  copyText, formatDateTime, formatMoney, normStatus, parseTime, regStatusLabel,
} from '../utils/helpers'
import { BTN, HOME, LABEL, MSG, NAV, SOCIAL } from '../utils/copy'
import {
  acceptChallenge, autoCancelIfExpired, cancelChallenge, createChallenge, hasRoom,
} from '../utils/engine'
import { MODES } from '../utils/constants'
import { coinSound, errorSound, setSoundEnabled, soundEnabled, successSound } from '../utils/sfx'

const TABS = [
  { id: 'home', label: NAV.home },
  { id: 'challenge', label: NAV.challenge },
  { id: 'my', label: NAV.my },
  { id: 'wallet', label: NAV.wallet },
  { id: 'profile', label: NAV.profile },
]

const METHODS = ['bKash', 'Nagad', 'Rocket']
const ACCOUNT_TYPES = ['Personal', 'Agent', 'Merchant']

const APK_URL = '/downloads/ff-fire-tour.apk'
const RELEASES_URL = 'https://github.com/sabbirmustakim800-netizen/ff-fire-tour/releases'

const emptyProfile = { displayName: '', ffName: '', ffUid: '', phone: '' }

function Embers() {
  return (
    <div className="embers" aria-hidden="true">
      {Array.from({ length: 16 }).map((_, i) => (
        <i key={i} style={{
          left: `${(i * 6.5 + 3) % 100}%`,
          animationDuration: `${8 + (i % 6) * 2.1}s`,
          animationDelay: `${(i % 8) * 1.1}s`,
        }} />
      ))}
    </div>
  )
}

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
  const cls = s === 'approved' || s === 'completed' ? 'upcoming'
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

function ChallengeChat({ ch, uid, me }) {
  const [text, setText] = useState('')
  const [msgs, setMsgs] = useState([])
  const boxRef = useRef(null)

  useEffect(() => {
    const q = query(collection(db, 'challenges', ch.id, 'messages'), orderBy('createdAt', 'asc'), limit(80))
    return onSnapshot(q, s => setMsgs(s.docs.map(d => ({ id: d.id, ...d.data() }))), () => {})
  }, [ch.id])

  useEffect(() => {
    if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight
  }, [msgs.length])

  async function send(e) {
    e.preventDefault()
    const t = text.trim()
    if (!t) return
    setText('')
    try {
      await addDoc(collection(db, 'challenges', ch.id, 'messages'), {
        userId: uid, name: me || 'Player', text: t.slice(0, 300), createdAt: serverTimestamp(),
      })
    } catch { /* ignore */ }
  }

  return (
    <div className="chat">
      <div className="chat-head">ম্যাচ চ্যাট — দুজনের মধ্যে</div>
      <div className="chat-body" ref={boxRef}>
        {msgs.length === 0 && <div className="small">এখনো কোনো মেসেজ নেই। ম্যাচের কথা এখানে বলুন।</div>}
        {msgs.map(m => (
          <div key={m.id} className={`bubble ${m.userId === uid ? 'me' : ''}`}>
            <span className="who">{m.name}</span>{m.text}
          </div>
        ))}
      </div>
      <form className="chat-input" onSubmit={send}>
        <input className="input" value={text} onChange={e => setText(e.target.value)} placeholder="মেসেজ লিখুন..." maxLength={300} />
        <button className="btn" type="submit">পাঠান</button>
      </form>
    </div>
  )
}

export default function UserApp({ session }) {
  const [tab, setTab] = useState('home')
  const uid = session?.uid || ''
  const isGuest = Boolean(session?.guest)
  const [dbError, setDbError] = useState('')
  const openAuth = () => { clearSession(); window.location.reload() }
  const [profile, setProfile] = useState(emptyProfile)
  const [balance, setBalance] = useState(0)
  const [tournaments, setTournaments] = useState([])
  const [allRegs, setAllRegs] = useState([])
  const [regs, setRegs] = useState([])
  const [challenges, setChallenges] = useState([])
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
  const [challengeForm, setChallengeForm] = useState({ stake: '50', mode: 'Solo' })

  const [sound, setSound] = useState(() => soundEnabled())
  const [nano, setNano] = useState([])
  const prevBalance = useRef(null)

  const autoCancelRef = useRef(new Set())
  const tournamentsRef = useRef([])
  tournamentsRef.current = tournaments

  /* nano transaction effect — floats +৳ / -৳ whenever the wallet changes */
  useEffect(() => {
    if (prevBalance.current === null) { prevBalance.current = balance; return }
    const delta = balance - prevBalance.current
    prevBalance.current = balance
    if (!delta) return
    coinSound(delta > 0)
    const id = `${Date.now()}-${Math.random()}`
    setNano(list => [...list, { id, delta }])
    setTimeout(() => setNano(list => list.filter(n => n.id !== id)), 1700)
  }, [balance])

  function toggleSound() {
    const next = !sound
    setSound(next)
    setSoundEnabled(next)
  }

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
        displayName: d.displayName || session?.name || '',
        ffName: d.ffName || '',
        ffUid: d.ffUid || '',
        phone: d.phone || '',
      })
      setBalance(Number(d.balance || 0))
    }, () => {})
  }, [uid, session?.name])

  /* ---------- public tournaments ---------- */
  useEffect(() => {
    const q = query(collection(db, 'tournaments'), orderBy('createdAt', 'desc'))
    return onSnapshot(q, (snap) => {
      setTournaments(snap.docs.map(d => ({ id: d.id, ...d.data() })))
      setDbError('')
      setLoading(false)
    }, (err) => {
      const code = String(err?.code || '')
      if (code.includes('permission-denied')) setDbError('permission-denied')
      else setDbError('unavailable')
      setLoading(false)
    })
  }, [])

  /* ---------- every registration (live slot count + ladder) ---------- */
  useEffect(() => {
    return onSnapshot(collection(db, 'registrations'), (snap) => {
      setAllRegs(snap.docs.map(d => ({ id: d.id, ...d.data() })))
    }, () => {})
  }, [])

  /* ---------- challenges ---------- */
  useEffect(() => {
    const q = query(collection(db, 'challenges'), orderBy('createdAt', 'desc'), limit(60))
    return onSnapshot(q, s => setChallenges(s.docs.map(d => ({ id: d.id, ...d.data() }))), () => {})
  }, [])

  /* ---------- admin settings ---------- */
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

  /* joined players per arena — updates the moment anyone joins */
  const joinedByTournament = useMemo(() => {
    const m = {}
    allRegs.forEach(r => {
      if (!r.tournamentId) return
      if (r.status === 'refunded' || r.status === 'rejected' || r.status === 'cancelled') return
      m[r.tournamentId] = (m[r.tournamentId] || 0) + 1
    })
    return m
  }, [allRegs])

  /* Fire Ladder: levels + leaderboard from real match results */
  const ladder = useMemo(() => {
    const byUser = {}
    allRegs.forEach(r => {
      if (!r.userId) return
      const key = r.userId
      const e = byUser[key] || { uid: key, name: '', kills: 0, wins: 0, matches: 0, prize: 0 }
      e.name = r.ffName || r.displayName || e.name || 'Player'
      e.kills += Number(r.kills || 0)
      e.matches += 1
      if (r.isWinner) e.wins += 1
      e.prize += Number(r.prizeAmount || 0) + Number(r.winnerPrize || 0)
      byUser[key] = e
    })
    return Object.values(byUser)
      .map(e => ({ ...e, xp: e.kills * 10 + e.wins * 50 + e.matches * 5, level: Math.floor((e.kills * 10 + e.wins * 50 + e.matches * 5) / 100) + 1 }))
      .sort((a, b) => b.xp - a.xp)
  }, [allRegs])

  const myLadder = ladder.find(e => e.uid === uid) || { kills: 0, wins: 0, matches: 0, xp: 0, level: 1 }

  const myChallenges = useMemo(
    () => challenges.filter(c => c.creatorId === uid || c.opponentId === uid),
    [challenges, uid],
  )
  const openChallenges = useMemo(
    () => challenges.filter(c => c.status === 'open' && c.creatorId !== uid),
    [challenges, uid],
  )
  const activeChallenge = myChallenges.find(c => c.status === 'matched') || null

  /* ---------- actions ---------- */
  async function saveProfile(e) {
    e.preventDefault()
    if (isGuest) { setTab('profile'); setMsg('প্রোফাইল সেভ করতে আগে লগইন বা সাইন আপ করুন।'); return }
    if (!uid) return
    setProfileMsg('')
    try {
      await setDoc(doc(db, 'users', uid), { ...profile, updatedAt: serverTimestamp() }, { merge: true })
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
    if (isGuest) { setSelected(null); setTab('profile'); setMsg('জয়েন করতে আগে লগইন বা সাইন আপ করুন।'); return }
    if (!uid || !selected) return
    const fee = Number(selected.entryFee || 0)
    const joined = joinedByTournament[selected.id] || 0
    const slots = Number(selected.slots || 0)
    setBusy(true)
    setMsg('')
    try {
      if (slots > 0 && joined >= slots) throw new Error('SLOTS_FULL')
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
        winnerPaid: false,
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
      successSound()
      setMsg(fee > 0
        ? `ওয়ালেট থেকে ${formatMoney(fee)} কেটে নেওয়া হয়েছে। রুম আইডি ও পাসওয়ার্ড অ্যাডমিন শুরুর আগে সেট করবেন।`
        : 'আপনি সফলভাবে জয়েন করেছেন!')
    } catch (err) {
      errorSound()
      if (err?.message === 'INSUFFICIENT_BALANCE') setMsg('ব্যালেন্স যথেষ্ট নয়। ওয়ালেটে ডিপোজিট করুন।')
      else if (err?.message === 'SLOTS_FULL') setMsg('দুঃখিত—এই আরেনার সব স্লট ভরে গেছে।')
      else setMsg('জয়েন করা যায়নি: ' + (err?.message || 'unknown error'))
    } finally {
      setBusy(false)
    }
  }

  async function submitDeposit(e) {
    e.preventDefault()
    if (isGuest) { setTab('profile'); setMsg('ডিপোজিট করতে আগে লগইন বা সাইন আপ করুন।'); return }
    const amount = Number(depositForm.amount || 0)
    if (!uid) return
    if (!amount || amount < 1) { setMsg('সঠিক পরিমাণ লিখুন।'); return }
    if (!depositForm.senderNumber.trim() || !depositForm.trxId.trim()) {
      setMsg('যে নম্বর থেকে পাঠিয়েছেন এবং TrxID দিন।')
      return
    }
    setBusy(true)
    setMsg('')
    const trxId = depositForm.trxId.trim()
    /* one document per TrxID: the same payment slip can never be submitted twice */
    const trxKey = trxId.toUpperCase().replace(/[^A-Z0-9]/g, '')
    if (trxKey.length < 4) { setBusy(false); setMsg('TrxID সঠিকভাবে লিখুন।'); return }
    try {
      const depositRef = doc(collection(db, 'deposits'))
      const trxRef = doc(db, 'depositTrx', trxKey)
      await runTransaction(db, async (tx) => {
        const trxSnap = await tx.get(trxRef)
        if (trxSnap.exists()) throw new Error('DUPLICATE_TRX')
        tx.set(trxRef, { uid, trxId, amount, createdAt: serverTimestamp() })
        tx.set(depositRef, {
          userId: uid,
          userName: profile.displayName || profile.ffName || 'Player',
          ffUid: profile.ffUid || '',
          amount,
          method: depositForm.method,
          senderNumber: depositForm.senderNumber.trim(),
          trxId,
          status: 'pending',
          createdAt: serverTimestamp(),
        })
      })
      setDepositForm({ amount: '', method: depositForm.method, senderNumber: '', trxId: '' })
      successSound()
      setMsg('ডিপোজিট রিকোয়েস্ট জমা হয়েছে। অ্যাডমিন যাচাই করে ব্যালেন্স যোগ করবেন।')
    } catch (err) {
      errorSound()
      setMsg(err?.message === 'DUPLICATE_TRX'
        ? 'এই TrxID আগেই ব্যবহার হয়েছে—একই ট্রানজেকশন দুইবার জমা দেওয়া যাবে না।'
        : 'ডিপোজিট জমা দেওয়া যায়নি: ' + (err?.message || 'unknown error'))
    } finally {
      setBusy(false)
    }
  }

  async function submitWithdraw(e) {
    e.preventDefault()
    if (isGuest) { setTab('profile'); setMsg('উইথড্র করতে আগে লগইন বা সাইন আপ করুন।'); return }
    const amount = Number(withdrawForm.amount || 0)
    if (!uid) return
    if (!amount || amount < 1) { setMsg('সঠিক পরিমাণ লিখুন।'); return }
    if (amount > balance) { setMsg('ব্যালেন্সের চেয়ে বেশি উইথড্র করা যাবে না।'); return }
    if (!withdrawForm.accountNumber.trim()) { setMsg('অ্যাকাউন্ট নম্বর দিন।'); return }
    setBusy(true)
    setMsg('')
    try {
      /* the amount is held (deducted) immediately so nobody can ask for more
         than they actually have; it is refunded automatically if rejected */
      const userRef = doc(db, 'users', uid)
      const wRef = doc(collection(db, 'withdrawals'))
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(userRef)
        const bal = Number(snap.data()?.balance || 0)
        if (bal < amount) throw new Error('INSUFFICIENT_BALANCE')
        tx.update(userRef, { balance: bal - amount, updatedAt: serverTimestamp() })
        tx.set(wRef, {
          userId: uid,
          userName: profile.displayName || profile.ffName || 'Player',
          ffUid: profile.ffUid || '',
          amount,
          method: withdrawForm.method,
          accountType: withdrawForm.accountType,
          accountNumber: withdrawForm.accountNumber.trim(),
          status: 'pending',
          held: true,
          heldAmount: amount,
          createdAt: serverTimestamp(),
        })
      })
      setWithdrawForm({ amount: '', method: withdrawForm.method, accountType: withdrawForm.accountType, accountNumber: '' })
      successSound()
      setMsg(`${formatMoney(amount)} হোল্ডে রাখা হয়েছে। অ্যাডমিন পেমেন্ট পাঠিয়ে অ্যাপ্রুভ করলে রিকোয়েস্ট শেষ হবে।`)
    } catch (err) {
      errorSound()
      setMsg(err?.message === 'INSUFFICIENT_BALANCE'
        ? 'ব্যালেন্স যথেষ্ট নয়—যত টাকা আছে তার বেশি উইথড্র করা যাবে না।'
        : 'উইথড্র জমা দেওয়া যায়নি: ' + (err?.message || 'unknown error'))
    } finally {
      setBusy(false)
    }
  }

  async function makeChallenge(e) {
    e.preventDefault()
    if (isGuest) { setTab('profile'); setMsg('চ্যালেঞ্জ তৈরি করতে আগে লগইন বা সাইন আপ করুন।'); return }
    setBusy(true); setMsg('')
    try {
      const id = await createChallenge({
        user: { uid, name: profile.ffName || profile.displayName },
        stake: challengeForm.stake,
        mode: challengeForm.mode,
      })
      setMsg(`চ্যালেঞ্জ তৈরি হয়েছে (ID ${id.slice(0, 6)})। স্টেক ওয়ালেট থেকে হোল্ডে আছে।`)
      setTab('challenge')
    } catch (err) {
      setMsg(err?.message === 'INSUFFICIENT_BALANCE' ? 'ব্যালেন্স যথেষ্ট নয়।' : 'চ্যালেঞ্জ তৈরি হয়নি: ' + (err?.message || 'unknown'))
    } finally { setBusy(false) }
  }

  async function joinChallenge(ch) {
    if (isGuest) { setTab('profile'); setMsg('চ্যালেঞ্জ নিতে আগে লগইন বা সাইন আপ করুন।'); return }
    setBusy(true); setMsg('')
    try {
      await acceptChallenge(ch, { uid, name: profile.ffName || profile.displayName })
      setMsg(`${ch.creatorName}-এর চ্যালেঞ্জ অ্যাকসেপ্ট হয়েছে। ম্যাচ চ্যাটে কথা বলুন।`)
      setTab('challenge')
    } catch (err) {
      const map = {
        NOT_OPEN: 'এই চ্যালেঞ্জ আর খালি নেই।',
        OWN_CHALLENGE: 'নিজের চ্যালেঞ্জ অ্যাকসেপ্ট করা যায় না।',
        INSUFFICIENT_BALANCE: 'ব্যালেন্স যথেষ্ট নয়।',
      }
      setMsg(map[err?.message] || 'অ্যাকসেপ্ট হয়নি: ' + (err?.message || 'unknown'))
    } finally { setBusy(false) }
  }

  async function randomChallenge() {
    if (openChallenges.length === 0) { setMsg('এখন কোনো র‍্যান্ডম চ্যালেঞ্জ খোলা নেই—নিজে একটা তৈরি করুন।'); return }
    const pick = openChallenges[Math.floor(Math.random() * openChallenges.length)]
    await joinChallenge(pick)
  }

  async function dropChallenge(ch) {
    if (!confirm('চ্যালেঞ্জ বাতিল করবেন? স্টেক ফেরত যাবে।')) return
    setBusy(true); setMsg('')
    try {
      await cancelChallenge(ch, 'ইউজার বাতিল করেছেন')
      setMsg('চ্যালেঞ্জ বাতিল হয়েছে, স্টেক ফেরত দেওয়া হয়েছে।')
    } catch (err) {
      setMsg('বাতিল হয়নি: ' + (err?.message || 'unknown'))
    } finally { setBusy(false) }
  }

  const [copied, setCopied] = useState('')
  async function copyField(key, value) {
    if (!value) return
    const ok = await copyText(value)
    if (!ok) return
    setCopied(key)
    successSound()
    setTimeout(() => setCopied(c => (c === key ? '' : c)), 1600)
  }

  const pendingDeposits = deposits.filter(d => (d.status || '') === 'pending').length
  const pendingWithdrawals = withdrawals.filter(w => (w.status || '') === 'pending').length

  return (
    <div className="app">
      <Embers />

      <header className="header">
        <div className="brand">
          <img className="logo-img" src="/logo.png" alt="FF Fire Tour logo" />
          <div style={{ flex: 1 }}>
            <h1>FF Fire Tour</h1>
            <p>Free Fire টুর্নামেন্ট প্ল্যাটফর্ম</p>
          </div>
          <button
            className="sound-chip"
            onClick={toggleSound}
            title={sound ? 'সাউন্ড বন্ধ করুন' : 'সাউন্ড চালু করুন'}
            aria-label="sound"
          >{sound ? '🔊' : '🔇'}</button>
          <button className="wallet-chip" onClick={() => setTab('wallet')}>
            {isGuest ? 'Guest' : formatMoney(balance)}
          </button>
        </div>
      </header>

      <main className="content">
        {isGuest && (
          <div className="guest-bar">
            <span>👤 {MSG.guestBar}</span>
            <button type="button" onClick={openAuth}>{BTN.login}</button>
          </div>
        )}

        {dbError && (
          <div className="db-lock">
            <b>{MSG.dbDown}</b>
            {dbError === 'permission-denied' && <div className="small" style={{ marginTop: 4 }}>{MSG.dbRules}</div>}
          </div>
        )}

        {msg && tab !== 'profile' && (
          <div className={/সফল|জমা হয়েছে|কেটে|নেওয়া হয়েছে|সেভ হয়েছে|তৈরি হয়েছে|অ্যাকসেপ্ট|ফেরত/.test(msg) ? 'success card' : 'error card'} style={{ marginBottom: 12 }}>{msg}</div>
        )}

        {tab === 'home' && (
          <>
            <a
              className="install-banner"
              href={settings.downloadAndroid || APK_URL}
              download="ff-fire-tour.apk"
              target="_blank"
              rel="noreferrer"
            >
              <img src="/logo.png" alt="FF Fire Tour app" />
              <div className="install-text">
                <b>Install Our App</b>
                <span>Android APK — সরাসরি ডাউনলোড করুন</span>
              </div>
              <span className="install-cta">Download APK</span>
            </a>

            <div className="hero">
              <div className="row">
                <div>
                  <h2>{HOME.title}</h2>
                  <div className="muted">{HOME.sub}</div>
                </div>
                <span className="xp">LV {myLadder.level}</span>
              </div>
              <div className="meta" style={{ marginTop: 12 }}>
                <div>ম্যাচ খেলা<strong>{myLadder.matches}</strong></div>
                <div>মোট কিল<strong>{myLadder.kills}</strong></div>
                <div>জয়<strong>{myLadder.wins}</strong></div>
                <div>XP<strong>{myLadder.xp}</strong></div>
              </div>
              <span className="pill">Fire Ladder • Google / Email লগইন</span>
            </div>

            {ladder.length > 1 && (
              <div className="card">
                <div className="row">
                  <div style={{ fontWeight: 800 }}>🔥 {HOME.ladder} · {HOME.ladderTop}</div>
                  <span className="badge gold">সিজন ১</span>
                </div>
                <div style={{ marginTop: 6 }}>
                  {ladder.slice(0, 5).map((p, i) => (
                    <div key={p.uid} className={`ladder-row ${i === 0 ? 'top1' : i === 1 ? 'top2' : i === 2 ? 'top3' : ''}`}>
                      <span className="ladder-rank">{i + 1}</span>
                      <span className="ladder-name">{(p.name || 'Player').slice(0, 18)}</span>
                      <span className="ladder-stat">{p.kills} K · {p.wins} W</span>
                      <span className="xp">LV {p.level}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <h3 className="section-title">{HOME.allArenas}</h3>
            {loading && <div className="empty">{HOME.loading}</div>}
            {!loading && tournaments.length === 0 && <div className="card empty">{HOME.emptyArenas}</div>}
            {tournaments.map(t => {
              const reg = regByTournament[t.id]
              const st = normStatus(t.status)
              const closed = st === 'closed' || st === 'completed' || st === 'cancelled'
                || parseTime(t.startAt) > 0 && Date.now() > parseTime(t.startAt)
              const fee = Number(t.entryFee || 0)
              const perKill = Number(t.perKillPrize || 0)
              const slots = Number(t.slots || 0)
              const joined = joinedByTournament[t.id] || 0
              const left = slots > 0 ? Math.max(0, slots - joined) : null
              const pct = slots > 0 ? Math.min(100, Math.round((joined / slots) * 100)) : 0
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
                  {t.startAt && <div className="small">{LABEL.starts}: {formatDateTime(t.startAt)}</div>}

                  <div className="meta">
                    <div>{LABEL.entry}<strong>{fee > 0 ? formatMoney(fee) : LABEL.free}</strong></div>
                    <div>{LABEL.kill}<strong>{perKill > 0 ? formatMoney(perKill) : LABEL.tba}</strong></div>
                    <div>{LABEL.booyah}<strong>{Number(t.winPrize || 0) > 0 ? formatMoney(t.winPrize) : LABEL.tba}</strong></div>
                    <div>{LABEL.pool}<strong>{formatMoney(t.prizePool)}</strong></div>
                  </div>

                  {slots > 0 && (
                    <div>
                      <div className="slotbar"><span style={{ width: `${pct}%` }} /></div>
                      <div className="slotinfo">
                        <span>{joined}/{slots} {LABEL.joined}</span>
                        <span>{left === 0 ? LABEL.full : <>{left} {LABEL.seatLeft}</>}</span>
                      </div>
                    </div>
                  )}

                  {t.rules && <div className="small" style={{ marginTop: 10 }}>রুলস: {t.rules}</div>}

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
                    disabled={closed || busy || (left === 0 && !reg)}
                    onClick={() => (reg ? setTab('my') : openJoin(t))}
                  >
                    {reg ? <>{LABEL.joinedTag} · {BTN.myMatch}</> : closed ? BTN.joinClosed : left === 0 ? BTN.slotsFull : (fee > 0 ? `${BTN.join} · ${formatMoney(fee)}` : BTN.freeJoin)}
                  </button>
                </div>
              )
            })}
          </>
        )}

        {tab === 'challenge' && (
          <>
            <div className="hero">
              <h2>র‍্যান্ডম চ্যালেঞ্জ</h2>
              <div className="muted">
                অন্য প্লেয়ারকে চ্যালেঞ্জ করুন—স্টেক আমাদের কাছে হোল্ডে থাকবে, ম্যাচ শেষে অ্যাডমিন রেজাল্ট দিলে পুরো পট বিজয়ী পাবে। দুজনের চ্যাটও এখানেই।
              </div>
              <button className="btn blue" style={{ marginTop: 12 }} disabled={busy} onClick={randomChallenge}>
                🎲 র‍্যান্ডম চ্যালেঞ্জ নিন
              </button>
            </div>

            <div className="card">
              <div style={{ fontWeight: 800, marginBottom: 6 }}>নিজে চ্যালেঞ্জ খুলুন</div>
              <form onSubmit={makeChallenge}>
                <div className="field">
                  <label>স্টেক (৳) — কমপক্ষে ১০৳</label>
                  <input className="input" type="number" min="10" value={challengeForm.stake} onChange={e => setChallengeForm(f => ({ ...f, stake: e.target.value }))} />
                </div>
                <div className="field">
                  <label>মোড</label>
                  <select className="select" value={challengeForm.mode} onChange={e => setChallengeForm(f => ({ ...f, mode: e.target.value }))}>
                    {MODES.map(m => <option key={m}>{m}</option>)}
                  </select>
                </div>
                <button className="btn" type="submit" disabled={busy}>চ্যালেঞ্জ তৈরি করুন</button>
              </form>
              <div className="small" style={{ marginTop: 8 }}>স্টেক এখনই ওয়ালেট থেকে হোল্ড হবে, কেউ না নিলে বাতিল করে ফেরত নিতে পারবেন।</div>
            </div>

            {activeChallenge && (
              <div className="card">
                <div className="row">
                  <div style={{ fontWeight: 800 }}>লাইভ চ্যালেঞ্জ</div>
                  <span className="badge live">{formatMoney(activeChallenge.stake)} স্টেক</span>
                </div>
                <div className="small" style={{ marginTop: 6 }}>
                  {activeChallenge.creatorName} vs {activeChallenge.opponentName} • {activeChallenge.mode}
                </div>
                <div className="small">পট: <b>{formatMoney(activeChallenge.escrow || Number(activeChallenge.stake || 0) * 2)}</b> — অ্যাডমিন রেজাল্ট দিলে বিজয়ী পাবে।</div>
                <ChallengeChat ch={activeChallenge} uid={uid} me={profile.ffName || profile.displayName} />
              </div>
            )}

            <h3 className="section-title">খোলা চ্যালেঞ্জ ({openChallenges.length})</h3>
            {openChallenges.length === 0 && <div className="card empty">এখন কোনো খোলা চ্যালেঞ্জ নেই।</div>}
            {openChallenges.map(c => (
              <div className="card" key={c.id}>
                <div className="row">
                  <div style={{ fontWeight: 700 }}>{c.creatorName}</div>
                  <span className="badge gold">{formatMoney(c.stake)}</span>
                </div>
                <div className="small" style={{ marginTop: 4 }}>{c.mode} • JO তারিখ: {formatDateTime(c.createdAt)}</div>
                <button className="btn" disabled={busy} onClick={() => joinChallenge(c)}>অ্যাকসেপ্ট করুন ({formatMoney(c.stake)})</button>
              </div>
            ))}

            <h3 className="section-title">আমার চ্যালেঞ্জ</h3>
            {myChallenges.length === 0 && <div className="card empty">আপনার কোনো চ্যালেঞ্জ নেই।</div>}
            {myChallenges.map(c => (
              <div className="card" key={c.id}>
                <div className="row">
                  <div style={{ fontWeight: 700 }}>{c.mode} • {formatMoney(c.stake)}</div>
                  <span className={`badge ${c.status === 'finished' ? 'upcoming' : c.status === 'cancelled' ? 'closed' : 'live'}`}>{c.status}</span>
                </div>
                <div className="small" style={{ marginTop: 4 }}>
                  {c.creatorName}{c.opponentName ? ` vs ${c.opponentName}` : ' • প্রতিপক্ষের অপেক্ষায়'}
                </div>
                {c.status === 'finished' && (
                  <div className="notice-prize" style={{ marginTop: 8 }}>
                    বিজয়ী: <b>{c.winnerId === uid ? 'আপনি 🏆' : (c.winnerId === c.creatorId ? c.creatorName : c.opponentName)}</b> • প্রাইজ: <b>{formatMoney(c.prize || 0)}</b>
                  </div>
                )}
                {c.status === 'cancelled' && <div className="notice-refund" style={{ marginTop: 8 }}>বাতিল — স্টেক ফেরত দেওয়া হয়েছে।</div>}
                {(c.status === 'open' || c.status === 'matched') && (
                  <button className="btn secondary" disabled={busy} onClick={() => dropChallenge(c)}>চ্যালেঞ্জ বাতিল করুন</button>
                )}
              </div>
            ))}
          </>
        )}

        {tab === 'wallet' && (
          <>
            <div className="hero">
              <div className="muted">ওয়ালেট ব্যালেন্স</div>
              <h2 style={{ margin: '2px 0 0' }}>{isGuest ? 'গেস্ট মোড' : formatMoney(balance)}</h2>
              <div className="small" style={{ marginTop: 6 }}>
                ডিপোজিট অ্যাডমিন অ্যাপ্রুভ করলে ব্যালেন্স যোগ হয়; টুর্নামেন্টে জয়েন করলে এন্ট্রি ফি এখান থেকে কাটা যায়।
              </div>
            </div>

            {isGuest && (
              <div className="card">
                <div style={{ fontWeight: 800 }}>ওয়ালেটের জন্য অ্যাকাউন্ট দরকার</div>
                <div className="small" style={{ marginTop: 6 }}>গেস্ট মোডে ব্যালেন্স, ডিপোজিট ও উইথড্র দেখা যায় না। লগইন বা সাইন আপ করলে নিজের ওয়ালেট তৈরি হবে।</div>
                <button className="btn" type="button" onClick={openAuth}>লগইন / সাইন আপ করুন</button>
              </div>
            )}

            <div style={{ display: isGuest ? 'none' : 'block' }}>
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
              <div className="small" style={{ marginTop: 8 }}>
                রিকোয়েস্ট দেওয়ার সাথে সাথে টাকা হোল্ড হবে (ব্যালেন্স থেকে কাটা থাকবে)। অ্যাডমিন রিজেক্ট করলে অটো ফেরত যাবে।
              </div>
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
            </div>
          </>
        )}

        {tab === 'my' && (
          <>
            <h3 className="section-title">আমার ম্যাচ</h3>
            {regs.length === 0 && <div className="card empty">{isGuest ? 'গেস্ট মোডে কোনো ম্যাচ নেই। জয়েন করতে অ্যাকাউন্ট খুলুন।' : 'আপনি এখনো কোনো টুর্নামেন্টে জয়েন করেননি।'}</div>}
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
                    <div className="small">Match ID: <b>{t.matchId || LABEL.tba}</b></div>
                    {cancelled ? (
                      <div className="small">ম্যাচ বাতিল, রুম আইডি নেই।</div>
                    ) : roomReady ? (
                      <>
                        <div className="small room-line">
                          Room ID: <b>{t.roomId}</b>
                          <button type="button" className="copy-mini" onClick={() => copyField('rid', t.roomId)}>
                            {copied === 'rid' ? BTN.copied : BTN.copy}
                          </button>
                        </div>
                        <div className="small room-line">
                          Pass: <b>{t.roomPassword}</b>
                          <button type="button" className="copy-mini" onClick={() => copyField('pass', t.roomPassword)}>
                            {copied === 'pass' ? BTN.copied : BTN.copy}
                          </button>
                        </div>
                        <div className="room-actions">
                          <button type="button" className="btn sm" onClick={() => copyField('both', `Room ID: ${t.roomId} | Pass: ${t.roomPassword}`)}>
                            {copied === 'both' ? BTN.copied : BTN.copyRoom}
                          </button>
                          <button type="button" className="btn sm" onClick={() => window.open('freefire://', '_blank')}>Free Fire</button>
                        </div>
                      </>
                    ) : (
                      <div className="small">{MSG.roomSoon}</div>
                    )}
                    <div className="small">{LABEL.starts}: {t.startAt ? formatDateTime(t.startAt) : (t.schedule || LABEL.tba)}</div>
                  </div>

                  {!cancelled && !roomReady && t.startAt && (
                    <div className="small" style={{ marginTop: 8 }}>
                      রুম আইডি টাইমমতো না দিলে ম্যাচ ক্যানসেল, এন্ট্রি ফি ফেরত যাবে।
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

                  {r.isWinner && (
                    <div className="notice-prize" style={{ marginTop: 8 }}>
                      🏆 {r.winPlace || 'Winner'} — <b>{formatMoney(r.winnerPrize || 0)}</b> ওয়ালেটে যোগ হয়েছে
                    </div>
                  )}

                  {r.adminNote && <div className="small" style={{ marginTop: 6 }}>নোট: {r.adminNote}</div>}
                </div>
              )
            })}
          </>
        )}

        {tab === 'profile' && (
          <>
            <h3 className="section-title">প্রোফাইল</h3>
            <div className="card">
              <div className="row" style={{ marginBottom: 10 }}>
                <div>
                  <div style={{ fontWeight: 800 }}>{profile.displayName || session?.name || 'Player'}</div>
                  <div className="small">{session?.email || session?.username || uid}</div>
                </div>
                <span className="xp">LV {myLadder.level}</span>
              </div>
              {isGuest && (
                <div className="notice-refund" style={{ marginBottom: 10 }}>
                  গেস্ট মোডে প্রোফাইল সেভ হয় না। লগইন করলেই FF নাম, UID ও ওয়ালেট পাবেন।
                </div>
              )}
              <form onSubmit={saveProfile} style={{ display: isGuest ? 'none' : 'block' }}>
                <div className="field"><label>নাম</label><input className="input" value={profile.displayName} onChange={e => setProfile(p => ({ ...p, displayName: e.target.value }))} placeholder="আপনার নাম" /></div>
                <div className="field"><label>মোবাইল</label><input className="input" value={profile.phone} onChange={e => setProfile(p => ({ ...p, phone: e.target.value }))} placeholder="01XXXXXXXXX" /></div>
                <div className="field"><label>FF নাম</label><input className="input" value={profile.ffName} onChange={e => setProfile(p => ({ ...p, ffName: e.target.value }))} placeholder="In-game name" /></div>
                <div className="field"><label>FF UID</label><input className="input" value={profile.ffUid} onChange={e => setProfile(p => ({ ...p, ffUid: e.target.value }))} placeholder="Free Fire UID" /></div>
                <button className="btn" type="submit">{BTN.save}</button>
              </form>
              {profileMsg && <div className={/সফল|সেভ হয়েছে/.test(profileMsg) ? 'success' : 'error'}>{profileMsg}</div>}
              <div className="small" style={{ marginTop: 12 }}>ব্যালেন্স: {formatMoney(balance)} • ম্যাচ: {myLadder.matches} • কিল: {myLadder.kills}</div>
              <a className="btn secondary" style={{ display: 'block', textAlign: 'center', textDecoration: 'none' }} href={settings.downloadAndroid || APK_URL} target="_blank" rel="noreferrer">Android APK ডাউনলোড</a>
              <a className="btn secondary" style={{ display: 'block', textAlign: 'center', textDecoration: 'none', marginTop: 8 }} href={settings.downloadIos || RELEASES_URL} target="_blank" rel="noreferrer">iOS / PC ভার্সন</a>
              <button className="btn secondary" type="button" onClick={openAuth}>{isGuest ? BTN.login : 'Log out'}</button>
            </div>

            {(SOCIAL.facebook || SOCIAL.telegram || SOCIAL.youtube) && (
              <div className="community">
                {SOCIAL.facebook && <a href={SOCIAL.facebook} target="_blank" rel="noreferrer">Facebook</a>}
                {SOCIAL.telegram && <a href={SOCIAL.telegram} target="_blank" rel="noreferrer">Telegram</a>}
                {SOCIAL.youtube && <a href={SOCIAL.youtube} target="_blank" rel="noreferrer">YouTube</a>}
              </div>
            )}
            <div className="community-note">FF Fire Tour · Made in BD</div>
          </>
        )}
      </main>

      {selected && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(12,58,34,0.35)', zIndex: 30, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }} onClick={() => !busy && setSelected(null)}>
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
              <div>বাকি স্লট<strong>{Number(selected.slots || 0) > 0 ? Math.max(0, Number(selected.slots) - (joinedByTournament[selected.id] || 0)) : '—'}</strong></div>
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

      <div className="nano-layer" aria-hidden="true">
        {nano.map(n => (
          <div key={n.id} className={`nano-float ${n.delta > 0 ? 'up' : 'down'}`}>
            <span className="nano-amount">{n.delta > 0 ? '+' : '−'}{formatMoney(Math.abs(n.delta))}</span>
            <span className="nano-spark" />
          </div>
        ))}
      </div>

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
