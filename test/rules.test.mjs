// Firestore security-rules regression suite (multi-tenant isolation, privilege escalation,
// tamper-resistance). Run with:  npm run test:rules
// (starts the Firestore emulator via `firebase emulators:exec`; requires Java 11+).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  initializeTestEnvironment, assertSucceeds, assertFails,
} from '@firebase/rules-unit-testing';
import {
  doc, setDoc, getDoc, getDocs, updateDoc, deleteDoc, collection, query, where, serverTimestamp,
} from 'firebase/firestore';

let env;
const today = new Date().toISOString().slice(0, 10);

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-msg-rules',
    firestore: { rules: fs.readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
after(async () => { await env?.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const seed = async (p, d) => setDoc(doc(db, p), d);
    await seed('gyms/gymA', { ownerUid: 'alice', name: 'Gym A', gymCode: 'AAAAAA', plan: 'monthly', settings: {} });
    await seed('gyms/gymB', { ownerUid: 'bob', name: 'Gym B', gymCode: 'BBBBBB', plan: 'monthly', settings: {} });
    await seed('gymCodes/BBBBBB', { gymId: 'gymB', name: 'Gym B' });
    await seed('users/alice', { uid: 'alice', role: 'owner', gymId: 'gymA' });
    await seed('users/bob', { uid: 'bob', role: 'owner', gymId: 'gymB' });
    await seed('users/carol', { uid: 'carol', role: 'member', gymId: 'gymA' });
    await seed('users/dave', { uid: 'dave', role: 'trainer', gymId: 'gymA' });
    await seed('users/erin', { uid: 'erin', role: 'trainer', gymId: 'gymA' });
    await seed('users/mallory', { uid: 'mallory', role: 'member' });
    await seed('gyms/gymA/trainers/dave', { uid: 'dave', status: 'active' });
    await seed('gyms/gymA/trainers/erin', { uid: 'erin', status: 'pending' });
    await seed('members/gymA_carol', { uid: 'carol', gymId: 'gymA', name: 'Carol', status: 'active', role: 'member' });
    await seed('members/gymB_zed', { uid: 'zed', gymId: 'gymB', name: 'Zed', status: 'active', role: 'member' });
    await seed('attendance/gymB/logs/zed_old', { uid: 'zed', gymId: 'gymB', date: '2024-01-01' });
    await seed('gyms/gymA/member_codes/CAROL1', { uid: 'carol' });
  });
});

const as = (uid) => env.authenticatedContext(uid).firestore();

// ─── Privilege escalation via the users/{uid} document ────────────────────────
test('attacker cannot self-assign owner role of ANOTHER gym', async () => {
  await assertFails(setDoc(doc(as('mallory'), 'users/mallory'), { uid: 'mallory', role: 'owner', gymId: 'gymB' }, { merge: true }));
});
test('attacker cannot self-assign trainer/member of a gym without its join code', async () => {
  await assertFails(setDoc(doc(as('mallory'), 'users/mallory'), { role: 'trainer', gymId: 'gymB' }, { merge: true }));
  await assertFails(setDoc(doc(as('mallory'), 'users/mallory'), { role: 'member', gymId: 'gymB' }, { merge: true }));
  await assertFails(setDoc(doc(as('mallory'), 'users/mallory'), { role: 'member', gymId: 'gymB', joinCode: 'WRONG1' }, { merge: true }));
});
test('escalation attempt does not unlock cross-tenant reads', async () => {
  await assertFails(getDocs(query(collection(as('mallory'), 'members'), where('gymId', '==', 'gymB'))));
});
test('legit join: correct code -> user doc, then member doc (no score fields)', async () => {
  const db = as('mallory');
  await assertSucceeds(setDoc(doc(db, 'users/mallory'), { uid: 'mallory', role: 'member', gymId: 'gymB', joinCode: 'BBBBBB' }, { merge: true }));
  await assertSucceeds(setDoc(doc(db, 'members/gymB_mallory'), { uid: 'mallory', gymId: 'gymB', name: 'M', status: 'active', role: 'member', joinedAt: serverTimestamp() }));
});
test('join cannot create member doc with forged engagement score or membership fields', async () => {
  const db = as('mallory');
  await setDoc(doc(db, 'users/mallory'), { role: 'member', gymId: 'gymB', joinCode: 'BBBBBB' }, { merge: true });
  await assertFails(setDoc(doc(db, 'members/gymB_mallory'), { uid: 'mallory', gymId: 'gymB', status: 'active', engagementScore: 100 }));
  await assertFails(setDoc(doc(db, 'members/gymB_mallory'), { uid: 'mallory', gymId: 'gymB', status: 'active', membershipEndDate: new Date('2099-01-01') }));
});
test('cannot create a member doc in a gym you do not belong to / with mismatched id', async () => {
  await assertFails(setDoc(doc(as('mallory'), 'members/gymB_mallory'), { uid: 'mallory', gymId: 'gymB', status: 'active' }));
  await assertFails(setDoc(doc(as('carol'), 'members/gymA_someoneelse'), { uid: 'someoneelse', gymId: 'gymA', status: 'active' }));
  await assertFails(setDoc(doc(as('carol'), 'members/gymB_carol'), { uid: 'carol', gymId: 'gymB', status: 'active' }));
});
test('owner self-heal path still works (gym.ownerUid == uid)', async () => {
  await assertSucceeds(setDoc(doc(as('alice'), 'users/alice'), { gymId: 'gymA', role: 'owner' }, { merge: true }));
});
test('users cannot write their own subscription field', async () => {
  await assertFails(setDoc(doc(as('alice'), 'users/alice'), { subscription: { status: 'active', plan: 'yearly' } }, { merge: true }));
});

// ─── Gym document integrity ───────────────────────────────────────────────────
test('gym create must be owned by caller, free plan, no code', async () => {
  await assertSucceeds(setDoc(doc(as('mallory'), 'gyms/gymM'), { name: 'M', ownerUid: 'mallory', gymCode: null, plan: 'free', settings: {} }));
  await assertFails(setDoc(doc(as('mallory'), 'gyms/gymX'), { name: 'X', ownerUid: 'bob', gymCode: null, plan: 'free' }));
  await assertFails(setDoc(doc(as('mallory'), 'gyms/gymY'), { name: 'Y', ownerUid: 'mallory', gymCode: null, plan: 'yearly' }));
  await assertFails(setDoc(doc(as('mallory'), 'gyms/gymZ'), { name: 'Z', ownerUid: 'mallory', gymCode: 'ZZZZZZ', plan: 'free' }));
});
test('owner cannot grant themselves a plan, change code, or transfer ownership', async () => {
  const db = as('alice');
  await assertFails(updateDoc(doc(db, 'gyms/gymA'), { plan: 'yearly' }));
  await assertFails(updateDoc(doc(db, 'gyms/gymA'), { gymCode: 'HACKED' }));
  await assertFails(updateDoc(doc(db, 'gyms/gymA'), { ownerUid: 'mallory' }));
  await assertSucceeds(updateDoc(doc(db, 'gyms/gymA'), { name: 'Renamed', 'settings.useQr': true }));
});
test('owner of gym A cannot modify gym B', async () => {
  await assertFails(updateDoc(doc(as('alice'), 'gyms/gymB'), { name: 'pwned' }));
});

// ─── Members ──────────────────────────────────────────────────────────────────
test('member cannot extend own membership, change status, trainer, or gym', async () => {
  const ref = doc(as('carol'), 'members/gymA_carol');
  await assertFails(updateDoc(ref, { membershipEndDate: new Date('2099-01-01') }));
  await assertFails(updateDoc(ref, { status: 'active', membershipStatus: 'active' }));
  await assertFails(updateDoc(ref, { trainerUid: 'carol' }));
  await assertFails(updateDoc(ref, { gymId: 'gymB' }));
  await assertFails(updateDoc(ref, { engagementScore: 100 }));
  await assertSucceeds(updateDoc(ref, { lastActiveAt: serverTimestamp() }));
});
test('owner can manage members of own gym only; cannot touch protected score fields', async () => {
  await assertSucceeds(updateDoc(doc(as('alice'), 'members/gymA_carol'), { membershipStatus: 'active', coachingNotes: 'x' }));
  await assertFails(updateDoc(doc(as('alice'), 'members/gymA_carol'), { engagementScore: 100 }));
  await assertFails(updateDoc(doc(as('alice'), 'members/gymB_zed'), { name: 'x' }));
  await assertFails(deleteDoc(doc(as('alice'), 'members/gymB_zed')));
});
test('member of gym A cannot read gym B members or attendance', async () => {
  await assertFails(getDoc(doc(as('carol'), 'members/gymB_zed')));
  await assertFails(getDoc(doc(as('carol'), 'attendance/gymB/logs/zed_old')));
});

// ─── Trainers ─────────────────────────────────────────────────────────────────
test('pending trainer has no staff access; active trainer does', async () => {
  await assertFails(getDoc(doc(as('erin'), 'attendance/gymA/logs/none')));
  await assertSucceeds(getDoc(doc(as('dave'), 'attendance/gymA/logs/none')));
  await assertFails(setDoc(doc(as('erin'), `attendance/gymA/logs/carol_${today}`), { uid: 'carol', gymId: 'gymA', date: today, checkedInAt: serverTimestamp(), manual: true, recordedBy: 'erin' }));
});
test('trainer cannot self-approve; application must be pending', async () => {
  await assertFails(updateDoc(doc(as('erin'), 'gyms/gymA/trainers/erin'), { status: 'active' }));
  await assertFails(setDoc(doc(as('mallory'), 'gyms/gymB/trainers/mallory'), { uid: 'mallory', status: 'active' }));
  await assertFails(setDoc(doc(as('mallory'), 'gyms/gymB/trainers/mallory'), { uid: 'mallory', status: 'pending' })); // no trainer binding yet
});
test('trainer application flow: code -> user doc -> pending trainer doc', async () => {
  const db = as('mallory');
  await assertSucceeds(setDoc(doc(db, 'users/mallory'), { role: 'trainer', gymId: 'gymB', joinCode: 'BBBBBB' }, { merge: true }));
  await assertSucceeds(setDoc(doc(db, 'gyms/gymB/trainers/mallory'), { uid: 'mallory', status: 'pending', appliedAt: serverTimestamp() }));
  await assertFails(getDocs(query(collection(db, 'members'), where('gymId', '==', 'gymB'))));
});
test('active trainer may only assign themselves to unassigned members', async () => {
  await assertSucceeds(updateDoc(doc(as('dave'), 'members/gymA_carol'), { trainerUid: 'dave', trainerAssignedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(as('dave'), 'members/gymA_carol'), { trainerUid: 'someoneelse' }));
  await assertFails(updateDoc(doc(as('dave'), 'members/gymA_carol'), { status: 'inactive' }));
});

// ─── Attendance ───────────────────────────────────────────────────────────────
test('member check-in: own uid, server time, deterministic id, once per day', async () => {
  const db = as('carol');
  const log = { uid: 'carol', gymId: 'gymA', date: today, checkedInAt: serverTimestamp() };
  await assertSucceeds(setDoc(doc(db, `attendance/gymA/logs/carol_${today}`), log));
  await assertFails(setDoc(doc(db, `attendance/gymA/logs/carol_${today}`), log)); // duplicate -> update denied
});
test('member cannot forge attendance: other uid, backdated, client clock, random id, other gym', async () => {
  const db = as('carol');
  await assertFails(setDoc(doc(db, `attendance/gymA/logs/someone_${today}`), { uid: 'someone', gymId: 'gymA', date: today, checkedInAt: serverTimestamp() }));
  await assertFails(setDoc(doc(db, 'attendance/gymA/logs/carol_2020-01-01'), { uid: 'carol', gymId: 'gymA', date: '2020-01-01', checkedInAt: serverTimestamp() }));
  await assertFails(setDoc(doc(db, `attendance/gymA/logs/carol_${today}`), { uid: 'carol', gymId: 'gymA', date: today, checkedInAt: new Date('2020-01-01') }));
  await assertFails(setDoc(doc(db, 'attendance/gymA/logs/randomid'), { uid: 'carol', gymId: 'gymA', date: today, checkedInAt: serverTimestamp() }));
  await assertFails(setDoc(doc(db, `attendance/gymB/logs/carol_${today}`), { uid: 'carol', gymId: 'gymB', date: today, checkedInAt: serverTimestamp() }));
});
test('owner manual check-in works for own gym members', async () => {
  await assertSucceeds(setDoc(doc(as('alice'), `attendance/gymA/logs/carol_${today}`), { uid: 'carol', gymId: 'gymA', name: 'Carol', date: today, checkedInAt: serverTimestamp(), manual: true, recordedBy: 'alice' }));
});

// ─── Activity / engagement inputs ─────────────────────────────────────────────
test('activity events: must match type points, own uid, server time, deterministic id', async () => {
  const db = as('carol');
  const ev = (o = {}) => ({ uid: 'carol', gymId: 'gymA', type: 'workout', points: 10, timestamp: serverTimestamp(), dateKey: today, ...o });
  await assertSucceeds(setDoc(doc(db, `activityLogs/gymA/events/workout_carol_${today}`), ev()));
  await assertFails(setDoc(doc(db, `activityLogs/gymA/events/workout_carol_${today}x`), ev({ points: 10 })));          // id must be exactly type_uid_today
  await assertFails(setDoc(doc(db, 'activityLogs/gymA/events/spam_1'), ev()));                                         // random id => unlimited spam
  await assertFails(setDoc(doc(db, `activityLogs/gymA/events/diet_carol_${today}`), ev({ type: 'diet', points: 10 }))); // wrong points
  await assertFails(setDoc(doc(db, `activityLogs/gymA/events/checkin_zed_${today}`), ev({ uid: 'zed', type: 'checkin', points: 3 }))); // someone else
  await assertFails(setDoc(doc(db, 'activityLogs/gymB/events/workout_carol_' + today), ev({ gymId: 'gymB' })));        // other tenant
});

// ─── Member codes & misc collections ──────────────────────────────────────────
test('member code can only be created for yourself, and not read by other members', async () => {
  await assertFails(setDoc(doc(as('carol'), 'gyms/gymA/member_codes/CAROL1'), { uid: 'eve' })); // overwrite hijack
  await assertFails(setDoc(doc(as('carol'), 'gyms/gymA/member_codes/ZZZZZZ'), { uid: 'carol' }));
  await assertSucceeds(setDoc(doc(as('carol'), 'gyms/gymA/member_codes/CAROL1'), { uid: 'carol' }, { merge: true }).catch(() => { throw new Error('own code write should pass'); }));
});
test('users can manage their own notification prefs; others cannot', async () => {
  await assertSucceeds(setDoc(doc(as('carol'), 'users/carol/notifPrefs/member'), { promotional: false }));
  await assertFails(setDoc(doc(as('mallory'), 'users/carol/notifPrefs/member'), { promotional: true }));
});
test('server-only collections are locked', async () => {
  await assertFails(setDoc(doc(as('alice'), 'idempotency/x'), { a: 1 }));
  await assertFails(setDoc(doc(as('alice'), 'paymentOrders/x'), { a: 1 }));
  await assertFails(setDoc(doc(as('alice'), 'notifDelivery/gymA/logs/x'), { a: 1 }));
});

// ─── Phase 2: Gym read isolation, gymCodes, verified check-in, payments ledger ──
test('non-members cannot read another gym doc; owner self-heal query still works', async () => {
  await assertFails(getDoc(doc(as('mallory'), 'gyms/gymB')));
  await assertFails(getDoc(doc(as('carol'), 'gyms/gymB')));
  await assertSucceeds(getDocs(query(collection(as('alice'), 'gyms'), where('ownerUid', '==', 'alice'))));
});
test('gymCodes allows single get, forbids list, owner-only write for own code', async () => {
  await assertSucceeds(getDoc(doc(as('mallory'), 'gymCodes/BBBBBB')));
  await assertFails(getDocs(collection(as('mallory'), 'gymCodes')));
  await assertSucceeds(setDoc(doc(as('alice'), 'gymCodes/AAAAAA'), { gymId: 'gymA', name: 'Gym A' }));
  await assertFails(setDoc(doc(as('alice'), 'gymCodes/BBBBBB'), { gymId: 'gymB', name: 'Hijack' }));
  await assertFails(setDoc(doc(as('alice'), 'gymCodes/WRONG1'), { gymId: 'gymA', name: 'Gym A' }));
});
test('when QR or GPS is enabled, direct member check-in is denied while staff manual check-in works', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await updateDoc(doc(ctx.firestore(), 'gyms/gymA'), { 'settings.useQr': true });
  });
  await assertFails(setDoc(doc(as('carol'), `attendance/gymA/logs/carol_${today}`), {
    uid: 'carol', gymId: 'gymA', date: today, checkedInAt: serverTimestamp(),
  }));
  await assertSucceeds(setDoc(doc(as('alice'), `attendance/gymA/logs/carol_${today}`), {
    uid: 'carol', gymId: 'gymA', name: 'Carol', date: today, checkedInAt: serverTimestamp(), manual: true, recordedBy: 'alice',
  }));
});
test('payments ledger is owner-only create/read and strictly immutable', async () => {
  const pay = { gymId: 'gymA', amount: 1500, date: today, memberUid: 'carol', createdAt: serverTimestamp() };
  await assertSucceeds(setDoc(doc(as('alice'), 'gyms/gymA/payments/p1'), pay));
  await assertSucceeds(getDoc(doc(as('alice'), 'gyms/gymA/payments/p1')));
  await assertFails(updateDoc(doc(as('alice'), 'gyms/gymA/payments/p1'), { amount: 1 }));
  await assertFails(deleteDoc(doc(as('alice'), 'gyms/gymA/payments/p1')));
  await assertFails(getDoc(doc(as('carol'), 'gyms/gymA/payments/p1')));
  await assertFails(setDoc(doc(as('bob'), 'gyms/gymA/payments/p2'), pay));
});

// ─── Phase 3: Member cloud sync & store orders ────────────────────────────────
test('memberData cloud sync allows self read/write only and blocks cross-user access', async () => {
  await assertSucceeds(setDoc(doc(as('carol'), 'users/carol/memberData/state'), { dietGoal: { kcal: 2200 }, updatedAt: serverTimestamp() }));
  await assertSucceeds(getDoc(doc(as('carol'), 'users/carol/memberData/state')));
  await assertFails(getDoc(doc(as('mallory'), 'users/carol/memberData/state')));
  await assertFails(setDoc(doc(as('mallory'), 'users/carol/memberData/state'), { hacked: true }));
  await assertFails(getDoc(doc(as('alice'), 'users/carol/memberData/state')));
});

test('store_orders enforces member-owned pending creation, owner-only fulfillment, and tenant isolation', async () => {
  const validOrder = (o = {}) => ({
    gymId: 'gymA',
    memberUid: 'carol',
    memberName: 'Carol',
    productId: 'prod1',
    productName: 'Whey Protein',
    price: 2499,
    quantity: 2,
    totalAmount: 4998,
    paymentMethod: 'qr',
    status: 'pending',
    createdAt: serverTimestamp(),
    ...o,
  });

  // Member creates own pending order
  await assertSucceeds(setDoc(doc(as('carol'), 'gyms/gymA/store_orders/ord1'), validOrder()));
  await assertSucceeds(getDoc(doc(as('carol'), 'gyms/gymA/store_orders/ord1')));

  // Denied invalid creates: fulfilled status, negative price, qty > 20, wrong memberUid, cross-tenant
  await assertFails(setDoc(doc(as('carol'), 'gyms/gymA/store_orders/ordBadStatus'), validOrder({ status: 'fulfilled' })));
  await assertFails(setDoc(doc(as('carol'), 'gyms/gymA/store_orders/ordNegPrice'), validOrder({ price: -10 })));
  await assertFails(setDoc(doc(as('carol'), 'gyms/gymA/store_orders/ordBigQty'), validOrder({ quantity: 25 })));
  await assertFails(setDoc(doc(as('carol'), 'gyms/gymA/store_orders/ordImpersonate'), validOrder({ memberUid: 'mallory' })));
  await assertFails(setDoc(doc(as('carol'), 'gyms/gymB/store_orders/ordCrossGym'), validOrder({ gymId: 'gymB' })));

  // Cross-member read denied
  await assertFails(getDoc(doc(as('mallory'), 'gyms/gymA/store_orders/ord1')));
  await assertFails(getDoc(doc(as('bob'), 'gyms/gymA/store_orders/ord1')));

  // Owner reads & updates status to fulfilled; cannot delete; member cannot update status
  await assertSucceeds(getDoc(doc(as('alice'), 'gyms/gymA/store_orders/ord1')));
  await assertFails(updateDoc(doc(as('carol'), 'gyms/gymA/store_orders/ord1'), { status: 'fulfilled' }));
  await assertSucceeds(updateDoc(doc(as('alice'), 'gyms/gymA/store_orders/ord1'), { status: 'fulfilled', paidAt: serverTimestamp(), fulfilledAt: serverTimestamp(), updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(as('alice'), 'gyms/gymA/store_orders/ord1'), { price: 1 }));
  await assertFails(deleteDoc(doc(as('alice'), 'gyms/gymA/store_orders/ord1')));
});
