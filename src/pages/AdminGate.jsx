import { useCallback, useEffect, useState } from 'react'
import {
  GoogleAuthProvider, onAuthStateChanged, signInWithEmailAndPassword, signInWithPopup, signOut,
} from 'firebase/auth'
import { auth } from '../firebase'
import { claimOrVerifyAdmin, isOfflineError, maskEmail } from '../utils/adminAccess'

/* Shared with AdminPanel — the panel reads this key as its "unlocked" flag. */
const ACCESS_KEY = 'fffiretour_admin_access'
const ADMIN_CODE = 'Team1'

export default function AdminGate({ children }) {
  const [code, setCode] = useState('')
  const [codeOk, setCodeOk] = useState(false)
  const [user, setUser] = useState(null)
  const [granted, setGranted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [warn, setWarn] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  const verify = useCallback(async (fbUser) => {
    setBusy(true)
    setErr('')
    try {
      const res = await claimOrVerifyAdmin(fbUser)
      if (res.ok) {
        sessionStorage.setItem(ACCESS_KEY, 'ok')
        setWarn(res.firstClaim
          ? `এই ইমেইল (${fbUser.email}) অ্যাডমিন মালিক হিসেবে সেভ হয়েছে। এখন সেটিংস থেকে দ্বিতীয় অ্যাডমিন ইমেইল যোগ করতে পারবেন।`
          : '')
        setGranted(true)
      } else {
        setErr(`এই ইমেইলের অ্যাক্সেস নেই। প্যানেলের অ্যাডমিন: ${maskEmail(res.owner?.email)}`)
        sessionStorage.removeItem(ACCESS_KEY)
      }
    } catch (e2) {
      sessionStorage.removeItem(ACCESS_KEY)
      if (isOfflineError(e2)) {
        setErr('ইন্টারনেট সংযোগ পাওয়া যাচ্ছে না—অ্যাডমিন যাচাই করা যায়নি। সংযোগ ঠিক করে আবার চেষ্টা করুন।')
      } else if (e2?.code === 'permission-denied') {
        setErr('Firestore rules এখনো প্রকাশ করা হয়নি, তাই অ্যাডমিন যাচাই হচ্ছে না। Firebase Console → Firestore → Rules-এ প্রজেক্টের firestore.rules পাবলিশ করুন, তারপর আবার চেষ্টা করুন।')
      } else if (e2?.message === 'NO_EMAIL') {
        setErr('এই অ্যাকাউন্টে কোনো ইমেইল নেই। Google বা ইমেইল দিয়ে ঢুকুন।')
      } else {
        setErr('যাচাই করা যায়নি: ' + (e2?.message || 'unknown'))
      }
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u)
      if (u && codeOk && !granted) verify(u)
    })
    return () => unsub()
  }, [codeOk, granted, verify])

  function submitCode(e) {
    e.preventDefault()
    if (code === ADMIN_CODE) {
      setCodeOk(true)
      setErr('')
    } else {
      setErr('ভুল কোড। আবার চেষ্টা করুন।')
    }
  }

  async function google() {
    setBusy(true); setErr('')
    try {
      const provider = new GoogleAuthProvider()
      provider.setCustomParameters({ prompt: 'select_account' })
      await signInWithPopup(auth, provider)
      // onAuthStateChanged -> verify()
    } catch (e2) {
      setErr('Google সাইন-ইন ব্যর্থ: ' + (e2?.message || 'unknown'))
    } finally {
      setBusy(false)
    }
  }

  async function emailLogin(e) {
    e.preventDefault()
    setBusy(true); setErr('')
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password)
    } catch (e2) {
      setErr('লগইন ব্যর্থ: ' + (e2?.message || 'unknown'))
    } finally {
      setBusy(false)
    }
  }

  async function switchAccount() {
    sessionStorage.removeItem(ACCESS_KEY)
    setGranted(false)
    setErr('')
    await signOut(auth).catch(() => {})
  }

  if (granted) {
    return (
      <>
        {warn && <div className="admin-warn">{warn}</div>}
        {children}
        <button type="button" className="admin-signout" onClick={switchAccount}>
          {user?.email ? `${user.email} — লগআউট` : 'লগআউট'}
        </button>
      </>
    )
  }

  return (
    <div className="app admin-app">
      <header className="header">
        <div className="brand">
          <img className="logo-img" src="/logo.png" alt="FF Fire Tour" />
          <div><h1>Admin Access</h1><p>FF Fire Tour — সিক্রেট কন্ট্রোল</p></div>
        </div>
      </header>

      <main className="content">
        {!codeOk ? (
          <div className="card">
            <div style={{ fontWeight: 700, marginBottom: 6 }}>ধাপ ১ — অ্যাক্সেস কোড</div>
            <div className="muted" style={{ marginBottom: 12 }}>প্রবেশ করতে অ্যাক্সেস কোড দিন।</div>
            <form onSubmit={submitCode}>
              <input
                className="input" type="password" value={code} autoFocus
                onChange={e => setCode(e.target.value)} placeholder="Access Code"
              />
              <button className="btn" type="submit" disabled={busy}>পরের ধাপ</button>
            </form>
            {err && <div className="error">{err}</div>}
          </div>
        ) : (
          <div className="card">
            <div style={{ fontWeight: 700, marginBottom: 6 }}>ধাপ ২ — অ্যাডমিন ইমেইল</div>
            <div className="muted" style={{ marginBottom: 12 }}>
              প্রথম যে ইমেইল দিয়ে ঢুকবেন সেটাই মালিক হিসেবে সেভ হবে। এরপর মালিক ও
              সেটিংসে যোগ করা দ্বিতীয় অ্যাডমিন—শুধু এই দুটি ইমেইলই ঢুকতে পারবে।
            </div>

            {user ? (
              <div className="gate-check">
                <div className="small">সাইন-ইন করা আছে: <b>{user.email || user.uid}</b></div>
                <button className="btn secondary sm" type="button" disabled={busy} onClick={switchAccount}>
                  অন্য ইমেইল দিয়ে ঢুকুন
                </button>
              </div>
            ) : (
              <>
                <button className="btn blue" type="button" onClick={google} disabled={busy}>
                  <span style={{ fontSize: 15 }}>G</span>&nbsp; Continue with Google
                </button>

                <div className="small" style={{ textAlign: 'center', margin: '12px 0 4px' }}>অথবা অ্যাডমিন ইমেইলের পাসওয়ার্ড দিয়ে</div>
                <form onSubmit={emailLogin}>
                  <div className="field">
                    <label>ইমেইল</label>
                    <input className="input" type="email" value={email} autoCapitalize="none"
                      onChange={e => setEmail(e.target.value)} placeholder="owner@email.com" />
                  </div>
                  <div className="field">
                    <label>পাসওয়ার্ড</label>
                    <input className="input" type="password" value={password}
                      onChange={e => setPassword(e.target.value)} placeholder="পাসওয়ার্ড" />
                  </div>
                  <button className="btn" type="submit" disabled={busy || !email || !password}>
                    {busy ? 'যাচাই হচ্ছে...' : 'প্যানেলে ঢুকুন'}
                  </button>
                </form>
              </>
            )}

            {err && <div className="error" style={{ marginTop: 10 }}>{err}</div>}
            <div className="small" style={{ marginTop: 10 }}>
              Firebase Auth-এ Google ও Email/Password দুটোই চালু থাকতে হবে।
            </div>
          </div>
        )}
      </main>
    </div>
  )
}
