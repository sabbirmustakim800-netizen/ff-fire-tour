import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore'
import { db } from '../firebase'

const SESSION_KEY = 'fffiretour_session'
const ACCOUNTS = 'accounts'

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

export function normalizeUsername(v) {
  return (v || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '')
}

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

export async function signUp({ name, username, phone, password, ffName, ffUid }) {
  const uname = normalizeUsername(username)
  if (!uname || uname.length < 3) throw new Error('ইউজারনেম অন্তত ৩ অক্ষরের হতে হবে (ইংরেজি অক্ষর/সংখ্যা)।')
  if (!password || password.length < 6) throw new Error('পাসওয়ার্ড অন্তত ৬ অক্ষরের হতে হবে।')
  if (!name || !name.trim()) throw new Error('আপনার নাম দিন।')
  if (!ffName || !ffUid) throw new Error('Free Fire নাম ও UID দিন।')

  const ref = doc(db, ACCOUNTS, uname)
  const snap = await getDoc(ref)
  if (snap.exists()) throw new Error('এই ইউজারনেম আগেই নেওয়া হয়েছে—অন্য নাম দিন।')

  const salt = randomSalt()
  const passwordHash = await hashPassword(password, salt)
  const uid = 'u_' + uname

  await setDoc(ref, {
    name: name.trim(),
    username: uname,
    phone: (phone || '').trim(),
    salt,
    passwordHash,
    uid,
    createdAt: serverTimestamp(),
  })

  await setDoc(doc(db, 'users', uid), {
    displayName: name.trim(),
    phone: (phone || '').trim(),
    ffName: ffName.trim(),
    ffUid: ffUid.trim(),
    balance: 0,
    createdAt: serverTimestamp(),
  }, { merge: true })

  const session = { uid, username: uname, name: name.trim() }
  saveSession(session)
  return session
}

export async function signIn({ username, password }) {
  const uname = normalizeUsername(username)
  if (!uname) throw new Error('ইউজারনেম দিন।')
  const snap = await getDoc(doc(db, ACCOUNTS, uname))
  if (!snap.exists()) throw new Error('এই ইউজারনেম দিয়ে কোনো অ্যাকাউন্ট নেই।')
  const data = snap.data()
  const hash = await hashPassword(password || '', data.salt || '')
  if (hash !== data.passwordHash) throw new Error('পাসওয়ার্ড ভুল।')
  const session = { uid: data.uid || 'u_' + uname, username: uname, name: data.name || uname }
  saveSession(session)
  return session
}
