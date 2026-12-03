import { useEffect, useState } from 'react'
import {
  completeGoogleRedirect, legacySignIn, signInEmail, signInGoogle, signUpEmail,
} from '../utils/auth'

const empty = {
  name: '', email: '', password: '', phone: '', ffName: '', ffUid: '', username: '',
}

export default function AuthScreen({ onAuth }) {
  const [mode, setMode] = useState('login')
  const [legacy, setLegacy] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [form, setForm] = useState(empty)

  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }))

  /* finishing a Google redirect sign-in (Android app) */
  useEffect(() => {
    completeGoogleRedirect().then(s => { if (s) onAuth(s) }).catch(() => {})
  }, [onAuth])

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setErr('')
    try {
      const session = legacy
        ? await legacySignIn(form)
        : mode === 'login'
          ? await signInEmail(form)
          : await signUpEmail(form)
      if (session) onAuth(session)
    } catch (e2) {
      setErr(e2?.message || 'সমস্যা হয়েছে, আবার চেষ্টা করুন।')
    } finally {
      setBusy(false)
    }
  }

  async function google() {
    setBusy(true)
    setErr('')
    try {
      const session = await signInGoogle()
      if (session) onAuth(session)
    } catch (e2) {
      setErr(e2?.message || 'Google সাইন-ইন করা যায়নি।')
    } finally {
      setBusy(false)
    }
  }

  function guest() {
    onAuth({
      uid: '',
      guest: true,
      name: 'Guest',
      guestId: `g_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    })
  }

  return (
    <div className="app">
      <div className="embers" aria-hidden="true">
        {Array.from({ length: 14 }).map((_, i) => (
          <i key={i} style={{
            left: `${(i * 7 + 4) % 100}%`,
            animationDuration: `${9 + (i % 5) * 2.4}s`,
            animationDelay: `${(i % 7) * 1.3}s`,
          }} />
        ))}
      </div>

      <header className="header">
        <div className="brand">
          <img className="logo-img" src="/logo.png" alt="FF Fire Tour" />
          <div><h1>FF Fire Tour</h1><p>Free Fire টুর্নামেন্ট প্ল্যাটফর্ম</p></div>
        </div>
      </header>

      <main className="content">
        <div className="hero">
          <h2>{mode === 'login' ? 'লগইন করুন' : 'নতুন অ্যাকাউন্ট খুলুন'}</h2>
          <div className="muted">
            ম্যাচে জয়েন, ওয়ালেট ও প্রাইজ পেতে আগে অ্যাকাউন্ট সম্পূর্ণ করতে হবে।
          </div>
          <span className="pill">Google / Email — Firebase Auth</span>
        </div>

        {!legacy && (
          <>
            <button className="btn blue" type="button" onClick={google} disabled={busy}>
              <span style={{ fontSize: 15 }}>G</span>&nbsp; Continue with Google
            </button>
            <div className="small" style={{ textAlign: 'center', margin: '12px 0 4px' }}>অথবা ইমেইল দিয়ে</div>
          </>
        )}

        <div className="row" style={{ gap: 8, marginBottom: 12 }}>
          <button
            className={`btn ${mode === 'login' && !legacy ? '' : 'secondary'}`}
            style={{ marginTop: 0 }}
            onClick={() => { setMode('login'); setLegacy(false); setErr('') }}
          >লগইন</button>
          <button
            className={`btn ${mode === 'signup' && !legacy ? '' : 'secondary'}`}
            style={{ marginTop: 0 }}
            onClick={() => { setMode('signup'); setLegacy(false); setErr('') }}
          >সাইন আপ</button>
        </div>

        <div className="card">
          <form onSubmit={submit}>
            {legacy ? (
              <>
                <div className="small" style={{ marginBottom: 8 }}>
                  পুরনো ইউজারনেম দিয়ে লগইন — যাদের অ্যাকাউন্ট আগে থেকেই আছে।
                </div>
                <div className="field"><label>ইউজারনেম</label><input className="input" required value={form.username} onChange={set('username')} placeholder="যেমন sabbir_ff" autoCapitalize="none" /></div>
                <div className="field"><label>পাসওয়ার্ড</label><input className="input" type="password" required value={form.password} onChange={set('password')} placeholder="পাসওয়ার্ড" /></div>
              </>
            ) : (
              <>
                {mode === 'signup' && (
                  <div className="field"><label>আপনার নাম</label><input className="input" required value={form.name} onChange={set('name')} placeholder="পুরো নাম" /></div>
                )}
                <div className="field">
                  <label>ইমেইল</label>
                  <input className="input" type="email" required value={form.email} onChange={set('email')} placeholder="you@email.com" autoCapitalize="none" autoComplete="email" />
                </div>
                <div className="field">
                  <label>পাসওয়ার্ড</label>
                  <input className="input" type="password" required value={form.password} onChange={set('password')} placeholder="কমপক্ষে ৬ অক্ষর" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
                </div>
                {mode === 'signup' && (
                  <>
                    <div className="field"><label>মোবাইল নম্বর</label><input className="input" value={form.phone} onChange={set('phone')} placeholder="01XXXXXXXXX" /></div>
                    <div className="field"><label>Free Fire ইন-গেম নাম</label><input className="input" required value={form.ffName} onChange={set('ffName')} placeholder="FF নাম" /></div>
                    <div className="field"><label>Free Fire UID</label><input className="input" required value={form.ffUid} onChange={set('ffUid')} placeholder="FF UID" /></div>
                  </>
                )}
              </>
            )}

            <button className="btn" type="submit" disabled={busy}>
              {busy ? 'অপেক্ষা করুন...' : legacy ? 'লগইন করুন' : mode === 'login' ? 'ইমেইল দিয়ে লগইন' : 'অ্যাকাউন্ট তৈরি করুন'}
            </button>
          </form>
          {err && <div className="error">{err}</div>}
          <div className="small" style={{ marginTop: 10 }}>
            {legacy
              ? <button type="button" className="link" style={{ background: 'none', border: 0, padding: 0 }} onClick={() => { setLegacy(false); setErr('') }}>ইমেইল / Google দিয়ে ফিরে যান</button>
              : (
                <>
                  {mode === 'login' ? 'অ্যাকাউন্ট নেই? উপরের “সাইন আপ” চাপুন। ' : 'আগেই অ্যাকাউন্ট থাকলে “লগইন” চাপুন। '}
                  <button type="button" className="link" style={{ background: 'none', border: 0, padding: 0 }} onClick={() => { setLegacy(true); setErr('') }}>পুরনো ইউজারনেম লগইন</button>
                </>
              )}
          </div>
        </div>

        <button className="btn guest" type="button" onClick={guest} disabled={busy}>
          👤 গেস্ট হিসেবে কন্টিনিউ করুন
        </button>
        <div className="small center" style={{ marginTop: 6, marginBottom: 4 }}>
          অ্যাকাউন্ট ছাড়াই সব টুর্নামেন্ট দেখতে পারবেন। জয়েন, ওয়ালেট বা প্রোফাইলের জন্য লগইন লাগবে।
        </div>
      </main>
    </div>
  )
}
