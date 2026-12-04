import { useEffect, useState } from 'react'
import { RULES, acceptRules, rulesAccepted, safeHackScan } from '../utils/shield'

export default function AppGate({ children }) {
  const [stage, setStage] = useState(() => (rulesAccepted() ? 'scan' : 'rules'))
  const [result, setResult] = useState(null)
  const [scanning, setScanning] = useState(false)
  const [tick, setTick] = useState(0)

  /* Run the scan once per launch. It can never block: safeHackScan has an
     internal timeout and the button unlocks after 3s no matter what. */
  useEffect(() => {
    if (stage !== 'scan') return
    let alive = true
    setScanning(true)
    const failsafe = setTimeout(() => {
      if (!alive) return
      setScanning(false)
      setResult(prev => prev ?? { checks: [], blocked: false })
    }, 3000)
    safeHackScan(2400)
      .then(res => { if (alive) setResult(res) })
      .catch(() => { if (alive) setResult({ checks: [], blocked: false }) })
      .finally(() => { if (alive) setScanning(false) })
    return () => { alive = false; clearTimeout(failsafe) }
  }, [stage])

  /* tiny ticker so the progress bar keeps moving and the button unlocks */
  useEffect(() => {
    if (stage !== 'scan') return
    const id = setInterval(() => setTick(t => t + 1), 400)
    return () => clearInterval(id)
  }, [stage])

  function rescan() {
    setScanning(true)
    setResult(null)
    safeHackScan(2400).then(setResult).catch(() => setResult({ checks: [], blocked: false })).finally(() => setScanning(false))
  }

  if (stage === 'ready') return children

  const slow = tick > 7 // ~3s of waiting
  const canContinue = !scanning && (result ? !result.blocked : slow)

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(244,247,238,0.94)', backdropFilter: 'blur(3px)', zIndex: 60, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div className="card" style={{ width: '100%', maxWidth: 460, maxHeight: '90vh', overflow: 'auto', margin: 0 }}>
        {stage === 'rules' && (
          <>
            <div className="row">
              <div style={{ fontWeight: 800, fontSize: 17 }}>আরেনা রুলস</div>
              <span className="badge live">পড়ে নিন</span>
            </div>
            <div className="small" style={{ marginTop: 6 }}>রুল ভাঙলে প্রাইজ বাতিল + ব্যান।</div>
            <ol className="rules-list">
              {RULES.map((r, i) => <li key={i}>{r}</li>)}
            </ol>
            <button className="btn" onClick={() => { acceptRules(); setStage('scan') }}>
              পড়েছি, শুরু করি
            </button>
          </>
        )}

        {stage === 'scan' && (
          <>
            <div className="row">
              <div style={{ fontWeight: 800, fontSize: 17 }}>Hack Shield</div>
              <span className={`badge ${result?.blocked ? 'live' : 'upcoming'}`}>
                {scanning ? 'স্ক্যান...' : result?.blocked ? 'রিস্ক' : 'ক্লিন'}
              </span>
            </div>
            <div className="small" style={{ marginTop: 6 }}>অ্যাপে চিট, মড বা ইনজেক্টেড স্ক্রিপ্ট আছে কি না চেক হচ্ছে।</div>

            {scanning && <div className="scanbar"><span /></div>}

            {result?.checks?.length > 0 && (
              <div className="scan-list">
                {result.checks.map(c => (
                  <div key={c.id} className={`scan-row ${c.ok ? 'ok' : c.critical ? 'bad' : 'warn'}`}>
                    <span className="scan-dot">{c.ok ? '✓' : c.critical ? '✕' : '!'}</span>
                    <div>
                      <b>{c.label}</b>
                      <div className="small">{c.detail}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {result?.blocked && (
              <div className="notice-cancel" style={{ marginTop: 10 }}>
                হ্যাক/মড ধরা পড়েছে। চিট ব্যবহারে ব্যান + ব্যালেন্স বাতিল।
              </div>
            )}

            <button
              className="btn"
              disabled={scanning || (!canContinue && !result?.blocked)}
              onClick={() => setStage('ready')}
            >
              {result?.blocked ? 'রিস্ক নিয়ে কন্টিনিউ' : canContinue ? 'কন্টিনিউ' : 'স্ক্যান হচ্ছে...'}
            </button>

            {result?.blocked && (
              <button className="btn secondary" onClick={rescan} disabled={scanning}>আবার স্ক্যান</button>
            )}
          </>
        )}
      </div>
    </div>
  )
}
