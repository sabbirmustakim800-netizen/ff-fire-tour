import {
  collection, deleteDoc, doc, getDocs, query, runTransaction, serverTimestamp, where,
} from 'firebase/firestore'
import { db } from '../firebase'
import { parseTime } from './helpers'
import { calcRowPayout, matchRegistration } from './resultParser'

export const CHALLENGE_MIN_STAKE = 10
export const ARENA_RETENTION_HOURS = 24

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

/** Fixed winning amount for the arena winner (paid once per registration). */
export async function payWinPrize(reg, amount, place = 'Winner') {
  const amt = Math.max(0, Math.floor(Number(amount) || 0))
  const regRef = doc(db, 'registrations', reg.id)
  let paid = 0

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(regRef)
    const d = snap.data()
    if (!d) throw new Error('MISSING_REGISTRATION')
    if (d.refunded) throw new Error('REFUNDED')
    if (d.winnerPaid) throw new Error('ALREADY_PAID')
    if (!d.userId) throw new Error('NO_USER')

    if (amt > 0) {
      const userRef = doc(db, 'users', d.userId)
      const userSnap = await tx.get(userRef)
      const bal = Number(userSnap.data()?.balance || 0)
      tx.set(userRef, { balance: bal + amt, updatedAt: serverTimestamp() }, { merge: true })
    }

    tx.update(regRef, {
      isWinner: true,
      winPlace: place,
      winnerPrize: amt,
      winnerPaid: true,
      winnerPaidAt: serverTimestamp(),
      status: 'completed',
      adminNote: amt > 0
        ? `${place} — বিজয়ী প্রাইজ ${amt}৳ ওয়ালেটে যোগ হয়েছে।`
        : `${place} ঘোষণা করা হয়েছে।`,
    })
    paid = amt
  })

  return paid
}

/**
 * Instantly deletes arenas whose start time is older than the retention
 * window, together with their registrations. Called from the admin panel.
 */
export async function purgeFinishedArena(t, hours = ARENA_RETENTION_HOURS) {
  if (!t?.id) return false
  const start = tournamentStartMs(t)
  if (!start) return false
  if (Date.now() - start < hours * 3600000) return false

  try {
    const regsSnap = await getDocs(query(collection(db, 'registrations'), where('tournamentId', '==', t.id)))
    /* never delete an arena while a player still has an unpaid entry/prize */
    const unsettled = regsSnap.docs.some(d => {
      const r = d.data()
      return !r.refunded && !r.prizePaid && !r.winnerPaid && r.status !== 'rejected'
    })
    if (unsettled) return false
    for (const d of regsSnap.docs) await deleteDoc(d.ref).catch(() => {})
    await deleteDoc(doc(db, 'tournaments', t.id))
    return true
  } catch {
    return false
  }
}

/** Deletes an arena together with its registrations (admin delete button). */
export async function deleteArenaDeep(t, { refund = false } = {}) {
  if (!t?.id) return 0
  const regsSnap = await getDocs(query(collection(db, 'registrations'), where('tournamentId', '==', t.id)))
  let refunded = 0
  for (const d of regsSnap.docs) {
    if (refund) {
      try { if (await refundRegistration(d.id)) refunded += 1 } catch { /* keep going */ }
    }
    await deleteDoc(d.ref).catch(() => {})
  }
  await deleteDoc(doc(db, 'tournaments', t.id)).catch(() => {})
  return refunded
}

/* ---------------------------- random challenges ---------------------------- */

/** Holds the creator's stake and opens a challenge for others to accept. */
export async function createChallenge({ user, stake, mode }) {
  const amount = Math.max(CHALLENGE_MIN_STAKE, Math.floor(Number(stake) || 0))
  if (!user?.uid) throw new Error('NO_USER')

  const chRef = doc(collection(db, 'challenges'))
  const userRef = doc(db, 'users', user.uid)

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(userRef)
    const bal = Number(snap.data()?.balance || 0)
    if (bal < amount) throw new Error('INSUFFICIENT_BALANCE')
    tx.update(userRef, { balance: bal - amount })
    tx.set(chRef, {
      creatorId: user.uid,
      creatorName: user.name || user.username || 'Player',
      mode: mode || 'Solo',
      stake: amount,
      status: 'open',
      escrow: amount,
      createdAt: serverTimestamp(),
    })
  })

  return chRef.id
}

/** Opponent matches the stake; both stakes are held in escrow. */
export async function acceptChallenge(ch, user) {
  if (!ch?.id || !user?.uid) throw new Error('NO_USER')
  if (ch.creatorId === user.uid) throw new Error('OWN_CHALLENGE')
  const chRef = doc(db, 'challenges', ch.id)
  const userRef = doc(db, 'users', user.uid)
  const stake = Number(ch.stake || 0)

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(chRef)
    const c = snap.data()
    if (!c || c.status !== 'open') throw new Error('NOT_OPEN')
    const uSnap = await tx.get(userRef)
    const bal = Number(uSnap.data()?.balance || 0)
    if (bal < stake) throw new Error('INSUFFICIENT_BALANCE')
    tx.update(userRef, { balance: bal - stake })
    tx.update(chRef, {
      opponentId: user.uid,
      opponentName: user.name || user.username || 'Player',
      status: 'matched',
      escrow: stake * 2,
      acceptedAt: serverTimestamp(),
    })
  })

  return true
}

/** Admin declares the winner: the whole pot (2 × stake) goes to them. */
export async function settleChallenge(ch, winnerId) {
  const chRef = doc(db, 'challenges', ch.id)
  let prize = 0

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(chRef)
    const c = snap.data()
    if (!c) throw new Error('MISSING')
    if (c.status === 'finished') throw new Error('ALREADY_PAID')
    if (!c.opponentId) throw new Error('NOT_MATCHED')
    if (![c.creatorId, c.opponentId].includes(winnerId)) throw new Error('BAD_WINNER')

    const pot = Number(c.escrow || Number(c.stake || 0) * 2)
    const userRef = doc(db, 'users', winnerId)
    const uSnap = await tx.get(userRef)
    const bal = Number(uSnap.data()?.balance || 0)
    tx.set(userRef, { balance: bal + pot, updatedAt: serverTimestamp() }, { merge: true })
    tx.update(chRef, {
      status: 'finished',
      winnerId,
      prize: pot,
      finishedAt: serverTimestamp(),
    })
    prize = pot
  })

  return prize
}

/** Cancels a challenge and returns the held stakes to whoever paid them. */
export async function cancelChallenge(ch, reason = 'চ্যালেঞ্জ বাতিল হয়েছে') {
  const chRef = doc(db, 'challenges', ch.id)

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(chRef)
    const c = snap.data()
    if (!c) return
    if (c.status === 'finished' || c.status === 'cancelled') return
    const stake = Number(c.stake || 0)

    for (const uid of [c.creatorId, c.opponentId].filter(Boolean)) {
      const userRef = doc(db, 'users', uid)
      const uSnap = await tx.get(userRef)
      const bal = Number(uSnap.data()?.balance || 0)
      tx.set(userRef, { balance: bal + stake, updatedAt: serverTimestamp() }, { merge: true })
    }

    tx.update(chRef, { status: 'cancelled', cancelReason: reason, finishedAt: serverTimestamp() })
  })

  return true
}

/* ---------------------- copy-paste results -> auto payout ---------------------- */

/**
 * Pays one parsed result row exactly once.
 * The payout document id (payout_{matchId}_{registrationId}) is the idempotency
 * key, so publishing the same result text twice can never pay twice.
 */
export async function publishResultPayout({ tournament, reg, row, perKill, winPrize, payWinner = true }) {
  const matchId = tournament?.id
  if (!matchId || !reg?.id) throw new Error('MISSING_MATCH')

  const kills = Math.max(0, Math.floor(Number(row?.kills) || 0))
  const rank = row?.rank || null
  const { killAmount, bonus, total } = calcRowPayout(row, { perKill, winPrize, payWinner })

  const payoutRef = doc(db, 'payouts', `payout_${matchId}_${reg.id}`)
  const regRef = doc(db, 'registrations', reg.id)
  let outcome = 'skipped'
  let amount = 0

  await runTransaction(db, async (tx) => {
    const pSnap = await tx.get(payoutRef)
    if (pSnap.exists()) { outcome = 'already-paid'; return }

    const rSnap = await tx.get(regRef)
    const d = rSnap.data()
    if (!d) { outcome = 'missing'; return }
    if (d.refunded) { outcome = 'refunded'; return }
    if (!d.userId) { outcome = 'no-user'; return }
    if (d.prizePaid || d.winnerPaid) { outcome = 'already-paid'; return }

    const userRef = doc(db, 'users', d.userId)
    const userSnap = await tx.get(userRef)
    const bal = Number(userSnap.data()?.balance || 0)
    if (total > 0) tx.set(userRef, { balance: bal + total, updatedAt: serverTimestamp() }, { merge: true })

    tx.update(regRef, {
      status: 'completed',
      kills,
      rank,
      perKillPrize: Number(perKill) || 0,
      prizeAmount: killAmount,
      prizePaid: true,
      prizePaidAt: serverTimestamp(),
      isWinner: rank === 1,
      winPlace: rank === 1 ? 'Winner' : '',
      winnerPrize: bonus,
      winnerPaid: bonus > 0,
      winnerPaidAt: bonus > 0 ? serverTimestamp() : null,
      resultPaidAt: serverTimestamp(),
      adminNote: `রেজাল্ট থেকে অটো পে — ${kills} কিল × ${Number(perKill) || 0}৳${bonus > 0 ? ` + বিজয়ী বোনাস ${bonus}৳` : ''} = ${total}৳`,
    })

    tx.set(payoutRef, {
      matchId, uid: d.userId, registrationId: reg.id, tournamentTitle: tournament.title || '',
      kills, rank, killAmount, bonus, amount: total, status: 'paid', processedAt: serverTimestamp(),
    })

    const txRef = doc(collection(db, 'transactions'))
    tx.set(txRef, {
      uid: d.userId, type: 'match-payout', amount: total,
      previousBalance: bal, newBalance: bal + total,
      referenceId: payoutRef.id, matchId, createdAt: serverTimestamp(),
    })

    amount = total
    outcome = 'paid'
  })

  return { outcome, amount }
}

/**
 * Parses-then-pays a whole pasted result list for one arena.
 * Returns { paid, skipped, unmatched, total, rows }.
 */
export async function settleMatchResults({ tournament, rows, regs, payWinner = true }) {
  const perKill = Number(tournament?.perKillPrize || 0)
  const winPrize = Number(tournament?.winPrize || 0)
  const list = Array.isArray(regs) ? regs : []
  const results = []
  let paid = 0
  let skipped = 0
  let unmatched = 0
  let total = 0

  for (const row of rows || []) {
    const reg = matchRegistration(row, list)
    if (!reg) { unmatched += 1; results.push({ row, reg: null, outcome: 'unmatched', amount: 0 }); continue }
    try {
      const res = await publishResultPayout({ tournament, reg, row, perKill, winPrize, payWinner })
      if (res.outcome === 'paid') { paid += 1; total += res.amount }
      else if (res.outcome === 'already-paid') skipped += 1
      else skipped += 1
      results.push({ row, reg, ...res })
    } catch (err) {
      results.push({ row, reg, outcome: err?.message || 'error', amount: 0 })
      skipped += 1
    }
  }

  return { paid, skipped, unmatched, total, rows: results }
}
