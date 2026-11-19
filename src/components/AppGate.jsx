import { useEffect, useRef, useState } from 'react'
import { RULES, acceptRules, rulesAccepted, safeHackScan } from '../utils/shield'

export default function AppGate({ children }) {
  const [stage, setStage] = useState(() => (rulesAccepted() ? 'scan' : 'rules'))
  const [result, setResult] = useState(null)
  const [scanning, setScanning] = useState(false)
  const [tick, setTick] = useState(0)
  const started = useRef(false)

  /* Run the scan once per launch. It can never block: safeHackScan has an
     internal timeout and the button unlocks after 3s no matter what. */
  useEffect(() => {
    if (stage !== 'scan' || started.current) return
    started.current = true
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
    started.current = true
    setScanning(true)
    setResult(null)
    safeHackScan(2400).then(setResult).catch(() => setResult({ checks: [], blocked: false })).finally(() => setScanning(false))
  }

  if (stage === 'ready') return children

  const slow = tick > 7 // ~3s of waiting
  const canContinue = !scanning && (result ? !result.blocked : slow)

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(4,6,11,0.95)', zIndex: 60, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div className="card" style={{ width: '100%', maxWidth: 460, maxHeight: '90vh', overflow: 'auto', margin: 0 }}>
        {stage === 'rules' && (
          <>
            <div className="row">
              <div style={{ fontWeight: 800, fontSize: 17 }}>অ্যাপের নিয়মাবলী</div>
              <span className="badge live">জরুরি</span>
            </div>
            <div className="small" style={{ marginTop: 6 }}>নিচের নিয়মগুলো না মানলে প্রাইজ বাতিল ও অ্যাকাউন্ট ব্যান হতে পারে।</div>
            <ol className="rules-list">
              {RULES.map((r, i) => <li key={i}>{r}</li>)}
            </ol>
            <button className="btn" onClick={() => { acceptRules(); setStage('scan') }}>
              আমি সব নিয়ম পড়েছি — Agree &amp; Continue
            </button>
          </>
        )}

        {stage === 'scan' && (
          <>
            <div className="row">
              <div style={{ fontWeight: 800, fontSize: 17 }}>Hack Shield স্ক্যান</div>
              <span className={`badge ${result?.blocked ? 'live' : 'upcoming'}`}>
                {scanning ? 'স্ক্যান চলছে' : result?.blocked ? 'সতর্কতা' : 'পরিষ্কার'}
              </span>
            </div>
            <div className="small" style={{ marginTop: 6 }}>
              অ্যাপে কোনো হ্যাক, মড, চিট প্যানেল বা ইনজেক্টেড স্ক্রিপ্ট লাগানো আছে কি না দেখা হচ্ছে।
            </div>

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

            {result?.blocked ? (
              <>
                <div className="notice-cancel" style={{ marginTop: 10 }}>
                  সন্দেহভাজন হ্যাক/মড শনাক্ত হয়েছে। চালিয়ে যেতে হলে সেগুলো সরিয়ে অ্যাপ নতুন করে খুলুন। চিট ব্যবহারে অ্যাকাউন্ট ব্যান ও ব্যালেন্স বাজেয়াপ্ত হবে।
                </div>
                <button className="btn" onClick={rescan} disabled={scanning}>আবার স্ক্যান করুন</button>
              </>
            ) : (
              <button className="btn" disabled={!canContinue} onClick={() => setStage('ready')}>
                {canContinue ? 'কন্টিনিউ করুন' : 'স্ক্যান হচ্ছে...'}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  )
}
