import {
  createUserWithEmailAndPassword, getRedirectResult, GoogleAuthProvider,
  signInWithEmailAndPassword, signInWithPopup, signInWithRedirect, signOut, updateProfile,
} from 'firebase/auth'
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore'
import { auth, db } from '../firebase'

const SESSION_KEY = 'fffiretour_session'
const LEGACY_ACCOUNTS = 'accounts'

/* ---------------- session helpers ---------------- */

export function getSession() {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null')
  } catch {
    return null
  }
}

export function saveSession(session) {
  localStorage.setItem(SESSION_KEY, JSON.stringify(session))
}

export function clearSession() {
  localStorage.removeItem(SESSION_KEY)
}

export async function logOut() {
  try { await signOut(auth) } catch { /* ignore */ }
  clearSession()
}

export function normalizeUsername(v) {
  return (v || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '')
}

/* ---------------- error messages ---------------- */

const AUTH_ERRORS = {
  'auth/invalid-email': 'ইমেইল ঠিকানা সঠিক নয়।',
  'auth/missing-password': 'পাসওয়ার্ড দিন।',
  'auth/weak-password': 'পাসওয়ার্ড অন্তত ৬ অক্ষরের হতে হবে।',
  'auth/email-already-in-use': 'এই ইমেইল দিয়ে আগেই অ্যাকাউন্ট আছে—লগইন করুন।',
  'auth/invalid-credential': 'ইমেইল বা পাসওয়ার্ড ভুল।',
  'auth/wrong-password': 'পাসওয়ার্ড ভুল।',
  'auth/user-not-found': 'এই ইমেইলে কোনো অ্যাকাউন্ট নেই—সাইন আপ করুন।',
  'auth/too-many-requests': 'অনেকবার চেষ্টা হয়েছে—কিছুক্ষণ পরে আবার চেষ্টা করুন।',
  'auth/popup-closed-by-user': 'Google সাইন-ইন উইন্ডো বন্ধ হয়ে গেছে।',
  'auth/cancelled-popup-request': 'Google সাইন-ইন বাতিল হয়েছে।',
  'auth/popup-blocked': 'ব্রাউজার পপ-আপ আটকে দিয়েছে—আবার চেষ্টা করুন।',
  'auth/unauthorized-domain': 'এই ডোমেইন Firebase Console → Authentication → Settings → Authorized domains-এ যোগ করুন।',
  'auth/operation-not-allowed': 'Firebase Console-এ Email/Password (বা Google) প্রোভাইডার চালু করুন।',
  'auth/network-request-failed': 'ইন্টারনেট সংযোগে সমস্যা হচ্ছে।',
}

export function authError(e) {
  const code = e?.code || ''
  return AUTH_ERRORS[code] || e?.message || 'সমস্যা হয়েছে, আবার চেষ্টা করুন।'
}

/* ---------------- profile bootstrap ---------------- */

function autoUsername(fbUser, extra = {}) {
  const source = extra.name || fbUser.displayName || (fbUser.email || '').split('@')[0] || 'player'
  const base = source.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 12) || 'player'
  const tail = String(fbUser.uid || '').replace(/[^a-zA-Z0-9]/g, '').slice(-4).toLowerCase() || 'ff'
  return `${base}_${tail}`
}

function autoReferralCode(fbUser) {
  const tail = String(fbUser.uid || '').replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase()
  return `FF${tail || 'TOUR'}`
}

async function ensureProfile(fbUser, extra = {}) {
  const uid = fbUser.uid
  const ref = doc(db, 'users', uid)
  const snap = await getDoc(ref)
  const username = autoUsername(fbUser, extra)
  const base = {
    displayName: extra.name || fbUser.displayName || (fbUser.email || '').split('@')[0],
    email: fbUser.email || '',
    photoURL: fbUser.photoURL || '',
    provider: fbUser.providerData?.[0]?.providerId || 'password',
    updatedAt: serverTimestamp(),
  }
  if (!snap.exists()) {
    await setDoc(ref, {
      ...base,
      uid,
      username,
      referralCode: autoReferralCode(fbUser),
      ffName: extra.ffName || '',
      ign: extra.ffName || '',
      ffUid: extra.ffUid || '',
      phone: extra.phone || '',
      balance: 0,
      role: 'player',
      createdAt: serverTimestamp(),
    }, { merge: true })
  } else {
    await setDoc(ref, base, { merge: true })
  }
  return {
    uid,
    username: snap.exists() ? (snap.data()?.username || username) : username,
    referralCode: snap.exists() ? (snap.data()?.referralCode || autoReferralCode(fbUser)) : autoReferralCode(fbUser),
    name: base.displayName,
    email: fbUser.email || '',
    photoURL: fbUser.photoURL || '',
    provider: base.provider,
  }
}

function finish(session) {
  saveSession(session)
  return session
}

/* ---------------- email / password ---------------- */

export async function signUpEmail({ name, email, password, ffName, ffUid, phone }) {
  if (!name?.trim()) throw new Error('আপনার নাম দিন।')
  if (!email?.trim()) throw new Error('ইমেইল দিন।')
  if (!password || password.length < 6) throw new Error('পাসওয়ার্ড অন্তত ৬ অক্ষরের হতে হবে।')
  if (!ffName?.trim() || !ffUid?.trim()) throw new Error('Free Fire নাম ও UID দিন।')
  try {
    const cred = await createUserWithEmailAndPassword(auth, email.trim(), password)
    await updateProfile(cred.user, { displayName: name.trim() }).catch(() => {})
    const session = await ensureProfile(cred.user, { name: name.trim(), ffName, ffUid, phone })
    return finish(session)
  } catch (e) {
    throw new Error(authError(e))
  }
}

export async function signInEmail({ email, password }) {
  if (!email?.trim()) throw new Error('ইমেইল দিন।')
  try {
    const cred = await signInWithEmailAndPassword(auth, email.trim(), password)
    const session = await ensureProfile(cred.user)
    return finish(session)
  } catch (e) {
    throw new Error(authError(e))
  }
}

/* ---------------- google ---------------- */

function isNativeApp() {
  try { return Boolean(window.Capacitor?.isNativePlatform?.()) } catch { return false }
}

export async function signInGoogle() {
  const provider = new GoogleAuthProvider()
  provider.setCustomParameters({ prompt: 'select_account' })
  try {
    let cred
    if (isNativeApp()) {
      await signInWithRedirect(auth, provider)
      return null
    }
    try {
      cred = await signInWithPopup(auth, provider)
    } catch (popupErr) {
      if (popupErr?.code === 'auth/popup-blocked' || popupErr?.code === 'auth/operation-not-supported-in-this-environment') {
        await signInWithRedirect(auth, provider)
        return null
      }
      throw popupErr
    }
    const session = await ensureProfile(cred.user)
    return finish(session)
  } catch (e) {
    throw new Error(authError(e))
  }
}

/** Completes a Google redirect sign-in (used inside the Android app). */
export async function completeGoogleRedirect() {
  try {
    const cred = await getRedirectResult(auth)
    if (!cred?.user) return null
    return finish(await ensureProfile(cred.user))
  } catch {
    return null
  }
}

/* ---------------- legacy username login (old accounts) ---------------- */

function randomSalt() {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('')
}

async function hashPassword(password, salt) {
  const data = new TextEncoder().encode(`${salt}::${password}`)
  const buf = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('')
}

export async function legacySignUp({ name, username, phone, password, ffName, ffUid }) {
  const uname = normalizeUsername(username)
  if (!uname || uname.length < 3) throw new Error('ইউজারনেম অন্তত ৩ অক্ষরের হতে হবে।')
  if (!password || password.length < 6) throw new Error('পাসওয়ার্ড অন্তত ৬ অক্ষরের হতে হবে।')
  const ref = doc(db, LEGACY_ACCOUNTS, uname)
  const snap = await getDoc(ref)
  if (snap.exists()) throw new Error('এই ইউজারনেম আগেই নেওয়া হয়েছে।')
  const salt = randomSalt()
  const uid = 'u_' + uname
  await setDoc(ref, {
    name: name.trim(), username: uname, phone: (phone || '').trim(),
    salt, passwordHash: await hashPassword(password, salt), uid, createdAt: serverTimestamp(),
  })
  await setDoc(doc(db, 'users', uid), {
    displayName: name.trim(), phone: (phone || '').trim(), ffName: ffName.trim(),
    ffUid: ffUid.trim(), balance: 0, createdAt: serverTimestamp(),
  }, { merge: true })
  return finish({ uid, username: uname, name: name.trim() })
}

export async function legacySignIn({ username, password }) {
  const uname = normalizeUsername(username)
  if (!uname) throw new Error('ইউজারনেম দিন।')
  const snap = await getDoc(doc(db, LEGACY_ACCOUNTS, uname))
  if (!snap.exists()) throw new Error('এই ইউজারনেম দিয়ে কোনো অ্যাকাউন্ট নেই।')
  const data = snap.data()
  const hash = await hashPassword(password || '', data.salt || '')
  if (hash !== data.passwordHash) throw new Error('পাসওয়ার্ড ভুল।')
  return finish({ uid: data.uid || 'u_' + uname, username: uname, name: data.name || uname })
}
