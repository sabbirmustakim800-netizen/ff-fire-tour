import { doc, getDoc, runTransaction, serverTimestamp } from 'firebase/firestore'
import { db } from '../firebase'

/** Single document that stores the one email allowed to open the admin panel. */
export const OWNER_DOC_PATH = ['config', 'adminOwner']

export function maskEmail(email) {
  const v = String(email || '')
  const at = v.indexOf('@')
  if (at < 1) return v || '—'
  const name = v.slice(0, at)
  const domain = v.slice(at)
  const shown = name.length <= 2 ? name[0] : name.slice(0, 2)
  return `${shown}${'•'.repeat(Math.max(1, Math.min(6, name.length - shown.length)))}${domain}`
}

export async function readAdminOwner() {
  const snap = await getDoc(doc(db, ...OWNER_DOC_PATH))
  return snap.exists() ? snap.data() : null
}

/**
 * First signed-in email becomes the owner. Every later sign-in must match that
 * email, otherwise the panel stays closed.
 * Returns { ok, firstClaim, owner } or { ok:false, owner }.
 */
export async function claimOrVerifyAdmin(user) {
  const email = String(user?.email || '').toLowerCase().trim()
  if (!user?.uid || !email) throw new Error('NO_EMAIL')

  const ref = doc(db, ...OWNER_DOC_PATH)
  let result = { ok: false, owner: null }

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists()) {
      tx.set(ref, {
        uid: user.uid,
        email,
        claimedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      })
      result = { ok: true, firstClaim: true, owner: { uid: user.uid, email } }
      return
    }
    const owner = snap.data() || {}
    const ownerEmail = String(owner.email || '').toLowerCase().trim()
    result = ownerEmail === email
      ? { ok: true, firstClaim: false, owner }
      : { ok: false, owner }
  })

  return result
}

/**
 * True when the failure is a Firestore rule / network problem rather than a
 * real "you are not the owner" answer. The panel keeps the access-code door
 * open in that case, with a visible warning.
 */
export function isDatabaseBlocked(err) {
  const code = err?.code || ''
  return code === 'permission-denied' || code === 'unavailable' || code === 'failed-precondition' || !code
}
