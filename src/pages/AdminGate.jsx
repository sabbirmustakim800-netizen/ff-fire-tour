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
        setWarn(res.firstClaim ? `${fbUser.email} owner হিসেবে সেভ হয়েছে। এখন সেটিংস থেকে ২য় অ্যাডমিন দিন।` : '')
        setGranted(true)
      } else {
        setErr(`এই ইমেইলে অ্যাক্সেস নেই। অ্যাডমিন: ${maskEmail(res.owner?.email)}`)
        sessionStorage.removeItem(ACCESS_KEY)
      }
    } catch (e2) {
      sessionStorage.removeItem(ACCESS_KEY)
      if (isOfflineError(e2)) {
        setErr('সার্ভারে কানেক্ট হচ্ছে না, আবার ট্রাই করুন।')
      } else if (e2?.code === 'permission-denied') {
        setErr('Firestore rules পাবলিশ করা হয়নি। Console → Firestore → Rules থেকে পাবলিশ করুন।')
      } else if (e2?.message === 'NO_EMAIL') {
        setErr('এই অ্যাকাউন্টে ইমেইল নেই। Google বা ইমেইল দিয়ে ঢুকুন।')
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
      setErr('কোড ভুল।')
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
          {user?.email ? `${user.email} → Log out` : 'Log out'}
        </button>
      </>
    )
  }

  return (
    <div className="app admin-app">
      <header className="header">
        <div className="brand">
          <img className="logo-img" src="/logo.png" alt="FF Fire Tour" />
          <div><h1>Admin Access</h1><p>FF Fire Tour control panel</p></div>
        </div>
      </header>

      <main className="content">
        {!codeOk ? (
          <div className="card">
            <div style={{ fontWeight: 700, marginBottom: 6 }}>Step 1: Access code</div>
            <div className="muted" style={{ marginBottom: 12 }}>কোড দিন।</div>
            <form onSubmit={submitCode}>
              <input
                className="input" type="password" value={code} autoFocus
                onChange={e => setCode(e.target.value)} placeholder="Access Code"
              />
              <button className="btn" type="submit" disabled={busy}>Next</button>
            </form>
            {err && <div className="error">{err}</div>}
          </div>
        ) : (
          <div className="card">
            <div style={{ fontWeight: 700, marginBottom: 6 }}>Step 2: Admin email</div>
            <div className="muted" style={{ marginBottom: 12 }}>
              মালিক বা সেটিংসে যোগ করা ২য় অ্যাডমিন ইমেইল দিয়ে ঢুকুন। প্রথম ইমেইলটাই owner হয়ে সেভ হবে।
            </div>

            {user ? (
              <div className="gate-check">
                <div className="small">সাইন-ইন: <b>{user.email || user.uid}</b></div>
                <button className="btn secondary sm" type="button" disabled={busy} onClick={switchAccount}>
                  Switch account
                </button>
              </div>
            ) : (
              <>
                <button className="btn blue" type="button" onClick={google} disabled={busy}>
                  <span style={{ fontSize: 15 }}>G</span>&nbsp; Continue with Google
                </button>

                <div className="small" style={{ textAlign: 'center', margin: '12px 0 4px' }}>অথবা ইমেইল + পাসওয়ার্ড</div>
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
                    {busy ? 'চেক হচ্ছে...' : 'প্যানেলে ঢুকুন'}
                  </button>
                </form>
              </>
            )}

            {err && <div className="error" style={{ marginTop: 10 }}>{err}</div>}
            <div className="small" style={{ marginTop: 10 }}>Firebase Auth-এ Google + Email/Password চালু রাখুন।</div>
          </div>
        )}
      </main>
    </div>
  )
}
