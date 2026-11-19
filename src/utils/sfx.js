/* Tiny Web-Audio sound engine — no audio files, everything is synthesized so
   the app stays lightweight and works offline inside the APK. */

const MUTE_KEY = 'fffiretour_sound'
let ctx = null

export function soundEnabled() {
  try { return localStorage.getItem(MUTE_KEY) !== 'off' } catch { return true }
}

export function setSoundEnabled(on) {
  try { localStorage.setItem(MUTE_KEY, on ? 'on' : 'off') } catch { /* ignore */ }
}

function ac() {
  if (!soundEnabled()) return null
  try {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext
      if (!AC) return null
      ctx = new AC()
    }
    if (ctx.state === 'suspended') ctx.resume()
    return ctx
  } catch {
    return null
  }
}

function blip(c, { freq = 600, to = 400, dur = 0.08, type = 'square', gain = 0.06, delay = 0 }) {
  const t0 = c.currentTime + delay
  const osc = c.createOscillator()
  const g = c.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, t0)
  osc.frequency.exponentialRampToValueAtTime(Math.max(40, to), t0 + dur)
  g.gain.setValueAtTime(0.0001, t0)
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012)
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
  osc.connect(g).connect(c.destination)
  osc.start(t0)
  osc.stop(t0 + dur + 0.02)
}

/** Punchy UI tap — short metallic click. */
export function tapSound() {
  const c = ac(); if (!c) return
  blip(c, { freq: 880, to: 330, dur: 0.05, type: 'square', gain: 0.035 })
  blip(c, { freq: 220, to: 120, dur: 0.06, type: 'triangle', gain: 0.03, delay: 0.02 })
}

/** Money moving in or out — arcade coin / credit sound. */
export function coinSound(up = true) {
  const c = ac(); if (!c) return
  if (up) {
    blip(c, { freq: 740, to: 740, dur: 0.07, type: 'triangle', gain: 0.07 })
    blip(c, { freq: 988, to: 988, dur: 0.08, type: 'triangle', gain: 0.07, delay: 0.07 })
    blip(c, { freq: 1318, to: 1318, dur: 0.14, type: 'triangle', gain: 0.06, delay: 0.14 })
  } else {
    blip(c, { freq: 620, to: 470, dur: 0.07, type: 'triangle', gain: 0.06 })
    blip(c, { freq: 415, to: 300, dur: 0.12, type: 'triangle', gain: 0.055, delay: 0.07 })
  }
}

/** Big success (join confirmed, prize paid). */
export function successSound() {
  const c = ac(); if (!c) return
  const notes = [523, 659, 784, 1046]
  notes.forEach((f, i) => blip(c, { freq: f, to: f, dur: 0.1, type: 'sine', gain: 0.06, delay: i * 0.07 }))
}

export function errorSound() {
  const c = ac(); if (!c) return
  blip(c, { freq: 300, to: 150, dur: 0.16, type: 'sawtooth', gain: 0.045 })
}

/** Hooks a global tap sound to every button / tab / banner in the app. */
export function installTapSound() {
  if (window.__ffTapInstalled) return
  window.__ffTapInstalled = true
  document.addEventListener('pointerdown', (e) => {
    const el = e.target?.closest?.('button, .btn, .tab, .install-banner, .wallet-chip')
    if (el && !el.disabled) tapSound()
  }, { passive: true })
}
