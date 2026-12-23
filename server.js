// server.js — MSG API (Express). Hardened payment + AI proxy.
//
// Security model
//  - Every /api/* route (except /health and the signed Razorpay webhook) requires a Firebase ID token
//    (Authorization: Bearer <idToken>). The caller's uid comes from the verified token, never from the body.
//  - Pricing AND the purchased plan are fixed server-side when the order is created and stored in
//    paymentOrders/{orderId}. verify-payment/webhook look the plan up from that record, so a ₹149 payment
//    can never be redeemed as a yearly plan, and an order can only be redeemed by the user who created it.
//  - Fulfilment is idempotent (transaction on the order doc): replaying a signature/webhook cannot
//    extend the subscription twice or rotate the gym code.
//  - Secrets must be configured; there are no placeholder fallbacks (fail closed).
//
// Env: FIREBASE_SERVICE_ACCOUNT_BASE64, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET,
//      OR_KEY (OpenRouter), ALLOWED_ORIGINS (comma separated, optional), PORT

'use strict';
const express = require('express');
const cors = require('cors');
const crypto = require('crypto');

const PLANS = {
  trial:   { amount: 24900,  days: 7 },
  monthly: { amount: 99900,  days: 30 },
  yearly:  { amount: 799900, days: 365 },
};
const DAY_MS = 86400000;
const AI_MODELS = new Set(['meta-llama/llama-3.3-70b-instruct:free']);
const GYM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const DEFAULT_ORIGINS = [
  'https://mysmartgains.app',
  'https://localhost',        // Capacitor Android WebView
  'capacitor://localhost',    // Capacitor iOS WKWebView
  'ionic://localhost',
  'http://localhost:3000',
  'http://localhost:5173',
];

function randomGymCode() {
  return Array.from({ length: 6 }, () => GYM_CODE_CHARS[crypto.randomInt(GYM_CODE_CHARS.length)]).join('');
}

function safeEqualHex(a, b) {
  try {
    const ba = Buffer.from(String(a), 'hex');
    const bb = Buffer.from(String(b), 'hex');
    return ba.length === bb.length && ba.length > 0 && crypto.timingSafeEqual(ba, bb);
  } catch { return false; }
}

function hmacHex(secret, data) {
  return crypto.createHmac('sha256', secret).update(data).digest('hex');
}

/** Tiny fixed-window in-memory rate limiter (per process; fine for a single Render instance). */
function makeLimiter() {
  const hits = new Map();
  return (key, max, windowMs, now = Date.now()) => {
    const rec = hits.get(key);
    if (!rec || now - rec.start >= windowMs) { hits.set(key, { start: now, n: 1 }); return true; }
    rec.n += 1;
    if (hits.size > 5000) for (const [k, v] of hits) if (now - v.start >= windowMs) hits.delete(k);
    return rec.n <= max;
  };
}

/**
 * @param {object} deps
 * @param {object} deps.db            Firestore (Admin) instance or compatible fake
 * @param {(token:string)=>Promise<{uid:string}>} deps.verifyIdToken
 * @param {object} deps.razorpay      { orders: { create(opts) } }
 * @param {object} deps.env           process.env-like
 * @param {Function} [deps.fetchFn]
 * @param {()=>number} [deps.now]
 */
function createApp({ db, verifyIdToken, razorpay, env = process.env, fetchFn = globalThis.fetch, now = Date.now }) {
  const app = express();
  app.disable('x-powered-by');
  const allow = makeLimiter();

  const origins = new Set([...DEFAULT_ORIGINS, ...String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)]);
  app.use(cors({
    origin: (origin, cb) => cb(null, !origin || origins.has(origin)), // non-browser callers have no Origin
    methods: ['GET', 'POST'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 600,
  }));
  app.use((_, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    });
    next();
  });

  // ── Razorpay webhook (raw body, signature authenticated, no user token) ────
  app.post('/api/razorpay-webhook', express.raw({ type: '*/*', limit: '256kb' }), async (req, res) => {
    const secret = env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret || !db) return res.status(503).json({ error: 'Webhook not configured' });
    const sig = req.get('X-Razorpay-Signature');
    if (!Buffer.isBuffer(req.body) || !sig || !safeEqualHex(hmacHex(secret, req.body), sig)) {
      return res.status(400).json({ error: 'Invalid signature' });
    }
    try {
      const evt = JSON.parse(req.body.toString('utf8'));
      if (evt.event === 'payment.captured' || evt.event === 'order.paid') {
        const pay = evt.payload?.payment?.entity;
        const orderId = pay?.order_id || evt.payload?.order?.entity?.id;
        if (orderId && pay?.id) await fulfillOrder({ orderId, paymentId: pay.id, expectedUid: null });
      }
      res.json({ received: true });
    } catch (err) {
      console.error('Webhook error:', err.message);
      res.status(500).json({ error: 'Webhook processing failed' }); // Razorpay will retry; fulfilment is idempotent
    }
  });

  app.use(express.json({ limit: '100kb' }));

  app.get('/health', (_, res) => res.json({ status: 'ok', app: 'MSG API' }));

  // ── Authentication ────────────────────────────────────────────────────────
  async function requireAuth(req, res, next) {
    if (!verifyIdToken) return res.status(503).json({ error: 'Authentication service not configured' });
    const m = /^Bearer (.+)$/.exec(req.get('Authorization') || '');
    if (!m) return res.status(401).json({ error: 'Authentication required' });
    try {
      const decoded = await verifyIdToken(m[1]);
      req.uid = decoded.uid;
      next();
    } catch {
      res.status(401).json({ error: 'Invalid or expired session' });
    }
  }
  const limit = (name, max, windowMs) => (req, res, next) =>
    allow(`${name}:${req.uid}`, max, windowMs, now()) ? next() : res.status(429).json({ error: 'Too many requests. Please slow down.' });

  // ── Subscription fulfilment (idempotent) ──────────────────────────────────
  async function uniqueGymCode() {
    for (let i = 0; i < 8; i++) {
      const code = randomGymCode();
      const clash = await db.collection('gyms').where('gymCode', '==', code).limit(1).get();
      if (clash.empty) return code;
    }
    throw new Error('Could not allocate gym code');
  }

  async function fulfillOrder({ orderId, paymentId, expectedUid }) {
    const candidateCode = await uniqueGymCode();
    const orderRef = db.doc(`paymentOrders/${orderId}`);
    return db.runTransaction(async (txn) => {
      const orderSnap = await txn.get(orderRef);
      if (!orderSnap.exists) { const e = new Error('Unknown order'); e.status = 404; throw e; }
      const order = orderSnap.data();
      if (expectedUid && order.uid !== expectedUid) { const e = new Error('Order does not belong to this account'); e.status = 403; throw e; }

      const gymRef = db.doc(`gyms/${order.gymId}`);
      const userRef = db.doc(`users/${order.uid}`);
      const [gymSnap, userSnap] = await Promise.all([txn.get(gymRef), txn.get(userRef)]);
      if (!gymSnap.exists || gymSnap.data().ownerUid !== order.uid) { const e = new Error('Gym not found for this owner'); e.status = 404; throw e; }

      if (order.status === 'paid') return { gymCode: gymSnap.data().gymCode, alreadyProcessed: true };

      const plan = PLANS[order.plan];
      const t = now();
      const prevExpiry = userSnap.exists ? userSnap.data().subscription?.expiresAt : null;
      const base = typeof prevExpiry === 'number' && prevExpiry > t ? prevExpiry : t; // renewals stack, never shorten
      const expiresAt = base + plan.days * DAY_MS;
      const gym = gymSnap.data();
      const gymCode = gym.gymCode || candidateCode; // renewals must NOT rotate the join code

      txn.update(orderRef, { status: 'paid', paymentId, paidAt: t });
      txn.set(userRef, { subscription: { status: 'active', plan: order.plan, activatedAt: t, expiresAt, earlyAdopter: true, lastOrderId: orderId } }, { merge: true });
      const gymUpdate = { plan: order.plan, gymCode };
      if (!gym.qrToken) gymUpdate.qrToken = `join_${gymCode}_${crypto.randomBytes(8).toString('hex')}`;
      txn.update(gymRef, gymUpdate);
      return { gymCode, expiresAt, alreadyProcessed: false };
    });
  }

  const handleErr = (res, err, fallback) => {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error(fallback, err);
    res.status(500).json({ error: fallback });
  };

  // ── Payments ──────────────────────────────────────────────────────────────
  app.post('/api/create-order', requireAuth, limit('order', 10, 60000), async (req, res) => {
    try {
      if (!db || !razorpay) return res.status(503).json({ error: 'Payments not configured' });
      const { plan, gymId } = req.body || {};
      if (!Object.prototype.hasOwnProperty.call(PLANS, plan)) return res.status(400).json({ error: 'Invalid plan' });
      if (typeof gymId !== 'string' || !/^[A-Za-z0-9]{10,40}$/.test(gymId)) return res.status(400).json({ error: 'Invalid gym' });

      const gymSnap = await db.doc(`gyms/${gymId}`).get();
      if (!gymSnap.exists || gymSnap.data().ownerUid !== req.uid) return res.status(403).json({ error: 'You do not own this gym' });

      const amount = PLANS[plan].amount; // never taken from the client
      const order = await razorpay.orders.create({
        amount, currency: 'INR',
        receipt: `msg_${crypto.randomBytes(8).toString('hex')}`, // Razorpay limits receipt to 40 chars
        notes: { gymId, uid: req.uid, plan },
      });
      await db.doc(`paymentOrders/${order.id}`).set({ uid: req.uid, gymId, plan, amount, status: 'created', createdAt: now() });
      res.json({ orderId: order.id, amount: order.amount });
    } catch (err) { handleErr(res, err, 'Failed to create order'); }
  });

  app.post('/api/verify-payment', requireAuth, limit('verify', 20, 60000), async (req, res) => {
    try {
      const secret = env.RAZORPAY_KEY_SECRET;
      if (!secret || !db) return res.status(503).json({ error: 'Payments not configured' });
      const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body || {};
      if (![orderId, paymentId, signature].every(v => typeof v === 'string' && v.length > 0 && v.length < 200)) {
        return res.status(400).json({ error: 'Invalid payment payload' });
      }
      if (!safeEqualHex(hmacHex(secret, `${orderId}|${paymentId}`), signature)) {
        return res.status(400).json({ error: 'Invalid payment signature' });
      }
      const result = await fulfillOrder({ orderId, paymentId, expectedUid: req.uid });
      res.json({ success: true, gymCode: result.gymCode, alreadyProcessed: result.alreadyProcessed });
    } catch (err) { handleErr(res, err, 'Verification failed'); }
  });

  // ── AI proxy (authenticated, validated, rate limited, model-pinned) ───────
  app.post('/api/ai/chat', requireAuth, limit('ai-min', 6, 60000), limit('ai-day', 120, 86400000), async (req, res) => {
    const key = env.OR_KEY || env.VITE_OR_KEY;
    if (!key) return res.status(503).json({ error: 'AI is not configured' });
    const { model, max_tokens, messages, response_format } = req.body || {};
    if (!AI_MODELS.has(model)) return res.status(400).json({ error: 'Unsupported model' });
    if (!Array.isArray(messages) || messages.length < 1 || messages.length > 6 ||
        !messages.every(m => m && ['system', 'user', 'assistant'].includes(m.role) &&
                             typeof m.content === 'string' && m.content.length <= 8000)) {
      return res.status(400).json({ error: 'Invalid messages' });
    }
    const body = {
      model,
      max_tokens: Math.min(Number.isFinite(max_tokens) ? max_tokens : 1000, 2500),
      messages: messages.map(({ role, content }) => ({ role, content })),
    };
    if (response_format?.type === 'json_object') body.response_format = { type: 'json_object' };

    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 45000);
    try {
      const r = await fetchFn('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        signal: ctl.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
          'HTTP-Referer': 'https://mysmartgains.app',
          'X-Title': 'MSG - My Smart Gains',
        },
        body: JSON.stringify(body),
      });
      if (!r.ok) {
        await r.text().catch(() => {});
        return res.status(r.status === 429 ? 429 : 502).json({ error: 'AI provider error' });
      }
      res.json(await r.json());
    } catch (err) {
      res.status(err.name === 'AbortError' ? 504 : 502).json({ error: 'AI provider unavailable' });
    } finally { clearTimeout(timer); }
  });

  return app;
}

module.exports = { createApp, PLANS, AI_MODELS };

// ── Production bootstrap ─────────────────────────────────────────────────────
if (require.main === module) {
  const admin = require('firebase-admin');
  const Razorpay = require('razorpay');
  let db = null, verifyIdToken = null;
  if (process.env.FIREBASE_SERVICE_ACCOUNT_BASE64) {
    try {
      const sa = JSON.parse(Buffer.from(process.env.FIREBASE_SERVICE_ACCOUNT_BASE64, 'base64').toString());
      admin.initializeApp({ credential: admin.credential.cert(sa) });
      db = admin.firestore();
      verifyIdToken = (t) => admin.auth().verifyIdToken(t);
      console.log('Firebase Admin initialized');
    } catch { console.error('Failed to parse FIREBASE_SERVICE_ACCOUNT_BASE64'); }
  } else {
    console.warn('FIREBASE_SERVICE_ACCOUNT_BASE64 missing: authenticated routes will return 503.');
  }
  const razorpay = (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET)
    ? new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET })
    : null;
  if (!razorpay) console.warn('Razorpay keys missing: payment routes will return 503.');

  const PORT = process.env.PORT || 4000;
  createApp({ db, verifyIdToken, razorpay }).listen(PORT, () => console.log(`MSG API listening on :${PORT}`));
}
