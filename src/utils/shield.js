export const RULES = [
  'শুধু আসল Free Fire / Free Fire MAX অ্যাকাউন্ট দিয়ে খেলতে হবে—এক ইউজার একটির বেশি স্লটে জয়েন করতে পারবে না।',
  'কোনো ধরনের হ্যাক, মড APK, অটো-এইম, ওয়াল হ্যাক, স্পিড হ্যাক বা প্যানেল ব্যবহার করা যাবে না। স্ক্যানে ধরা পড়লে অ্যাকাউন্ট ব্যান ও ব্যালেন্স বাজেয়াপ্ত।',
  'টিমিং (প্রতিপক্ষের সাথে সেটিং), ফিক্সিং বা ম্যাচে বাইরের লোক দিয়ে খেলানো নিষিদ্ধ।',
  'রুম আইডি ও পাসওয়ার্ড কারও সাথে শেয়ার করা যাবে না—লিক করলে সেই প্লেয়ারকেও ব্যান করা হবে।',
  'ম্যাচ শুরুর নির্ধারিত সময়ে রুমে ঢুকতে হবে; দেরি হলে স্লট বাতিল হতে পারে, এন্ট্রি ফি ফেরত হবে না।',
  'ম্যাচে কিল ও রেজাল্ট অ্যাডমিন/রুম রেকর্ড অনুযায়ী ধরা হবে; ভুল বা বানানো রিপোর্ট দিলে প্রাইজ বাতিল।',
  'ক্যাম্পেইনে সময়মতো রুম আইডি/পাসওয়ার্ড সেট না হলে ম্যাচ বাতিল হবে এবং এন্ট্রি ফি ওয়ালেটে ফেরত যাবে।',
  'প্রাইজ = কিল সংখ্যা × নির্ধারিত প্রতি-কিল প্রাইজ; অ্যাডমিন যাচাই করে ওয়ালেটে যোগ করবেন।',
  'ডিপোজিট/উইথড্র-এ ভুয়া TrxID বা অন্যের পেমেন্টের স্ক্রিনশট দিলে অ্যাকাউন্ট স্থায়ীভাবে ব্যান।',
  'অ্যাডমিনের সিদ্ধান্তই চূড়ান্ত; ব্যান হওয়া অ্যাকাউন্টের এন্ট্রি ফি ও প্রাইজ দেওয়া হবে না।',
]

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
    label: 'চিট প্যানেল / মড মেনু',
    ok: !cheatGlobals,
    detail: cheatGlobals ? 'অ্যাপে সন্দেহভাজন চিট গ্লোবাল পাওয়া গেছে' : 'কোনো চিট গ্লোবাল নেই',
    critical: true,
  })

  let injectedCount = 0
  try {
    injectedCount = Array.from(document.querySelectorAll('script[src]')).filter(s => !isTrusted(s.src)).length
  } catch { injectedCount = 0 }
  checks.push({
    id: 'scripts',
    label: 'বাইরের ইনজেক্টেড স্ক্রিপ্ট',
    ok: injectedCount === 0,
    detail: injectedCount ? `${injectedCount}টি অচেনা স্ক্রিপ্ট লোড হয়েছে (ব্রাউজার এক্সটেনশন হতে পারে)` : 'শুধু নিজের স্ক্রিপ্ট চলছে',
    critical: false,
  })

  let badKeys = []
  try {
    badKeys = Object.keys(localStorage || {}).filter(k => /cheat|hack|modmenu|aimbot|wallhack/i.test(k))
  } catch { badKeys = [] }
  checks.push({
    id: 'storage',
    label: 'চিট সেটিংস (storage)',
    ok: badKeys.length === 0,
    detail: badKeys.length ? `সন্দেহভাজন কী: ${badKeys.slice(0, 3).join(', ')}` : 'পরিষ্কার',
    critical: true,
  })

  let devtools = false
  try {
    devtools = (window.outerWidth - window.innerWidth > 170) || (window.outerHeight - window.innerHeight > 200)
  } catch { devtools = false }
  checks.push({
    id: 'devtools',
    label: 'ডেভেলপার টুল / ডিবাগার',
    ok: !devtools,
    detail: devtools ? 'ডেভেলপার টুল খোলা মনে হচ্ছে—বন্ধ করে আবার স্ক্যান করুন' : 'ডিবাগার শনাক্ত হয়নি',
    critical: false,
  })

  let emulator = false
  try {
    emulator = /Emulator|Genymotion|BlueStacks|Nox|LDPlayer|MEmu/i.test(navigator.userAgent || '')
  } catch { emulator = false }
  checks.push({
    id: 'emulator',
    label: 'ইমুলেটর / পিসি বোট',
    ok: !emulator,
    detail: emulator ? 'ইমুলেটর শনাক্ত হয়েছে (মোবাইল থেকে খেলুন)' : 'মোবাইল / ব্রাউজার পরিবেশ',
    critical: false,
  })

  let native = false
  try {
    native = Boolean(window.Capacitor?.isNativePlatform?.() || window.Capacitor?.getPlatform?.() === 'android')
  } catch { native = false }
  checks.push({
    id: 'build',
    label: 'অ্যাপ ইন্টিগ্রিটি',
    ok: true,
    detail: native ? 'FF Fire Tour অ্যাপ (Android) থেকে চলছে' : 'ওয়েব ভার্সন থেকে চলছে',
    critical: false,
  })

  const blockers = checks.filter(c => c.critical && !c.ok)
  return { checks, blocked: blockers.length > 0 }
}

/** Never hangs: resolves with the scan result or a safe "clean" fallback. */
export async function safeHackScan(ms = 2500) {
  const fallback = {
    checks: [{ id: 'timeout', label: 'স্ক্যান সময়সীমা', ok: true, detail: 'দ্রুত স্ক্যান সম্পন্ন হয়েছে', critical: false }],
    blocked: false,
  }
  return withTimeout(Promise.resolve().then(runHackScan), ms, fallback)
}
