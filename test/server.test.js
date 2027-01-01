// Automated security & reliability regression suite for server.js
// Run with: node --test test/server.test.js (also part of npm run test:unit)
'use strict';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createApp, PLANS } = require('../server.js');

const KEY_SECRET = 'test_rzp_key_secret_123456';
const WEBHOOK_SECRET = 'test_rzp_webhook_secret_654321';
const OR_KEY = 'test_openrouter_key';
const GYM_ID = 'gymAbc1234567890'; // matches /^[A-Za-z0-9]{10,40}$/
const OWNER_UID = 'owner_alice';
const OTHER_UID = 'attacker_mallory';

function sign(secret, payload) {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

function makeFakeDb(initialDocs = {}) {
  const store = new Map();
  for (const [k, v] of Object.entries(initialDocs)) {
    store.set(k, structuredClone(v));
  }

  const getPath = (path) => {
    const val = store.get(path);
    return {
      exists: val !== undefined,
      id: path.split('/').pop(),
      data: () => (val === undefined ? undefined : structuredClone(val)),
    };
  };

  const applyMerge = (target, patch) => {
    const out = structuredClone(target || {});
    for (const [k, v] of Object.entries(patch)) {
      if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object') {
        out[k] = applyMerge(out[k], v);
      } else {
        out[k] = structuredClone(v);
      }
    }
    return out;
  };

  const docRef = (path) => ({
    path,
    async get() { return getPath(path); },
    async set(data, opts) {
      if (opts?.merge) {
        store.set(path, applyMerge(store.get(path), data));
      } else {
        store.set(path, structuredClone(data));
      }
    },
    async update(patch) {
      if (!store.has(path)) throw new Error(`Doc not found: ${path}`);
      store.set(path, applyMerge(store.get(path), patch));
    },
    async delete() {
      store.delete(path);
    },
  });

  const db = {
    _store: store,
    doc: docRef,
    collection(name) {
      const filters = [];
      let max = Infinity;
      const q = {
        async add(data) {
          const id = `auto_${Math.random().toString(36).slice(2, 10)}`;
          const path = `${name}/${id}`;
          store.set(path, structuredClone(data));
          return { id, path };
        },
        where(field, op, value) {
          filters.push({ field, op, value });
          return q;
        },
        limit(n) {
          max = n;
          return q;
        },
        async get() {
          const prefix = name + '/';
          const docs = [];
          for (const [k, v] of store.entries()) {
            if (!k.startsWith(prefix)) continue;
            if (k.slice(prefix.length).includes('/')) continue;
            const match = filters.every(f => f.op === '==' && v[f.field] === f.value);
            if (match) {
              docs.push({ id: k.slice(prefix.length), data: () => structuredClone(v) });
              if (docs.length >= max) break;
            }
          }
          return { empty: docs.length === 0, docs };
        },
      };
      return q;
    },
    async runTransaction(fn) {
      const staged = [];
      const txn = {
        async get(ref) { return getPath(ref.path); },
        set(ref, data, opts) { staged.push(() => ref.set(data, opts)); },
        update(ref, patch) { staged.push(() => ref.update(patch)); },
      };
      const result = await fn(txn);
      for (const op of staged) await op();
      return result;
    },
  };

  return db;
}

async function withServer(opts, fn) {
  const app = createApp(opts);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

let db;
let orderCounter;
let lastOrderOpts;
let nowMs;

beforeEach(() => {
  nowMs = 1_700_000_000_000;
  orderCounter = 0;
  lastOrderOpts = null;
  db = makeFakeDb({
    [`gyms/${GYM_ID}`]: { name: 'Alpha Gym', ownerUid: OWNER_UID, plan: 'free', gymCode: null },
    [`users/${OWNER_UID}`]: { uid: OWNER_UID, role: 'owner', gymId: GYM_ID },
    [`users/${OTHER_UID}`]: { uid: OTHER_UID, role: 'member' },
  });
});

const defaultDeps = (overrides = {}) => ({
  db,
  verifyIdToken: async (tok) => {
    if (tok === 'owner-token') return { uid: OWNER_UID };
    if (tok === 'other-token') return { uid: OTHER_UID };
    throw new Error('Invalid token');
  },
  razorpay: {
    orders: {
      async create(opts) {
        lastOrderOpts = opts;
        orderCounter += 1;
        return { id: `order_test_${orderCounter}`, amount: opts.amount };
      },
    },
  },
  env: {
    RAZORPAY_KEY_ID: 'rzp_test_id',
    RAZORPAY_KEY_SECRET: KEY_SECRET,
    RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
    OR_KEY,
  },
  now: () => nowMs,
  fetchFn: async () => ({
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content: '{"ok":true}' } }] }),
    text: async () => '',
  }),
  ...overrides,
});

test('server pricing matches UI plan pricing (annual-only ₹5,999)', () => {
  assert.equal(PLANS.yearly.amount, 599900);
  assert.equal(PLANS.yearly.days, 365);
  assert.equal(PLANS.monthly, undefined);
  assert.equal(PLANS.trial, undefined);
});

test('unauthenticated requests to protected endpoints return 401', async () => {
  await withServer(defaultDeps(), async (base) => {
    for (const path of ['/api/create-order', '/api/verify-payment', '/api/ai/chat']) {
      const r = await fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(r.status, 401, `${path} should reject missing Bearer token`);
    }
    const badTok = await fetch(`${base}/api/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer forged' },
      body: JSON.stringify({ plan: 'monthly', gymId: GYM_ID }),
    });
    assert.equal(badTok.status, 401);
  });
});

test('/api/create-order validates ownership, plan, gymId, and ignores client amount', async () => {
  await withServer(defaultDeps(), async (base) => {
    // Non-owner rejected
    const rNonOwner = await fetch(`${base}/api/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer other-token' },
      body: JSON.stringify({ plan: 'yearly', gymId: GYM_ID }),
    });
    assert.equal(rNonOwner.status, 403);

    // Removed plans (monthly & trial) rejected
    for (const removed of ['monthly', 'trial', 'enterprise_free']) {
      const rBadPlan = await fetch(`${base}/api/create-order`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
        body: JSON.stringify({ plan: removed, gymId: GYM_ID }),
      });
      assert.equal(rBadPlan.status, 400, `Expected 400 for removed/invalid plan "${removed}"`);
    }

    // Invalid gymId rejected
    const rBadGym = await fetch(`${base}/api/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({ plan: 'yearly', gymId: '../bad' }),
    });
    assert.equal(rBadGym.status, 400);

    // Valid order ignores client-supplied amount and returns both orderId & order_id
    const rOk = await fetch(`${base}/api/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({ plan: 'yearly', gymId: GYM_ID, amount: 100 }),
    });
    assert.equal(rOk.status, 200);
    const body = await rOk.json();
    assert.equal(body.amount, PLANS.yearly.amount);
    assert.equal(body.currency, 'INR');
    assert.equal(body.order_id, body.orderId);
    assert.equal(lastOrderOpts.amount, PLANS.yearly.amount);
    const saved = (await db.doc(`paymentOrders/${body.orderId}`).get()).data();
    assert.equal(saved.uid, OWNER_UID);
    assert.equal(saved.plan, 'yearly');
    assert.equal(saved.status, 'created');
  });
});

test('/api/create-order surfaces Razorpay API 401 and non-401 errors clearly', async () => {
  await withServer(defaultDeps({
    razorpay: {
      orders: {
        async create() {
          throw { statusCode: 401, error: { code: 'BAD_REQUEST_ERROR', description: 'Authentication failed' } };
        },
      },
    },
  }), async (base) => {
    const r = await fetch(`${base}/api/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({ plan: 'yearly', gymId: GYM_ID }),
    });
    assert.equal(r.status, 401);
    const body = await r.json();
    assert.match(body.error, /Authentication failed/);
  });

  await withServer(defaultDeps({
    razorpay: {
      orders: {
        async create() {
          throw { statusCode: 400, error: { code: 'BAD_REQUEST_ERROR', description: 'Your account is not activated for live mode' } };
        },
      },
    },
  }), async (base) => {
    const r = await fetch(`${base}/api/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({ plan: 'yearly', gymId: GYM_ID }),
    });
    assert.equal(r.status, 500);
    const body = await r.json();
    assert.match(body.error, /not activated for live mode/);
  });
});

test('/api/verify-payment rejects bad HMAC, wrong owner, ignores forged plan, and is idempotent on replay', async () => {
  await withServer(defaultDeps(), async (base) => {
    // Owner creates an annual order (server defaults to yearly)
    const rCreate = await fetch(`${base}/api/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({ plan: 'yearly', gymId: GYM_ID }),
    });
    const { orderId } = await rCreate.json();
    const paymentId = 'pay_test_1';
    const goodSig = sign(KEY_SECRET, `${orderId}|${paymentId}`);

    // Invalid HMAC rejected
    const rBadSig = await fetch(`${base}/api/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({ razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: 'deadbeef' }),
    });
    assert.equal(rBadSig.status, 400);

    // Another user cannot redeem owner's order
    const rWrongOwner = await fetch(`${base}/api/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer other-token' },
      body: JSON.stringify({ razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: goodSig }),
    });
    assert.equal(rWrongOwner.status, 403);

    // Valid redeem activates yearly plan (365 days)
    const rOk = await fetch(`${base}/api/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({
        razorpay_order_id: orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: goodSig,
      }),
    });
    assert.equal(rOk.status, 200);
    const d1 = await rOk.json();
    assert.equal(d1.success, true);
    assert.equal(d1.alreadyProcessed, false);
    assert.match(d1.gymCode, /^[A-Z0-9]{6}$/);

    const userAfter = (await db.doc(`users/${OWNER_UID}`).get()).data();
    assert.equal(userAfter.subscription.plan, 'yearly');
    const firstExpiry = userAfter.subscription.expiresAt;
    assert.equal(firstExpiry, nowMs + 365 * 86400000);

    // Replay returns alreadyProcessed without extending expiry or rotating gymCode
    nowMs += 3 * 86400000;
    const rReplay = await fetch(`${base}/api/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({ razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: goodSig }),
    });
    assert.equal(rReplay.status, 200);
    const d2 = await rReplay.json();
    assert.equal(d2.alreadyProcessed, true);
    assert.equal(d2.gymCode, d1.gymCode);
    const userReplay = (await db.doc(`users/${OWNER_UID}`).get()).data();
    assert.equal(userReplay.subscription.expiresAt, firstExpiry);
  });
});

test('renewal stacks expiry from existing active expiry and preserves gymCode', async () => {
  const existingExpiry = nowMs + 10 * 86400000;
  await db.doc(`gyms/${GYM_ID}`).update({ gymCode: 'KEEPME', plan: 'yearly', qrToken: 'join_KEEPME_1' });
  await db.doc(`users/${OWNER_UID}`).set({ subscription: { status: 'active', plan: 'yearly', expiresAt: existingExpiry } }, { merge: true });

  await withServer(defaultDeps(), async (base) => {
    const rCreate = await fetch(`${base}/api/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({ plan: 'yearly', gymId: GYM_ID }),
    });
    const { orderId } = await rCreate.json();
    const paymentId = 'pay_renew_1';
    const rVerify = await fetch(`${base}/api/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({
        razorpay_order_id: orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: sign(KEY_SECRET, `${orderId}|${paymentId}`),
      }),
    });
    assert.equal(rVerify.status, 200);
    const d = await rVerify.json();
    assert.equal(d.gymCode, 'KEEPME');
    const userAfter = (await db.doc(`users/${OWNER_UID}`).get()).data();
    assert.equal(userAfter.subscription.expiresAt, existingExpiry + 365 * 86400000);
  });
});

test('/api/razorpay-webhook verifies signature and fulfills payment.captured idempotently', async () => {
  await withServer(defaultDeps(), async (base) => {
    const rCreate = await fetch(`${base}/api/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({ plan: 'yearly', gymId: GYM_ID }),
    });
    const { orderId } = await rCreate.json();

    const payload = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_wh_1', order_id: orderId } } },
    });

    const rBad = await fetch(`${base}/api/razorpay-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': 'bad0' },
      body: payload,
    });
    assert.equal(rBad.status, 400);

    const sig = sign(WEBHOOK_SECRET, payload);
    const rOk = await fetch(`${base}/api/razorpay-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': sig },
      body: payload,
    });
    assert.equal(rOk.status, 200);

    const userAfter = (await db.doc(`users/${OWNER_UID}`).get()).data();
    assert.equal(userAfter.subscription.status, 'active');
    assert.equal(userAfter.subscription.plan, 'yearly');
    const firstExpiry = userAfter.subscription.expiresAt;

    // Duplicate webhook delivery must be a no-op
    nowMs += 5 * 86400000;
    const rDup = await fetch(`${base}/api/razorpay-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': sig },
      body: payload,
    });
    assert.equal(rDup.status, 200);
    const userDup = (await db.doc(`users/${OWNER_UID}`).get()).data();
    assert.equal(userDup.subscription.expiresAt, firstExpiry);
  });
});

test('/api/ai/chat pins model, validates length, caps max_tokens, and rate limits', async () => {
  let capturedBody = null;
  const fetchFn = async (_, init) => {
    capturedBody = JSON.parse(init.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: '{}' } }] }),
      text: async () => '',
    };
  };

  await withServer(defaultDeps({ fetchFn }), async (base) => {
    const authHeaders = { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' };

    // Disallowed model
    const rBadModel = await fetch(`${base}/api/ai/chat`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ model: 'openai/gpt-4o', messages: [{ role: 'user', content: 'hi' }] }),
    });
    assert.equal(rBadModel.status, 400);

    // Oversized message
    const rHuge = await fetch(`${base}/api/ai/chat`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        model: 'meta-llama/llama-3.3-70b-instruct:free',
        messages: [{ role: 'user', content: 'x'.repeat(8001) }],
      }),
    });
    assert.equal(rHuge.status, 400);

    // The 2 invalid requests above already consumed 2 slots of the 6/min quota (intended: stops malformed spam).
    // Next 4 valid requests succeed (cap max_tokens to 2500), and the remaining 3 hit 429.
    let statuses = [];
    for (let i = 0; i < 7; i++) {
      const r = await fetch(`${base}/api/ai/chat`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          model: 'meta-llama/llama-3.3-70b-instruct:free',
          max_tokens: 999999,
          messages: [{ role: 'user', content: 'hello' }],
        }),
      });
      statuses.push(r.status);
    }
    assert.equal(capturedBody.max_tokens, 2500);
    assert.deepEqual(statuses, [200, 200, 200, 200, 429, 429, 429]);
  });
});

test('missing server secrets fail closed with 503', async () => {
  await withServer(defaultDeps({ db: null, verifyIdToken: null, razorpay: null, env: {} }), async (base) => {
    const rOrder = await fetch(`${base}/api/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
      body: JSON.stringify({}),
    });
    assert.equal(rOrder.status, 503);

    const rWh = await fetch(`${base}/api/razorpay-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(rWh.status, 503);
  });
});

// ─── Phase 2 Endpoints: lookup, check-in, proxies, account deletion ─────────
test('POST /api/gyms/lookup returns minimal {id, name} and populates gymCodes', async () => {
  await db.doc(`gyms/${GYM_ID}`).update({ gymCode: 'FIT123', activeQrToken: { token: 'SECRET_QR' } });
  await withServer(defaultDeps(), async (base) => {
    const authHeaders = { 'Content-Type': 'application/json', Authorization: 'Bearer other-token' };
    const rBad = await fetch(`${base}/api/gyms/lookup`, { method: 'POST', headers: authHeaders, body: JSON.stringify({ code: 'BAD' }) });
    assert.equal(rBad.status, 400);

    const rMiss = await fetch(`${base}/api/gyms/lookup`, { method: 'POST', headers: authHeaders, body: JSON.stringify({ code: 'NOPE99' }) });
    assert.equal(rMiss.status, 404);

    const rOk = await fetch(`${base}/api/gyms/lookup`, { method: 'POST', headers: authHeaders, body: JSON.stringify({ code: 'fit123' }) });
    assert.equal(rOk.status, 200);
    const body = await rOk.json();
    assert.deepEqual(body, { id: GYM_ID, name: 'Alpha Gym' });
    assert.equal(body.activeQrToken, undefined);
    const idx = (await db.doc('gymCodes/FIT123').get()).data();
    assert.equal(idx.gymId, GYM_ID);
  });
});

test('POST /api/checkin enforces membership, GPS radius, QR token & expiry, and deduplicates', async () => {
  const memberUid = 'member_carol';
  await db.doc(`users/${memberUid}`).set({ uid: memberUid, role: 'member', gymId: GYM_ID });
  await db.doc(`gyms/${GYM_ID}`).update({
    settings: { useQr: true, useGps: true, latitude: 28.6139, longitude: 77.2090, gpsRadiusMeters: 150 },
    activeQrToken: { token: '654321', expiresAt: nowMs + 60000 },
  });

  await withServer(defaultDeps({
    verifyIdToken: async (tok) => {
      if (tok === 'carol-token') return { uid: memberUid };
      if (tok === 'other-token') return { uid: OTHER_UID };
      throw new Error('bad');
    },
  }), async (base) => {
    // Non-member rejected
    const rNon = await fetch(`${base}/api/checkin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer other-token' },
      body: JSON.stringify({ gymId: GYM_ID, qrToken: '654321', lat: 28.6139, lng: 77.2090 }),
    });
    assert.equal(rNon.status, 403);

    // Too far rejected
    const rFar = await fetch(`${base}/api/checkin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer carol-token' },
      body: JSON.stringify({ gymId: GYM_ID, qrToken: '654321', lat: 28.70, lng: 77.2090 }),
    });
    assert.equal(rFar.status, 400);

    // Wrong QR rejected
    const rBadQr = await fetch(`${base}/api/checkin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer carol-token' },
      body: JSON.stringify({ gymId: GYM_ID, qrToken: '000000', lat: 28.6139, lng: 77.2090 }),
    });
    assert.equal(rBadQr.status, 400);

    // Valid check-in succeeds and writes both attendance + activityLog
    const rOk = await fetch(`${base}/api/checkin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer carol-token' },
      body: JSON.stringify({ gymId: GYM_ID, qrToken: '654321', lat: 28.61395, lng: 77.20905 }),
    });
    assert.equal(rOk.status, 200);
    const d1 = await rOk.json();
    assert.equal(d1.success, true);

    // Duplicate same day returns alreadyCheckedIn
    const rDup = await fetch(`${base}/api/checkin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer carol-token' },
      body: JSON.stringify({ gymId: GYM_ID, qrToken: '654321', lat: 28.61395, lng: 77.20905 }),
    });
    assert.equal(rDup.status, 200);
    assert.equal((await rDup.json()).alreadyCheckedIn, true);
  });
});

test('GET /api/nutrition/search and /api/exercises/search require auth and cache results', async () => {
  let calls = 0;
  const fetchFn = async (url) => {
    calls += 1;
    if (url.includes('nal.usda.gov')) {
      return { ok: true, json: async () => ({ foods: [{ description: 'Chicken Breast', foodNutrients: [{ nutrientId: 1008, value: 165 }] }] }) };
    }
    return { ok: true, json: async () => ({ suggestions: [{ value: 'Bench Press', data: { category: { name: 'Chest' } } }] }) };
  };

  await withServer(defaultDeps({
    fetchFn,
    env: { ...defaultDeps().env, USDA_KEY: 'u_test', WGER_KEY: 'w_test' },
  }), async (base) => {
    assert.equal((await fetch(`${base}/api/nutrition/search?q=chicken`)).status, 401);
    const authHeaders = { Authorization: 'Bearer owner-token' };
    const r1 = await fetch(`${base}/api/nutrition/search?q=chicken`, { headers: authHeaders });
    const r2 = await fetch(`${base}/api/nutrition/search?q=chicken`, { headers: authHeaders });
    assert.equal(r1.status, 200);
    assert.equal((await r1.json()).source, 'USDA');
    assert.equal((await r2.json()).food.description, 'Chicken Breast');
    assert.equal(calls, 1); // cached second hit

    const ex = await fetch(`${base}/api/exercises/search?q=bench`, { headers: authHeaders });
    assert.equal(ex.status, 200);
    assert.equal((await ex.json()).suggestions[0].value, 'Bench Press');
    assert.equal(calls, 2);
  });
});

test('DELETE /api/account requires confirmation, blocks owner with members, and deletes member account', async () => {
  let deletedUid = null;
  await db.doc(`members/${GYM_ID}_member_carol`).set({ uid: 'member_carol', gymId: GYM_ID, name: 'Carol', email: 'c@example.com', status: 'active' });
  await db.doc('users/member_carol').set({ uid: 'member_carol', role: 'member', gymId: GYM_ID });

  await withServer(defaultDeps({
    deleteAuthUser: async (uid) => { deletedUid = uid; },
    verifyIdToken: async (tok) => {
      if (tok === 'owner-token') return { uid: OWNER_UID };
      if (tok === 'carol-token') return { uid: 'member_carol' };
      throw new Error('bad');
    },
  }), async (base) => {
    // Missing confirmation rejected
    const rNoConfirm = await fetch(`${base}/api/account`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer carol-token' },
      body: JSON.stringify({}),
    });
    assert.equal(rNoConfirm.status, 400);

    // Owner blocked while active member exists
    const rOwnerBlock = await fetch(`${base}/api/account`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({ confirm: 'DELETE' }),
    });
    assert.equal(rOwnerBlock.status, 409);

    // Member account anonymized & auth deleted
    const rMem = await fetch(`${base}/api/account`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer carol-token' },
      body: JSON.stringify({ confirm: 'DELETE' }),
    });
    assert.equal(rMem.status, 200);
    assert.equal(deletedUid, 'member_carol');
    assert.equal((await db.doc('users/member_carol').get()).exists, false);
    const mAfter = (await db.doc(`members/${GYM_ID}_member_carol`).get()).data();
    assert.equal(mAfter.status, 'deleted');
    assert.equal(mAfter.email, '');
  });
});

// ─── Free Render + FCM Push Notifications & Cron Tests ───────────────────────
const DAY_MS = 86400000;
const MORNING_IST_MS = Date.parse('2026-12-28T04:00:00.000Z'); // 09:30 IST (outside quiet hours, inside morning digest)

async function seedNotifWorld() {
  await db.doc(`users/${OWNER_UID}/devices/owner_dev`).set({
    fcmToken: 'tok_owner', notificationsEnabled: true, installationId: 'owner_dev',
  });
  await db.doc('users/mem_expiring').set({
    uid: 'mem_expiring', role: 'member', gymId: GYM_ID, name: 'Expiring Member',
    lastActiveAt: new Date(MORNING_IST_MS - 1 * DAY_MS),
  });
  await db.doc('users/mem_expiring/devices/d1').set({
    fcmToken: 'tok_expiring', notificationsEnabled: true, installationId: 'd1',
  });
  await db.doc(`members/${GYM_ID}_mem_expiring`).set({
    uid: 'mem_expiring', gymId: GYM_ID, name: 'Expiring Member', status: 'active',
    membershipPlanName: 'Monthly Gold', membershipStatus: 'active',
    membershipEndDate: new Date(MORNING_IST_MS + 2 * DAY_MS),
    lastActiveAt: new Date(MORNING_IST_MS - 1 * DAY_MS),
  });

  await db.doc('users/mem_overdue').set({
    uid: 'mem_overdue', role: 'member', gymId: GYM_ID, name: 'Overdue Member',
    lastActiveAt: new Date(MORNING_IST_MS - 10 * DAY_MS),
  });
  await db.doc('users/mem_overdue/devices/d2').set({
    fcmToken: 'tok_overdue', notificationsEnabled: true, installationId: 'd2',
  });
  await db.doc(`members/${GYM_ID}_mem_overdue`).set({
    uid: 'mem_overdue', gymId: GYM_ID, name: 'Overdue Member', status: 'active',
    membershipPlanName: 'Monthly Basic', membershipStatus: 'active',
    membershipEndDate: new Date(MORNING_IST_MS - 2 * DAY_MS),
    lastActiveAt: new Date(MORNING_IST_MS - 10 * DAY_MS),
  });

  await db.doc('users/mem_optout').set({
    uid: 'mem_optout', role: 'member', gymId: GYM_ID, name: 'Optout Member',
    lastActiveAt: new Date(MORNING_IST_MS - 1 * DAY_MS),
  });
  await db.doc('users/mem_optout/devices/d3').set({
    fcmToken: 'tok_optout', notificationsEnabled: true, installationId: 'd3',
  });
  await db.doc('users/mem_optout/notifPrefs/member').set({ promotional: false });
  await db.doc(`members/${GYM_ID}_mem_optout`).set({
    uid: 'mem_optout', gymId: GYM_ID, name: 'Optout Member', status: 'active',
    membershipPlanName: 'Yearly Pro', membershipStatus: 'active',
    membershipEndDate: new Date(MORNING_IST_MS + 60 * DAY_MS),
    lastActiveAt: new Date(MORNING_IST_MS - 1 * DAY_MS),
  });
}

test('POST /api/notifications/send-campaign enforces owner, opt-out, expiring audience, idempotency, and 3/day cap', async () => {
  await seedNotifWorld();
  nowMs = MORNING_IST_MS;
  const sentMessages = [];
  const fakeMessaging = { async send(m) { sentMessages.push(m); return 'msg_id'; } };

  await withServer(defaultDeps({ messaging: fakeMessaging }), async (base) => {
    const ownerHeaders = { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' };
    const otherHeaders = { 'Content-Type': 'application/json', Authorization: 'Bearer other-token' };

    // Non-owner blocked
    assert.equal((await fetch(`${base}/api/notifications/send-campaign`, {
      method: 'POST', headers: otherHeaders,
      body: JSON.stringify({ gymId: GYM_ID, audience: { type: 'all' }, title: 'Hi', body: 'World', route: 'home', campaignId: 'cmp_bad1' }),
    })).status, 403);

    // Campaign 1: all active (skips mem_optout)
    const r1 = await fetch(`${base}/api/notifications/send-campaign`, {
      method: 'POST', headers: ownerHeaders,
      body: JSON.stringify({ gymId: GYM_ID, audience: { type: 'all' }, title: 'Hello', body: 'Gym update', route: 'home', campaignId: 'cmp_all1' }),
    });
    assert.equal(r1.status, 200);
    const d1 = await r1.json();
    assert.equal(d1.status, 'sent');
    assert.equal(d1.successCount, 2);
    assert.equal(d1.skipCount, 1);

    // Replay same campaignId -> 409
    assert.equal((await fetch(`${base}/api/notifications/send-campaign`, {
      method: 'POST', headers: ownerHeaders,
      body: JSON.stringify({ gymId: GYM_ID, audience: { type: 'all' }, title: 'Hello', body: 'Dup', route: 'home', campaignId: 'cmp_all1' }),
    })).status, 409);

    // Campaign 2: expiring audience only targets mem_expiring + mem_overdue
    const r2 = await fetch(`${base}/api/notifications/send-campaign`, {
      method: 'POST', headers: ownerHeaders,
      body: JSON.stringify({ gymId: GYM_ID, audience: { type: 'expiring' }, title: 'Renew', body: 'Plan ending', route: 'membership', campaignId: 'cmp_exp1' }),
    });
    assert.equal(r2.status, 200);
    const d2 = await r2.json();
    assert.equal(d2.total, 2);
    assert.equal(d2.successCount, 2);

    // Campaign 3: scheduled future campaign
    const r3 = await fetch(`${base}/api/notifications/send-campaign`, {
      method: 'POST', headers: ownerHeaders,
      body: JSON.stringify({
        gymId: GYM_ID, audience: { type: 'selected', uids: ['mem_expiring'] },
        title: 'Later', body: 'Scheduled note', route: 'home', campaignId: 'cmp_sch1',
        scheduleAt: new Date(MORNING_IST_MS + 3600000).toISOString(),
      }),
    });
    assert.equal(r3.status, 200);
    assert.equal((await r3.json()).status, 'scheduled');

    // Campaign 4: hits 3/day cap -> 429
    assert.equal((await fetch(`${base}/api/notifications/send-campaign`, {
      method: 'POST', headers: ownerHeaders,
      body: JSON.stringify({ gymId: GYM_ID, audience: { type: 'all' }, title: '4th', body: 'Too many', route: 'home', campaignId: 'cmp_cap4' }),
    })).status, 429);
  });
});

test('POST /api/notifications/membership-reminder and member-joined enforce auth and deliver pushes', async () => {
  await seedNotifWorld();
  nowMs = MORNING_IST_MS;
  const sentMessages = [];
  const fakeMessaging = { async send(m) { sentMessages.push(m); return 'msg_id'; } };
  await db.doc(`users/${OTHER_UID}`).set({ uid: OTHER_UID, role: 'member', gymId: GYM_ID, name: 'Mallory' });

  await withServer(defaultDeps({ messaging: fakeMessaging }), async (base) => {
    // Non-owner cannot send membership reminders
    assert.equal((await fetch(`${base}/api/notifications/membership-reminder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer other-token' },
      body: JSON.stringify({ gymId: GYM_ID, memberUid: 'mem_expiring', type: 'reminder' }),
    })).status, 403);

    // Owner sends reminder (essential: works even for opted-out members)
    const rRem = await fetch(`${base}/api/notifications/membership-reminder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({ gymId: GYM_ID, memberUid: 'mem_optout', type: 'reminder', planName: 'Yearly Pro' }),
    });
    assert.equal(rRem.status, 200);
    const remData = await rRem.json();
    assert.equal(remData.sentCount, 1);
    assert.equal(sentMessages[0].token, 'tok_optout');

    // Member joined notifies owner once (idempotent)
    const j1 = await fetch(`${base}/api/notifications/member-joined`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer other-token' },
      body: JSON.stringify({ gymId: GYM_ID, memberName: 'Mallory' }),
    });
    const j2 = await fetch(`${base}/api/notifications/member-joined`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer other-token' },
      body: JSON.stringify({ gymId: GYM_ID, memberName: 'Mallory' }),
    });
    assert.equal((await j1.json()).sentCount, 1);
    assert.equal((await j2.json()).duplicate, true);
    assert.equal(sentMessages.filter(m => m.token === 'tok_owner').length, 1);
  });
});

test('POST /api/cron/run requires CRON_SECRET, handles expiry/reminders/scheduled campaigns/digest idempotently', async () => {
  await seedNotifWorld();
  nowMs = MORNING_IST_MS;
  const sentMessages = [];
  const fakeMessaging = { async send(m) { sentMessages.push(m); return 'msg_id'; } };

  // Seed a due scheduled campaign
  await db.doc(`gyms/${GYM_ID}/campaigns/cmp_due1`).set({
    campaignId: 'cmp_due1', gymId: GYM_ID, audience: { type: 'selected', uids: ['mem_expiring'] },
    title: 'Due Campaign', body: 'Sending from cron', route: 'home', status: 'scheduled',
    scheduleAt: new Date(MORNING_IST_MS - 60000).toISOString(), sentDate: '2026-12-28',
  });

  // Missing CRON_SECRET fails closed with 503
  await withServer(defaultDeps({ messaging: fakeMessaging }), async (base) => {
    assert.equal((await fetch(`${base}/api/cron/run`, { method: 'POST' })).status, 503);
  });

  await withServer(defaultDeps({
    messaging: fakeMessaging,
    env: { ...defaultDeps().env, CRON_SECRET: 'super_secret_cron_key' },
  }), async (base) => {
    // Bad secret rejected with 401
    assert.equal((await fetch(`${base}/api/cron/run`, {
      method: 'POST', headers: { Authorization: 'Bearer wrong' },
    })).status, 401);

    // First run executes all 4 jobs
    const r1 = await fetch(`${base}/api/cron/run`, {
      method: 'POST', headers: { Authorization: 'Bearer super_secret_cron_key' },
    });
    assert.equal(r1.status, 200);
    const s1 = await r1.json();
    assert.equal(s1.expiredMarked, 1);
    assert.equal(s1.expiryRemindersSent, 1);
    assert.equal(s1.campaignsDispatched, 1);
    assert.equal(s1.inactivitySent, 1);
    assert.equal(s1.digestsSent, 1);

    // Overdue member marked expired in DB
    assert.equal((await db.doc(`members/${GYM_ID}_mem_overdue`).get()).data().membershipStatus, 'expired');

    // Second run is completely idempotent (zero duplicate pushes)
    const countAfterFirst = sentMessages.length;
    const r2 = await fetch(`${base}/api/cron/run`, {
      method: 'POST', headers: { Authorization: 'Bearer super_secret_cron_key' },
    });
    assert.equal(r2.status, 200);
    const s2 = await r2.json();
    assert.equal(s2.expiredMarked, 0);
    assert.equal(s2.expiryRemindersSent, 0);
    assert.equal(s2.campaignsDispatched, 0);
    assert.equal(s2.inactivitySent, 0);
    assert.equal(s2.digestsSent, 0);
    assert.equal(sentMessages.length, countAfterFirst);
  });
});

// ─── WhatsApp Integration, Walk-in QR, Owner Bot, Payment Link & Win-Back ────
test('Walk-in QR flow registers pending_payment member and notifies owner with name, amount, and plan', async () => {
  nowMs = MORNING_IST_MS;
  await db.doc(`gyms/${GYM_ID}`).set({
    name: 'Iron Pulse Fitness', ownerUid: OWNER_UID, plan: 'monthly', gymCode: 'IRON99',
    settings: { ownerWhatsAppPhone: '9876543210', upiId: 'ironpulse@upi' },
  });
  await db.doc(`gymCodes/IRON99`).set({ gymId: GYM_ID, name: 'Iron Pulse Fitness' });
  await db.doc(`gyms/${GYM_ID}/membership_plans/plan_m1`).set({
    name: 'Monthly Gold', price: 1500, durationDays: 30, isActive: true,
  });
  await db.doc(`users/${OWNER_UID}/devices/owner_dev`).set({
    fcmToken: 'tok_owner', notificationsEnabled: true, installationId: 'owner_dev',
  });

  const waCalls = [];
  const sentPushes = [];
  const fakeMessaging = { async send(m) { sentPushes.push(m); return 'msg_ok'; } };
  const fetchFn = async (url, opts) => {
    if (url.includes('graph.facebook.com')) {
      waCalls.push(JSON.parse(opts.body));
      return { ok: true, json: async () => ({ messages: [{ id: 'wamid.1' }] }) };
    }
    return { ok: true, json: async () => ({}) };
  };

  await withServer(defaultDeps({
    messaging: fakeMessaging,
    fetchFn,
    env: { ...defaultDeps().env, WA_PHONE_NUMBER_ID: '12345', WA_ACCESS_TOKEN: 'wa_tok' },
  }), async (base) => {
    // Public lookup
    const gRes = await fetch(`${base}/api/public/gym/iron99`);
    assert.equal(gRes.status, 200);
    const gData = await gRes.json();
    assert.equal(gData.plans[0].price, 1500);
    assert.equal(gData.upiId, 'ironpulse@upi');

    // Walk-in register
    const rReg = await fetch(`${base}/api/public/walkin-register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'IRON99', name: 'Rahul Sharma', phone: '9988776655', planId: 'plan_m1', startDate: '2026-12-28' }),
    });
    assert.equal(rReg.status, 200);
    const reg = await rReg.json();
    assert.equal(reg.amount, 1500);
    assert.equal(reg.planName, 'Monthly Gold');
    assert.ok(reg.ownerWhatsAppLink.includes('wa.me/919876543210'));
    assert.equal((await db.doc(`members/${reg.memberDocId}`).get()).data().membershipStatus, 'pending_payment');
    // Welcome WA message went to member
    assert.equal(waCalls.length, 1);
    assert.equal(waCalls[0].to, '919988776655');

    // Bad receiptToken rejected
    assert.equal((await fetch(`${base}/api/public/walkin-paid-notify`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gymId: GYM_ID, memberDocId: reg.memberDocId, receiptToken: 'wrong' }),
    })).status, 403);

    // Valid paid notify sends WhatsApp + FCM to owner with Name, Amount, Plan
    const rPaid = await fetch(`${base}/api/public/walkin-paid-notify`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gymId: GYM_ID, memberDocId: reg.memberDocId, receiptToken: reg.receiptToken, paymentRef: 'UTR123456' }),
    });
    assert.equal(rPaid.status, 200);
    const paidRes = await rPaid.json();
    assert.equal(paidRes.ownerNotifiedWhatsApp, true);
    assert.equal(paidRes.ownerNotifiedPush, true);
    assert.equal(waCalls.length, 2);
    assert.equal(waCalls[1].to, '919876543210');
    assert.ok(waCalls[1].text.body.includes('Rahul Sharma'));
    assert.ok(waCalls[1].text.body.includes('1,500'));
    assert.ok(waCalls[1].text.body.includes('Monthly Gold'));
    assert.equal(sentPushes.length, 1);

    // Duplicate notify is idempotent
    const rDup = await fetch(`${base}/api/public/walkin-paid-notify`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gymId: GYM_ID, memberDocId: reg.memberDocId, receiptToken: reg.receiptToken }),
    });
    assert.equal((await rDup.json()).duplicate, true);
    assert.equal(waCalls.length, 2);
  });
});

test('WhatsApp Bot webhook verifies token/HMAC, handles report, paid <name>, and duplicate disambiguation', async () => {
  nowMs = MORNING_IST_MS;
  await db.doc(`gyms/${GYM_ID}`).set({
    name: 'Iron Pulse', ownerUid: OWNER_UID, plan: 'monthly', gymCode: 'IRON99',
    settings: { ownerWhatsAppPhone: '919876543210' },
  });
  await db.doc(`gyms/${GYM_ID}/membership_plans/plan_m1`).set({ name: 'Monthly Gold', price: 1500, durationDays: 30, isActive: true });
  await db.doc(`members/${GYM_ID}_rahul1`).set({
    uid: 'rahul1', gymId: GYM_ID, name: 'Rahul Sharma', phone: '919988770001', status: 'active',
    membershipStatus: 'pending_payment', membershipPlanId: 'plan_m1', membershipPlanName: 'Monthly Gold', membershipPlanPrice: 1500,
    membershipEndDate: new Date(MORNING_IST_MS + 30 * DAY_MS), joinedAt: new Date(MORNING_IST_MS),
  });
  await db.doc(`members/${GYM_ID}_rahul2`).set({
    uid: 'rahul2', gymId: GYM_ID, name: 'Rahul Verma', phone: '919988770002', status: 'active',
    membershipStatus: 'expired', membershipPlanId: 'plan_m1', membershipPlanName: 'Monthly Gold', membershipPlanPrice: 1500,
    membershipEndDate: new Date(MORNING_IST_MS - 2 * DAY_MS),
  });

  const waCalls = [];
  const fetchFn = async (url, opts) => {
    if (url.includes('graph.facebook.com')) {
      waCalls.push(JSON.parse(opts.body));
      return { ok: true, json: async () => ({}) };
    }
    return { ok: true, json: async () => ({}) };
  };
  const WA_APP_SECRET = 'wa_secret_test';
  const sendWebhook = async (base, from, bodyText, secret = WA_APP_SECRET) => {
    const raw = JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ type: 'text', from, text: { body: bodyText } }] } }] }] });
    const sig = 'sha256=' + sign(secret, raw);
    return fetch(`${base}/api/whatsapp/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig },
      body: raw,
    });
  };

  await withServer(defaultDeps({
    fetchFn,
    env: { ...defaultDeps().env, WA_VERIFY_TOKEN: 'verify_123', WA_APP_SECRET, WA_PHONE_NUMBER_ID: '12345', WA_ACCESS_TOKEN: 'wa_tok' },
  }), async (base) => {
    // Verification handshake
    const vOk = await fetch(`${base}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=verify_123&hub.challenge=CHAL99`);
    assert.equal(vOk.status, 200);
    assert.equal(await vOk.text(), 'CHAL99');
    assert.equal((await fetch(`${base}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=bad&hub.challenge=X`)).status, 403);

    // Bad HMAC rejected
    assert.equal((await sendWebhook(base, '919876543210', 'report', 'wrong')).status, 400);

    // Non-owner ignored
    await sendWebhook(base, '911111111111', 'report');
    assert.equal(waCalls.length, 0);

    // Owner "report" command
    await sendWebhook(base, '919876543210', 'report');
    assert.equal(waCalls.length, 1);
    assert.ok(waCalls[0].text.body.includes('Fees pending: 2'));
    assert.ok(waCalls[0].text.body.includes('3,000'));

    // Duplicate match disambiguation
    await sendWebhook(base, '919876543210', 'paid Rahul');
    assert.equal(waCalls.length, 2);
    assert.ok(waCalls[1].text.body.includes('Multiple members match'));

    // Unique match renews & records cash payment & notifies member
    await sendWebhook(base, '919876543210', 'paid Rahul Sharma');
    assert.equal((await db.doc(`members/${GYM_ID}_rahul1`).get()).data().membershipStatus, 'active');
    assert.ok(waCalls.some(w => w.to === '919876543210' && w.text.body.includes('cash payment')));
    assert.ok(waCalls.some(w => w.to === '919988770001' && w.text.body.includes('Payment Received')));
  });
});

test('Razorpay payment_link.paid auto-renews member and notifies owner; cron sends +3d win-back reminder', async () => {
  nowMs = MORNING_IST_MS;
  await db.doc(`gyms/${GYM_ID}`).set({
    name: 'Iron Pulse', ownerUid: OWNER_UID, plan: 'monthly', gymCode: 'IRON99',
    settings: { ownerWhatsAppPhone: '919876543210' },
  });
  await db.doc(`gyms/${GYM_ID}/membership_plans/plan_m1`).set({ name: 'Monthly Gold', price: 1500, durationDays: 30, isActive: true });
  await db.doc(`members/${GYM_ID}_mem_pl`).set({
    uid: 'mem_pl', gymId: GYM_ID, name: 'Ananya', phone: '919900112233', status: 'active',
    membershipStatus: 'expired', membershipPlanId: 'plan_m1', membershipPlanName: 'Monthly Gold', membershipPlanPrice: 1500,
    membershipEndDate: new Date(MORNING_IST_MS - 3 * DAY_MS), // -3d => win-back eligible
  });
  await db.doc('users/mem_pl').set({ uid: 'mem_pl', gymId: GYM_ID, role: 'member', lastActiveAt: new Date(MORNING_IST_MS - 1 * DAY_MS) });
  await db.doc('users/mem_pl/devices/d1').set({ fcmToken: 'tok_ananya', notificationsEnabled: true, installationId: 'd1' });

  const waCalls = [];
  const sentPushes = [];
  const fakeMessaging = { async send(m) { sentPushes.push(m); return 'ok'; } };
  const fetchFn = async (url, opts) => {
    if (url.includes('graph.facebook.com')) {
      waCalls.push(JSON.parse(opts.body));
      return { ok: true, json: async () => ({}) };
    }
    return { ok: true, json: async () => ({}) };
  };

  await withServer(defaultDeps({
    messaging: fakeMessaging,
    fetchFn,
    env: { ...defaultDeps().env, CRON_SECRET: 'cron_s', WA_PHONE_NUMBER_ID: '12345', WA_ACCESS_TOKEN: 'wa_tok' },
  }), async (base) => {
    // 1. Cron sends +3d win-back reminder via both FCM and WhatsApp
    const cr = await fetch(`${base}/api/cron/run`, { method: 'POST', headers: { Authorization: 'Bearer cron_s' } });
    const cs = await cr.json();
    assert.equal(cs.winbackRemindersSent, 1);
    assert.ok(waCalls.some(w => w.to === '919900112233' && w.text.body.includes('Plan expired')));

    // 2. payment_link.paid webhook auto-renews member & notifies owner
    const plPayload = JSON.stringify({
      event: 'payment_link.paid',
      payload: {
        payment_link: {
          entity: {
            id: 'plink_test_001',
            amount_paid: 150000,
            notes: { kind: 'member_renewal', gymId: GYM_ID, memberDocId: `${GYM_ID}_mem_pl`, planId: 'plan_m1', planName: 'Monthly Gold' },
          },
        },
      },
    });
    const wh = await fetch(`${base}/api/razorpay-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': sign(WEBHOOK_SECRET, plPayload) },
      body: plPayload,
    });
    assert.equal(wh.status, 200);
    assert.equal((await db.doc(`members/${GYM_ID}_mem_pl`).get()).data().membershipStatus, 'active');
    assert.ok(waCalls.some(w => w.to === '919876543210' && w.text.body.includes('Ananya') && w.text.body.includes('1,500') && w.text.body.includes('Monthly Gold')));

    // Replay is idempotent
    const waCount = waCalls.length;
    await fetch(`${base}/api/razorpay-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': sign(WEBHOOK_SECRET, plPayload) },
      body: plPayload,
    });
    assert.equal(waCalls.length, waCount);
  });
});

test('POST /api/integrations/google-form-webhook verifies secret, creates member with code, deduplicates, and notifies owner', async () => {
  await db.doc(`gyms/${GYM_ID}`).set({
    name: 'Titan Gym', ownerUid: OWNER_UID, plan: 'monthly', gymCode: 'TITAN1',
    settings: { googleFormWebhookSecret: 'gf_secret_123', ownerWhatsAppPhone: '919876543210' },
  });
  await db.doc(`gyms/${GYM_ID}/membership_plans/plan_m`).set({ name: 'Monthly', price: 1500, durationDays: 30, isActive: true });
  await db.doc(`users/${OWNER_UID}/devices/d1`).set({ fcmToken: 'tok_owner', notificationsEnabled: true, installationId: 'd1' });

  const waCalls = [];
  const pushes = [];
  const fetchFn = async (url, opts) => {
    if (url.includes('graph.facebook.com')) {
      waCalls.push(JSON.parse(opts.body));
      return { ok: true, json: async () => ({}) };
    }
    return { ok: true, json: async () => ({}) };
  };
  const fakeMessaging = { async send(m) { pushes.push(m); return 'ok'; } };

  await withServer(defaultDeps({
    messaging: fakeMessaging,
    fetchFn,
    env: { ...defaultDeps().env, WA_PHONE_NUMBER_ID: '12345', WA_ACCESS_TOKEN: 'wa_tok' },
  }), async (base) => {
    // Missing/wrong secret -> 403
    const rBad = await fetch(`${base}/api/integrations/google-form-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gymId: GYM_ID, secret: 'wrong', name: 'Rohan', phone: '9988776655' }),
    });
    assert.equal(rBad.status, 403);

    // Valid raw Google Form headers
    const rOk = await fetch(`${base}/api/integrations/google-form-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gymId: GYM_ID,
        secret: 'gf_secret_123',
        'Member name': 'Rohan Verma',
        'WhatsApp number': '9988776655',
        'Membership plan': 'Monthly — ₹1,500',
        'Start date': '2026-12-01',
        'I agree to receive WhatsApp reminders': 'Yes',
      }),
    });
    assert.equal(rOk.status, 200);
    const d1 = await rOk.json();
    assert.equal(d1.ok, true);
    assert.equal(d1.created, true);
    assert.equal(d1.duplicate, false);
    assert.match(d1.memberCode, /^TIT-001$/);

    const saved = (await db.doc(`members/${d1.memberDocId}`).get()).data();
    assert.equal(saved.whatsappOptIn, true);
    assert.equal(saved.source, 'google_form');
    assert.equal(saved.membershipPlanName, 'Monthly');
    assert.equal(pushes.length, 1);
    assert.ok(waCalls.some(w => w.to === '919876543210' && w.text.body.includes('Rohan Verma') && w.text.body.includes('TIT-001')));

    // Duplicate submission skipped
    const rDup = await fetch(`${base}/api/integrations/google-form-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-MSG-Webhook-Secret': 'gf_secret_123' },
      body: JSON.stringify({ gymId: GYM_ID, name: 'Rohan Verma', phone: '9988776655' }),
    });
    assert.equal(rDup.status, 200);
    const d2 = await rDup.json();
    assert.equal(d2.created, false);
    assert.equal(d2.duplicate, true);
  });
});

test('POST /api/gym/:gymId/sync-csv blocks non-owner & SSRF URLs, imports rows, and deduplicates on rerun', async () => {
  await db.doc(`gyms/${GYM_ID}`).set({
    name: 'Titan Gym', ownerUid: OWNER_UID, plan: 'monthly', gymCode: 'TITAN1',
    settings: { linkedCsvUrl: 'https://docs.google.com/spreadsheets/d/demo/pub?output=csv' },
  });
  await db.doc(`gyms/${GYM_ID}/membership_plans/plan_m`).set({ name: 'Monthly', price: 1500, durationDays: 30, isActive: true });

  const sampleCsv = [
    'Timestamp,Member Name,WhatsApp Number,Email,Plan,Start Date,Consent',
    '2026-12-01 10:00,"Karan, Jr.",9876500001,karan@test.com,Monthly,01/12/2026,Yes',
    '2026-12-01 10:05,Priya Singh,9876500002,priya@test.com,Monthly,2026-12-02,No',
    '2026-12-01 10:06,Karan Duplicate,9876500001,karan2@test.com,Monthly,2026-12-02,Yes',
  ].join('\n');

  const fetchFn = async (url) => {
    if (url.includes('docs.google.com')) {
      return { ok: true, status: 200, text: async () => sampleCsv };
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  await withServer(defaultDeps({ fetchFn }), async (base) => {
    // Non-owner -> 403
    const r403 = await fetch(`${base}/api/gym/${GYM_ID}/sync-csv`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer other-token' },
      body: JSON.stringify({}),
    });
    assert.equal(r403.status, 403);

    // SSRF URLs blocked -> 400
    for (const badUrl of ['http://docs.google.com/x.csv', 'https://localhost/secret.csv', 'https://127.0.0.1/a.csv', 'https://169.254.169.254/latest/meta-data', 'https://10.0.0.1/a.csv', 'https://192.168.1.5/a.csv']) {
      const rBad = await fetch(`${base}/api/gym/${GYM_ID}/sync-csv`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
        body: JSON.stringify({ csvUrl: badUrl }),
      });
      assert.equal(rBad.status, 400, `Expected 400 for ${badUrl}`);
    }

    // Valid import (2 unique, 1 intra-file duplicate skipped)
    const r1 = await fetch(`${base}/api/gym/${GYM_ID}/sync-csv`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({}),
    });
    assert.equal(r1.status, 200);
    const s1 = await r1.json();
    assert.equal(s1.imported, 2);
    assert.equal(s1.skipped, 1);
    assert.equal(s1.totalRows, 3);

    // Verify Priya's opt-in=false parsed properly
    const allMems = (await db.collection('members').where('gymId', '==', GYM_ID).get()).docs.map(d => d.data());
    const priya = allMems.find(m => m.email === 'priya@test.com');
    assert.equal(priya.whatsappOptIn, false);
    const karan = allMems.find(m => m.email === 'karan@test.com');
    assert.equal(karan.name, 'Karan, Jr.');
    assert.equal(karan.whatsappOptIn, true);

    // Rerun skips all duplicates
    const r2 = await fetch(`${base}/api/gym/${GYM_ID}/sync-csv`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({}),
    });
    const s2 = await r2.json();
    assert.equal(s2.imported, 0);
    assert.equal(s2.skipped, 3);
  });
});

test('GET /api/gym/:gymId/export-csv enforces owner auth and neutralizes formula injection', async () => {
  await db.doc(`gyms/${GYM_ID}`).set({ name: 'Titan Gym', ownerUid: OWNER_UID, plan: 'monthly', gymCode: 'TITAN1' });
  await db.doc(`members/${GYM_ID}_m1`).set({
    uid: 'm1', gymId: GYM_ID, memberCode: 'TIT-001', name: '=SUM(A1)', phone: '919876543210',
    email: 'sum@test.com', status: 'active', membershipStatus: 'active',
    membershipPlanName: 'Monthly', membershipPlanPrice: 1500, whatsappOptIn: true, source: 'google_form',
  });

  await withServer(defaultDeps(), async (base) => {
    const r403 = await fetch(`${base}/api/gym/${GYM_ID}/export-csv`, {
      headers: { Authorization: 'Bearer other-token' },
    });
    assert.equal(r403.status, 403);

    const rOk = await fetch(`${base}/api/gym/${GYM_ID}/export-csv`, {
      headers: { Authorization: 'Bearer owner-token' },
    });
    assert.equal(rOk.status, 200);
    assert.match(rOk.headers.get('content-type') || '', /text\/csv/i);
    const csv = await rOk.text();
    assert.ok(csv.includes('Member ID,Name,Phone'));
    assert.ok(csv.includes('TIT-001'));
    assert.ok(csv.includes("'=SUM(A1)"));
    assert.ok(!csv.includes(',=SUM(A1),'));
  });
});

test('WhatsApp STOP/START updates opt-in and cron skips opted-out WhatsApp while auto-syncing CSV', async () => {
  nowMs = MORNING_IST_MS;
  await db.doc(`gyms/${GYM_ID}`).set({
    name: 'Pulse Gym', ownerUid: OWNER_UID, plan: 'monthly', gymCode: 'PULS01',
    settings: {
      csvSyncEnabled: true,
      linkedCsvUrl: 'https://docs.google.com/spreadsheets/d/auto/pub?output=csv',
    },
  });
  await db.doc(`gyms/${GYM_ID}/membership_plans/plan_m`).set({ name: 'Monthly', price: 1200, durationDays: 30, isActive: true });
  await db.doc(`members/${GYM_ID}_mem_opt`).set({
    uid: 'mem_opt', gymId: GYM_ID, name: 'Amit', phone: '919911223344', status: 'active',
    membershipStatus: 'active', membershipPlanId: 'plan_m', membershipPlanName: 'Monthly', membershipPlanPrice: 1200,
    membershipEndDate: new Date(MORNING_IST_MS + 2 * DAY_MS), // 2d left -> reminder eligible
    whatsappOptIn: true,
  });
  await db.doc('users/mem_opt').set({ uid: 'mem_opt', gymId: GYM_ID, role: 'member', lastActiveAt: new Date(MORNING_IST_MS) });
  await db.doc('users/mem_opt/devices/d1').set({ fcmToken: 'tok_amit', notificationsEnabled: true, installationId: 'd1' });

  const waCalls = [];
  const pushes = [];
  const autoCsv = 'Name,Phone,Plan\nNeha Auto,9876599999,Monthly';
  const fetchFn = async (url, opts) => {
    if (url.includes('graph.facebook.com')) {
      waCalls.push(JSON.parse(opts.body));
      return { ok: true, json: async () => ({}) };
    }
    if (url.includes('docs.google.com')) {
      return { ok: true, status: 200, text: async () => autoCsv };
    }
    return { ok: true, json: async () => ({}) };
  };
  const fakeMessaging = { async send(m) { pushes.push(m); return 'ok'; } };
  const waSecret = 'wa_app_sec_test';

  await withServer(defaultDeps({
    messaging: fakeMessaging,
    fetchFn,
    env: { ...defaultDeps().env, CRON_SECRET: 'cron_s', WA_APP_SECRET: waSecret, WA_PHONE_NUMBER_ID: '12345', WA_ACCESS_TOKEN: 'wa_tok' },
  }), async (base) => {
    // 1. Member sends STOP
    const stopBody = JSON.stringify({
      entry: [{ changes: [{ value: { messages: [{ type: 'text', from: '919911223344', text: { body: 'STOP' } }] } }] }],
    });
    const rStop = await fetch(`${base}/api/whatsapp/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + sign(waSecret, stopBody) },
      body: stopBody,
    });
    assert.equal(rStop.status, 200);
    assert.equal((await db.doc(`members/${GYM_ID}_mem_opt`).get()).data().whatsappOptIn, false);
    assert.ok(waCalls.some(w => w.to === '919911223344' && w.text.body.toLowerCase().includes('unsubscribed')));

    // 2. Cron skips WhatsApp reminder for opted-out member, still sends FCM, and auto-syncs CSV
    waCalls.length = 0;
    const cr = await fetch(`${base}/api/cron/run`, { method: 'POST', headers: { Authorization: 'Bearer cron_s' } });
    const cs = await cr.json();
    assert.equal(cs.expiryRemindersSent, 1);
    assert.equal(cs.csvSyncedMembers, 1);
    assert.equal(waCalls.length, 0);
    assert.ok(pushes.length >= 1);

    // 3. Member sends START -> re-enabled
    const startBody = JSON.stringify({
      entry: [{ changes: [{ value: { messages: [{ type: 'text', from: '919911223344', text: { body: 'START' } }] } }] }],
    });
    const rStart = await fetch(`${base}/api/whatsapp/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + sign(waSecret, startBody) },
      body: startBody,
    });
    assert.equal(rStart.status, 200);
    assert.equal((await db.doc(`members/${GYM_ID}_mem_opt`).get()).data().whatsappOptIn, true);
    assert.ok(waCalls.some(w => w.to === '919911223344' && w.text.body.toLowerCase().includes('re-enabled')));
  });
});

test('POST /api/cron/backup stores separate folders per gym and prunes each gym to max 5 files', async () => {
  nowMs = Date.parse('2026-12-29T12:00:00Z');
  const GYM_2 = 'gymBeta9876543210';
  await db.doc(`gyms/${GYM_ID}`).set({ name: 'Alpha Gym', ownerUid: OWNER_UID, plan: 'monthly' });
  await db.doc(`gyms/${GYM_2}`).set({ name: 'Beta Gym', ownerUid: OWNER_UID, plan: 'monthly' });
  await db.doc(`members/${GYM_ID}_m1`).set({ uid: 'm1', gymId: GYM_ID, name: 'A1', phone: '919876500001', status: 'active' });
  await db.doc(`members/${GYM_2}_b1`).set({ uid: 'b1', gymId: GYM_2, name: 'B1', phone: '919876500002', status: 'active' });

  // Fake GitHub Contents API store
  const ghFiles = new Map();
  // Seed 5 older backups for GYM_ID so adding a 6th triggers pruning to 5
  for (let i = 1; i <= 5; i++) {
    ghFiles.set(`backups/${GYM_ID}/backup-2026-12-01_0${i}-00-00.csv`, {
      name: `backup-2026-12-01_0${i}-00-00.csv`,
      sha: `sha_a_${i}`,
      content: Buffer.from('Name\nOld', 'utf8').toString('base64'),
    });
  }

  const fetchFn = async (url, opts = {}) => {
    const method = (opts.method || 'GET').toUpperCase();
    const m = /\/contents\/([^?]+)/.exec(url);
    const rel = m ? decodeURIComponent(m[1]) : '';
    if (method === 'GET') {
      if (ghFiles.has(rel)) {
        const f = ghFiles.get(rel);
        return { ok: true, status: 200, json: async () => ({ type: 'file', name: f.name, sha: f.sha, content: f.content }) };
      }
      const prefix = rel + '/';
      const items = [];
      for (const [k, v] of ghFiles.entries()) {
        if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
          items.push({ type: 'file', name: v.name, sha: v.sha, size: Buffer.from(v.content, 'base64').length, path: k });
        }
      }
      if (!items.length) return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => items };
    }
    if (method === 'PUT') {
      const body = JSON.parse(opts.body);
      const name = rel.split('/').pop();
      ghFiles.set(rel, { name, sha: `sha_${Math.random().toString(36).slice(2)}`, content: body.content });
      return { ok: true, status: 201, json: async () => ({}) };
    }
    if (method === 'DELETE') {
      ghFiles.delete(rel);
      return { ok: true, status: 200, json: async () => ({}) };
    }
    return { ok: false, status: 400, json: async () => ({}) };
  };

  await withServer(defaultDeps({
    fetchFn,
    env: { ...defaultDeps().env, CRON_SECRET: 'cron_s', BACKUP_GITHUB_REPO: 'owner/msg-backups', BACKUP_GITHUB_TOKEN: 'ghp_test' },
  }), async (base) => {
    const r = await fetch(`${base}/api/cron/backup`, { method: 'POST', headers: { Authorization: 'Bearer cron_s' } });
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.equal(d.ok, true);
    assert.equal(d.storageConfigured, true);
    assert.equal(d.gymsProcessed, 2);
    assert.equal(d.backedUp, 2);
    assert.equal(d.errors, 0);

    const alphaFiles = [...ghFiles.keys()].filter(k => k.startsWith(`backups/${GYM_ID}/`));
    const betaFiles = [...ghFiles.keys()].filter(k => k.startsWith(`backups/${GYM_2}/`));
    assert.equal(alphaFiles.length, 5, 'Alpha gym should be pruned strictly to 5 backups');
    assert.equal(betaFiles.length, 1, 'Beta gym should have its own separate backup folder');
    assert.ok(!ghFiles.has(`backups/${GYM_ID}/backup-2026-12-01_01-00-00.csv`), 'Oldest Alpha backup should be pruned');
  });
});

test('Anti-corruption guard blocks overwriting healthy backups on sudden member drop and alerts owner', async () => {
  await db.doc(`gyms/${GYM_ID}`).set({
    name: 'Shield Gym', ownerUid: OWNER_UID, plan: 'monthly',
    settings: { ownerWhatsAppPhone: '919876543210' },
    backupMeta: { lastHealthyCount: 4, lastStatus: 'healthy', lastFileName: 'backup-2026-12-01_01-00-00.csv' },
  });
  await db.doc(`users/${OWNER_UID}/devices/d1`).set({ fcmToken: 'tok_owner', notificationsEnabled: true, installationId: 'd1' });
  // Simulate crash/corruption: only 1 of 4 members remains!
  await db.doc(`members/${GYM_ID}_only1`).set({ uid: 'only1', gymId: GYM_ID, name: 'Survivor', phone: '919876500009', status: 'active' });

  let putCalls = 0;
  const waCalls = [];
  const pushes = [];
  const fetchFn = async (url, opts = {}) => {
    if (url.includes('graph.facebook.com')) {
      waCalls.push(JSON.parse(opts.body));
      return { ok: true, json: async () => ({}) };
    }
    if ((opts.method || 'GET').toUpperCase() === 'PUT') putCalls += 1;
    return { ok: true, status: 200, json: async () => [] };
  };
  const fakeMessaging = { async send(m) { pushes.push(m); return 'ok'; } };

  await withServer(defaultDeps({
    messaging: fakeMessaging,
    fetchFn,
    env: {
      ...defaultDeps().env,
      CRON_SECRET: 'cron_s',
      BACKUP_GITHUB_REPO: 'owner/msg-backups',
      BACKUP_GITHUB_TOKEN: 'ghp_test',
      WA_PHONE_NUMBER_ID: '12345',
      WA_ACCESS_TOKEN: 'wa_tok',
    },
  }), async (base) => {
    const r = await fetch(`${base}/api/cron/backup`, { method: 'POST', headers: { Authorization: 'Bearer cron_s' } });
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.equal(d.corruptionBlocked, 1);
    assert.equal(d.backedUp, 0);
    assert.equal(putCalls, 0, 'Must NOT upload corrupted snapshot');

    const gymAfter = (await db.doc(`gyms/${GYM_ID}`).get()).data();
    assert.equal(gymAfter.backupMeta.lastStatus, 'corruption_blocked');
    assert.equal(pushes.length, 1);
    assert.ok(waCalls.some(w => w.to === '919876543210' && w.text.body.includes('Backup Guard')));
  });
});

test('Owner backup list, download (path traversal safe), and restore endpoints work cleanly', async () => {
  await db.doc(`gyms/${GYM_ID}`).set({ name: 'Recover Gym', ownerUid: OWNER_UID, plan: 'monthly' });
  await db.doc(`members/${GYM_ID}_keep`).set({
    uid: 'keep', gymId: GYM_ID, memberCode: 'REC-001', name: 'Existing Active', phone: '919876500111',
    status: 'active', membershipStatus: 'active', membershipPlanName: 'Monthly',
  });
  await db.doc(`members/${GYM_ID}_lost`).set({
    uid: 'lost', gymId: GYM_ID, memberCode: 'REC-002', name: 'Deleted By Accident', phone: '919876500222',
    status: 'deleted',
  });

  const backupName = 'backup-2026-12-29_10-00-00.csv';
  const backupCsv = [
    'Member ID,Name,Phone,Email,Plan,Plan ID,Fee (INR),Start Date,Expiry Date,Days Left,Status,WhatsApp Opt-In,Source,Joined At,UID',
    'REC-001,Existing Active,919876500111,keep@test.com,Monthly,plan_m,1500,2026-12-01,2026-12-31,2,active,Yes,app,2026-12-01,keep',
    "REC-002,'=Deleted By Accident,919876500222,lost@test.com,Monthly,plan_m,1500,2026-12-01,2026-12-31,2,active,Yes,app,2026-12-01,lost",
    'REC-003,Brand New Missing,919876500333,new@test.com,Monthly,plan_m,1500,2026-12-01,2026-12-31,2,active,No,google_form,2026-12-01,missing1',
  ].join('\r\n');

  const fetchFn = async (url) => {
    if (url.includes(backupName)) {
      return { ok: true, status: 200, json: async () => ({ type: 'file', name: backupName, sha: 'sha1', content: Buffer.from(backupCsv, 'utf8').toString('base64') }) };
    }
    return {
      ok: true, status: 200,
      json: async () => [{ type: 'file', name: backupName, sha: 'sha1', size: backupCsv.length, path: `backups/${GYM_ID}/${backupName}` }],
    };
  };

  await withServer(defaultDeps({
    fetchFn,
    env: { ...defaultDeps().env, BACKUP_GITHUB_REPO: 'owner/msg-backups', BACKUP_GITHUB_TOKEN: 'ghp_test' },
  }), async (base) => {
    // Non-owner blocked
    assert.equal((await fetch(`${base}/api/gym/${GYM_ID}/backups`, { headers: { Authorization: 'Bearer other-token' } })).status, 403);
    assert.equal((await fetch(`${base}/api/gym/${GYM_ID}/backups/${backupName}/download`, { headers: { Authorization: 'Bearer other-token' } })).status, 403);

    // Path traversal / invalid filename blocked
    assert.equal((await fetch(`${base}/api/gym/${GYM_ID}/backups/evil.csv/download`, { headers: { Authorization: 'Bearer owner-token' } })).status, 400);

    // Owner list
    const rList = await fetch(`${base}/api/gym/${GYM_ID}/backups`, { headers: { Authorization: 'Bearer owner-token' } });
    assert.equal(rList.status, 200);
    const listData = await rList.json();
    assert.equal(listData.backups.length, 1);

    // Owner download
    const rDl = await fetch(`${base}/api/gym/${GYM_ID}/backups/${backupName}/download`, { headers: { Authorization: 'Bearer owner-token' } });
    assert.equal(rDl.status, 200);
    assert.match(rDl.headers.get('content-type') || '', /text\/csv/i);
    assert.ok((await rDl.text()).includes('REC-003'));

    // Owner restore
    const rRes = await fetch(`${base}/api/gym/${GYM_ID}/backups/${backupName}/restore`, {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token' },
    });
    assert.equal(rRes.status, 200);
    const resData = await rRes.json();
    assert.equal(resData.restored, 2); // lost + missing1
    assert.equal(resData.updated, 1); // keep gets missing email/dates filled without clobbering
    assert.equal((await db.doc(`members/${GYM_ID}_lost`).get()).data().status, 'active');
    assert.equal((await db.doc(`members/${GYM_ID}_lost`).get()).data().name, '=Deleted By Accident');
    assert.equal((await db.doc(`members/${GYM_ID}_missing1`).get()).data().whatsappOptIn, false);
  });
});
