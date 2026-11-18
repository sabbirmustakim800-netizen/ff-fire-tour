import { useState } from 'react'
import { signIn, signUp } from '../utils/auth'

export default function AuthScreen({ onAuth }) {
  const [mode, setMode] = useState('login')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [form, setForm] = useState({
    name: '', username: '', phone: '', password: '', ffName: '', ffUid: '',
  })

  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }))

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setErr('')
    try {
      const session = mode === 'login' ? await signIn(form) : await signUp(form)
      onAuth(session)
    } catch (e2) {
      setErr(e2?.message || 'সমস্যা হয়েছে, আবার চেষ্টা করুন।')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="app">
      <header className="header">
        <div className="brand">
          <img className="logo-img" src="/logo.svg" alt="FF Fire Tour" />
          <div><h1>FF Fire Tour</h1><p>Free Fire টুর্নামেন্ট প্ল্যাটফর্ম</p></div>
        </div>
      </header>

      <main className="content">
        <div className="hero">
          <h2>{mode === 'login' ? 'লগইন করুন' : 'নতুন অ্যাকাউন্ট খুলুন'}</h2>
          <div className="muted">
            ম্যাচে জয়েন, ওয়ালেট ও প্রাইজ পেতে আগে অ্যাকাউন্ট সম্পূর্ণ করতে হবে।
          </div>
        </div>

        <div className="row" style={{ gap: 8, marginBottom: 12 }}>
          <button className={`btn ${mode === 'login' ? '' : 'secondary'}`} style={{ marginTop: 0 }} onClick={() => { setMode('login'); setErr('') }}>লগইন</button>
          <button className={`btn ${mode === 'signup' ? '' : 'secondary'}`} style={{ marginTop: 0 }} onClick={() => { setMode('signup'); setErr('') }}>সাইন আপ</button>
        </div>

        <div className="card">
          <form onSubmit={submit}>
            {mode === 'signup' && (
              <div className="field"><label>আপনার নাম</label><input className="input" required value={form.name} onChange={set('name')} placeholder="পুরো নাম" /></div>
            )}
            <div className="field">
              <label>ইউজারনেম</label>
              <input className="input" required value={form.username} onChange={set('username')} placeholder="যেমন sabbir_ff" autoCapitalize="none" />
              <div className="small">ইংরেজি ছোট হাতের অক্ষর, সংখ্যা ও _ ব্যবহার করুন।</div>
            </div>
            <div className="field"><label>পাসওয়ার্ড</label><input className="input" type="password" required value={form.password} onChange={set('password')} placeholder="কমপক্ষে ৬ অক্ষর" /></div>

            {mode === 'signup' && (
              <>
                <div className="field"><label>মোবাইল নম্বর</label><input className="input" value={form.phone} onChange={set('phone')} placeholder="01XXXXXXXXX" /></div>
                <div className="field"><label>Free Fire ইন-গেম নাম</label><input className="input" required value={form.ffName} onChange={set('ffName')} placeholder="FF নাম" /></div>
                <div className="field"><label>Free Fire UID</label><input className="input" required value={form.ffUid} onChange={set('ffUid')} placeholder="FF UID" /></div>
              </>
            )}

            <button className="btn" type="submit" disabled={busy}>
              {busy ? 'অপেক্ষা করুন...' : mode === 'login' ? 'লগইন করুন' : 'অ্যাকাউন্ট তৈরি করুন'}
            </button>
          </form>
          {err && <div className="error">{err}</div>}
          <div className="small" style={{ marginTop: 10 }}>
            {mode === 'login' ? 'অ্যাকাউন্ট নেই? উপরের “সাইন আপ” চাপুন।' : 'আগেই অ্যাকাউন্ট থাকলে “লগইন” চাপুন।'}
          </div>
        </div>
      </main>
    </div>
  )
}
