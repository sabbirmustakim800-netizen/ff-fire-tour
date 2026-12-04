import { doc, getDoc, runTransaction, serverTimestamp, updateDoc } from 'firebase/firestore'
import { db } from '../firebase'

/**
 * Single document that stores the admin emails (owner + one more admin).
 * Shape: { uid, email, adminEmails: [ownerEmail, secondEmail?] }
 */
export const OWNER_DOC_PATH = ['config', 'adminOwner']
export const MAX_ADMINS = 2

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase()
}

export function maskEmail(email) {
  const v = String(email || '')
  const at = v.indexOf('@')
  if (at < 1) return v || '—'
  const name = v.slice(0, at)
  const domain = v.slice(at)
  const shown = name.length <= 2 ? name[0] : name.slice(0, 2)
  return `${shown}${'•'.repeat(Math.max(1, Math.min(6, name.length - shown.length)))}${domain}`
}

export function adminEmailsOf(owner) {
  if (!owner) return []
  const list = Array.isArray(owner.adminEmails) ? owner.adminEmails : []
  const emails = list.map(normalizeEmail).filter(Boolean)
  if (emails.length === 0 && owner.email) emails.push(normalizeEmail(owner.email))
  return [...new Set(emails)].slice(0, MAX_ADMINS)
}

export async function readAdminOwner() {
  const snap = await getDoc(doc(db, ...OWNER_DOC_PATH))
  return snap.exists() ? snap.data() : null
}

/**
 * First signed-in email becomes the owner. Later sign-ins must be one of the
 * two admin emails listed in adminEmails, otherwise the panel stays closed.
 * Returns { ok, firstClaim, owner } or { ok:false, owner }.
 */
export async function claimOrVerifyAdmin(user) {
  const email = normalizeEmail(user?.email)
  if (!user?.uid || !email) throw new Error('NO_EMAIL')

  const ref = doc(db, ...OWNER_DOC_PATH)
  let result = { ok: false, owner: null }

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists()) {
      tx.set(ref, {
        uid: user.uid,
        email,
        adminEmails: [email],
        claimedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      })
      result = { ok: true, firstClaim: true, owner: { uid: user.uid, email, adminEmails: [email] } }
      return
    }
    const owner = snap.data() || {}
    const allowed = adminEmailsOf(owner)
    result = allowed.includes(email)
      ? { ok: true, firstClaim: false, owner: { ...owner, adminEmails: allowed } }
      : { ok: false, owner: { ...owner, adminEmails: allowed } }
  })

  return result
}

/** Owner / first admin saves the second admin email (or clears it). */
export async function saveAdminEmails(emails, owner) {
  const ownerEmail = normalizeEmail(owner?.email)
  if (!ownerEmail) throw new Error('OWNER_EMAIL_MISSING')
  const list = [ownerEmail, ...emails.map(normalizeEmail).filter(e => e && e !== ownerEmail)]
  if (list.length > MAX_ADMINS) throw new Error('TOO_MANY_ADMINS')
  await updateDoc(doc(db, ...OWNER_DOC_PATH), { adminEmails: list, adminsUpdatedAt: serverTimestamp() })
  return list
}

/**
 * True only when the failure is a real network problem (offline), never for a
 * rules denial — a rules denial means "you are not an admin" and must keep the
 * panel closed.
 */
export function isOfflineError(err) {
  const code = err?.code || ''
  return code === 'unavailable' || code === 'network-request-failed'
}
