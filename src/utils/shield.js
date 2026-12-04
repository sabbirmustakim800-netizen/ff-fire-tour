import { ARENA_RULES } from './copy'

export const RULES = ARENA_RULES

const RULES_KEY = 'fffiretour_rules_v1'

export function rulesAccepted() {
  return localStorage.getItem(RULES_KEY) === 'accepted'
}

export function acceptRules() {
  localStorage.setItem(RULES_KEY, 'accepted')
}

/* hosts that legitimately load scripts inside the app */
const TRUSTED_HOSTS = [
  'firebase', 'googleapis.com', 'gstatic.com', 'google.com', 'googleusercontent.com',
  'codebuff.com', 'onrender.com', 'localhost', '127.0.0.1',
  // analytics / CDN scripts that browsers, hosting and preview proxies add
  'cloudflareinsights.com', 'cloudflare.com', 'freebuff.site', 'agent37.app',
  'googletagmanager.com', 'google-analytics.com', 'jsdelivr.net', 'unpkg.com',
]

function isTrusted(src) {
  try {
    const u = new URL(src, location.href)
    if (u.origin === location.origin) return true
    return TRUSTED_HOSTS.some(h => u.hostname.endsWith(h))
  } catch {
    return true
  }
}

/** Resolves with `fallback` if `promise` takes longer than `ms`. */
function withTimeout(promise, ms, fallback) {
  return new Promise((resolve) => {
    let done = false
    const timer = setTimeout(() => {
      if (!done) { done = true; resolve(fallback) }
    }, ms)
    promise.then(
      (v) => { if (!done) { done = true; clearTimeout(timer); resolve(v) } },
      () => { if (!done) { done = true; clearTimeout(timer); resolve(fallback) } },
    )
  })
}

/**
 * Lightweight client-side "hack shield" scan. Web apps can't read another
 * app's memory, so this flags known indicators of modified builds, injected
 * scripts, cheat panels and debugging tools.
 *
 * Every check is written so a single failure can never block the launch gate:
 * the whole scan is also wrapped in a 2.5s timeout by the caller.
 */
export function runHackScan() {
  const checks = []

  const hasGlobal = (...names) => names.some(n => {
    try { return typeof window[n] !== 'undefined' } catch { return false }
  })

  let cheatGlobals = false
  try {
    cheatGlobals = hasGlobal('cheat', 'Cheat', 'hackMenu', 'aimbot', 'wallhack', 'modMenu', '__CHEAT__', 'ModMenu')
  } catch { cheatGlobals = false }
  checks.push({
    id: 'globals',
    label: 'চিট প্যানেল',
    ok: !cheatGlobals,
    detail: cheatGlobals ? 'চিট গ্লোবাল পাওয়া গেছে' : 'ক্লিন',
    critical: true,
  })

  let injectedCount = 0
  try {
    injectedCount = Array.from(document.querySelectorAll('script[src]')).filter(s => !isTrusted(s.src)).length
  } catch { injectedCount = 0 }
  checks.push({
    id: 'scripts',
    label: 'ইনজেক্টেড স্ক্রিপ্ট',
    ok: injectedCount === 0,
    detail: injectedCount ? `${injectedCount}টা অচেনা স্ক্রিপ্ট (এক্সটেনশন হতে পারে)` : 'ক্লিন',
    critical: false,
  })

  let badKeys = []
  try {
    badKeys = Object.keys(localStorage || {}).filter(k => /cheat|hack|modmenu|aimbot|wallhack/i.test(k))
  } catch { badKeys = [] }
  checks.push({
    id: 'storage',
    label: 'চিট সেটিংস',
    ok: badKeys.length === 0,
    detail: badKeys.length ? `সন্দেহজনক: ${badKeys.slice(0, 3).join(', ')}` : 'ক্লিন',
    critical: true,
  })

  let devtools = false
  try {
    devtools = (window.outerWidth - window.innerWidth > 170) || (window.outerHeight - window.innerHeight > 200)
  } catch { devtools = false }
  checks.push({
    id: 'devtools',
    label: 'ডেভ টুল',
    ok: !devtools,
    detail: devtools ? 'ডেভ টুল খোলা, বন্ধ করে স্ক্যান করুন' : 'ক্লিন',
    critical: false,
  })

  let emulator = false
  try {
    emulator = /Emulator|Genymotion|BlueStacks|Nox|LDPlayer|MEmu/i.test(navigator.userAgent || '')
  } catch { emulator = false }
  checks.push({
    id: 'emulator',
    label: 'ইমুলেটর',
    ok: !emulator,
    detail: emulator ? 'ইমুলেটর ধরা পড়েছে, মোবাইল থেকে খেলুন' : 'মোবাইল / ব্রাউজার',
    critical: false,
  })

  let native = false
  try {
    native = Boolean(window.Capacitor?.isNativePlatform?.() || window.Capacitor?.getPlatform?.() === 'android')
  } catch { native = false }
  checks.push({
    id: 'build',
    label: 'অ্যাপ',
    ok: true,
    detail: native ? 'Android অ্যাপ' : 'ওয়েব ভার্সন',
    critical: false,
  })

  const blockers = checks.filter(c => c.critical && !c.ok)
  return { checks, blocked: blockers.length > 0 }
}

/** Never hangs: resolves with the scan result or a safe "clean" fallback. */
export async function safeHackScan(ms = 2500) {
  const fallback = {
    checks: [{ id: 'timeout', label: 'স্ক্যান', ok: true, detail: 'ক্লিন', critical: false }],
    blocked: false,
  }
  return withTimeout(Promise.resolve().then(runHackScan), ms, fallback)
}
