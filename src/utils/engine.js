import {
  collection, doc, getDocs, query, runTransaction, serverTimestamp, where,
} from 'firebase/firestore'
import { db } from '../firebase'
import { parseTime } from './helpers'

export function tournamentStartMs(t) {
  return parseTime(t?.startAt)
}

export function hasRoom(t) {
  return Boolean((t?.roomId || '').trim() && (t?.roomPassword || '').trim())
}

/**
 * A campaign whose start time has passed without a room ID + password is
 * cancelled and every joined player gets the entry fee back.
 * Safe to call from many devices: the tournament status guard plus the
 * per-registration `refunded` flag make it idempotent.
 */
export async function autoCancelIfExpired(t) {
  if (!t?.id) return false
  const status = (t.status || '').toLowerCase()
  if (status === 'cancelled' || status === 'completed') return false
  if (!t.startAt) return false
  if (hasRoom(t)) return false
  if (Date.now() < tournamentStartMs(t)) return false
  return cancelTournamentAndRefund(t, 'শুরুর আগে রুম আইডি/পাসওয়ার্ড সেট করা হয়নি')
}

export async function cancelTournamentAndRefund(t, reason = '', { force = false } = {}) {
  if (!t?.id) return false
  const tRef = doc(db, 'tournaments', t.id)

  let skip = false
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(tRef)
      const d = snap.data()
      if (!d) { skip = true; return }
      if ((d.status || '').toLowerCase() === 'cancelled') { skip = true; return }
      if (!force && hasRoom(d)) { skip = true; return }
      tx.update(tRef, {
        status: 'cancelled',
        cancelReason: reason || 'ম্যাচ বাতিল করা হয়েছে',
        cancelledAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    })
  } catch {
    return false
  }
  if (skip) return false

  const regsSnap = await getDocs(query(collection(db, 'registrations'), where('tournamentId', '==', t.id)))
  let refunded = 0
  for (const d of regsSnap.docs) {
    try {
      if (await refundRegistration(d.id)) refunded += 1
    } catch { /* keep going: one bad row must not block the rest */ }
  }
  return { cancelled: true, refunded }
}

/** Refund one registration exactly once. */
export async function refundRegistration(regId) {
  if (!regId) return false
  const regRef = doc(db, 'registrations', regId)
  let done = false

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(regRef)
    const d = snap.data()
    if (!d || d.refunded) return
    const fee = Number(d.entryFee || 0)

    if (fee > 0 && d.userId) {
      const userRef = doc(db, 'users', d.userId)
      const userSnap = await tx.get(userRef)
      const bal = Number(userSnap.data()?.balance || 0)
      tx.set(userRef, { balance: bal + fee, updatedAt: serverTimestamp() }, { merge: true })
    }

    tx.update(regRef, {
      status: 'refunded',
      refunded: true,
      refundAmount: fee,
      refundedAt: serverTimestamp(),
      adminNote: fee > 0
        ? 'ম্যাচ বাতিল হয়েছে—এন্ট্রি ফি ওয়ালেটে ফেরত দেওয়া হয়েছে।'
        : 'ম্যাচ বাতিল হয়েছে।',
    })
    done = true
  })

  return done
}

/** kills × per-kill prize, credited to the player wallet once. */
export async function payKillPrize(reg, kills, perKill) {
  const k = Math.max(0, Math.floor(Number(kills) || 0))
  const rate = Math.max(0, Number(perKill) || 0)
  const amount = k * rate
  const regRef = doc(db, 'registrations', reg.id)

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(regRef)
    const d = snap.data()
    if (!d) throw new Error('MISSING_REGISTRATION')
    if (d.refunded) throw new Error('REFUNDED')
    if (d.prizePaid) throw new Error('ALREADY_PAID')
    if (!d.userId) throw new Error('NO_USER')

    const userRef = doc(db, 'users', d.userId)
    const userSnap = await tx.get(userRef)
    const bal = Number(userSnap.data()?.balance || 0)
    if (amount > 0) tx.set(userRef, { balance: bal + amount, updatedAt: serverTimestamp() }, { merge: true })

    tx.update(regRef, {
      status: 'approved',
      kills: k,
      perKillPrize: rate,
      prizeAmount: amount,
      prizePaid: true,
      prizePaidAt: serverTimestamp(),
      reviewedAt: serverTimestamp(),
      adminNote: amount > 0
        ? `${k} কিল × ${rate}৳ = ${amount}৳ প্রাইজ পে করা হয়েছে।`
        : `${k} কিল রেকর্ড করা হয়েছে (প্রতি কিল প্রাইজ সেট করা ছিল না)।`,
    })
  })

  return amount
}
