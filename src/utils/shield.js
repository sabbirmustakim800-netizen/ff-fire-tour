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

/**
 * Lightweight client-side "hack shield" scan. Web apps can't read another
 * app's memory, so this flags known indicators of modified builds, injected
 * scripts, cheat panels and debugging tools.
 */
export async function runHackScan() {
  const checks = []

  const hasGlobal = (...names) => names.some(n => {
    try { return typeof window[n] !== 'undefined' } catch { return false }
  })

  const cheatGlobals = hasGlobal('cheat', 'Cheat', 'hackMenu', 'aimbot', 'wallhack', 'modMenu', '__CHEAT__', 'ModMenu')
  checks.push({
    id: 'globals',
    label: 'চিট প্যানেল / মড মেনু',
    ok: !cheatGlobals,
    detail: cheatGlobals ? 'অ্যাপে সন্দেহভাজন চিট গ্লোবাল পাওয়া গেছে' : 'কোনো চিট গ্লোবাল নেই',
    critical: true,
  })

  const injected = Array.from(document.querySelectorAll('script[src]')).filter(s => {
    try {
      const u = new URL(s.src, location.href)
      return u.origin !== location.origin && !u.hostname.includes('firebase')
    } catch { return false }
  })
  checks.push({
    id: 'scripts',
    label: 'বাইরের ইনজেক্টেড স্ক্রিপ্ট',
    ok: injected.length === 0,
    detail: injected.length ? `${injected.length}টি অচেনা স্ক্রিপ্ট লোড হয়েছে` : 'শুধু নিজের স্ক্রিপ্ট চলছে',
    critical: true,
  })

  const badKeys = Object.keys(localStorage || {}).filter(k => /cheat|hack|modmenu|aimbot|wallhack/i.test(k))
  checks.push({
    id: 'storage',
    label: 'চিট সেটিংস (storage)',
    ok: badKeys.length === 0,
    detail: badKeys.length ? `সন্দেহভাজন কী: ${badKeys.slice(0, 3).join(', ')}` : 'পরিষ্কার',
    critical: true,
  })

  const devtools = (window.outerWidth - window.innerWidth > 170) || (window.outerHeight - window.innerHeight > 200)
  checks.push({
    id: 'devtools',
    label: 'ডেভেলপার টুল / ডিবাগার',
    ok: !devtools,
    detail: devtools ? 'ডেভেলপার টুল খোলা মনে হচ্ছে—বন্ধ করে আবার স্ক্যান করুন' : 'ডিবাগার শনাক্ত হয়নি',
    critical: false,
  })

  const ua = navigator.userAgent || ''
  const emulator = /Emulator|Genymotion|BlueStacks|Nox|LDPlayer|MEmu/i.test(ua)
  checks.push({
    id: 'emulator',
    label: 'ইমুলেটর / পিসি বোট',
    ok: !emulator,
    detail: emulator ? 'ইমুলেটর শনাক্ত হয়েছে (মোবাইল থেকে খেলুন)' : 'মোবাইল / ব্রাউজার পরিবেশ',
    critical: false,
  })

  const native = Boolean(window.Capacitor?.isNativePlatform?.() || window.Capacitor?.getPlatform?.() === 'android')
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
