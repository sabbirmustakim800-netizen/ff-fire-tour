import { useEffect, useState } from 'react'
import { RULES, acceptRules, rulesAccepted, runHackScan } from '../utils/shield'

export default function AppGate({ children }) {
  const [stage, setStage] = useState(() => (rulesAccepted() ? 'scan' : 'rules'))
  const [result, setResult] = useState(null)
  const [scanning, setScanning] = useState(false)

  async function scan() {
    setScanning(true)
    setResult(null)
    const res = await runHackScan()
    // small delay so the user can see the scan happening
    await new Promise(r => setTimeout(r, 700))
    setResult(res)
    setScanning(false)
  }

  useEffect(() => {
    if (stage === 'scan' && !result && !scanning) scan()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage])

  if (stage === 'ready') return children

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(4,5,9,0.94)', zIndex: 60, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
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
            <button
              className="btn"
              onClick={() => { acceptRules(); setStage('scan') }}
            >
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

            {result && (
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
                <button className="btn" onClick={scan} disabled={scanning}>আবার স্ক্যান করুন</button>
              </>
            ) : (
              <button className="btn" disabled={scanning || !result} onClick={() => setStage('ready')}>
                {result ? 'কন্টিনিউ করুন' : 'স্ক্যান হচ্ছে...'}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  )
}
